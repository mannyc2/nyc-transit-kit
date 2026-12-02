/**
 * Installs every staged package the way a user does, from its tarball with no
 * lockfile, and checks what a user gets. The workspace lockfile pins every
 * transitive version, so only a fresh install shows it. 0.3.0 passed every other
 * check and still crashed here: `@effect/platform-bun` 4.0.6 asks for
 * `@effect/platform-node-shared` `^4.0.6`, which by then resolved to a version
 * built for Effect 4.1.
 *
 * The staged packages stand in for their unpublished versions through
 * `overrides`; everything else comes from npm. The install runs outside the
 * repository, so nothing can resolve from the workspace's `node_modules`.
 *
 * Fails when the install fails, when it holds two copies of `effect` or of an
 * `@effect/*` package, when an installed package's `effect` peer range rejects
 * the installed `effect`, or when `ntk` does not start. A consumer that imports
 * every public subpath, `testing/*` included, must also run under Bun and
 * type-check with the compiler and settings `check:consumers` uses.
 */
import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { rootPath } from "./workspaces"

interface Manifest {
  readonly name: string
  readonly version: string
  readonly exports?: Readonly<Record<string, unknown>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly scripts?: Readonly<Record<string, string>>
}

const stageRoot = join(rootPath, ".release/npm")
const artifactsRoot = join(rootPath, ".release/artifacts")

const readManifest = (directory: string): Promise<Manifest> =>
  Bun.file(join(directory, "package.json")).json()

/** The tarball `prepare-npm-release` packed for a staged package. */
const tarball = ({ name, version }: Manifest) =>
  `file:${join(artifactsRoot, `${name.replace(/^@/, "").replaceAll("/", "-")}-${version}.tgz`)}`

/** `@nyc-transit-kit/soda3` for ".", `@nyc-transit-kit/soda3/Soql` for "./Soql". */
const subpaths = ({ name, exports = {} }: Manifest) =>
  Object.keys(exports)
    .filter((key) => key !== "./package.json")
    .map((key) => (key === "." ? name : `${name}/${key.slice("./".length)}`))

/** Uses every import, so neither Bun nor TypeScript drops one. */
const consumerSource = (specifiers: ReadonlyArray<string>) =>
  [
    ...specifiers.map((specifier, index) => `import * as module${index} from "${specifier}"`),
    `const modules = [${specifiers.map((_, index) => `module${index}`).join(", ")}]`,
    'console.log("imported", modules.length, "modules")',
    ""
  ].join("\n")

/** Every installed package directory, scoped and nested ones included. */
const packageDirectories = async (nodeModules: string): Promise<Array<string>> => {
  if (!existsSync(nodeModules)) {
    return []
  }
  const found: Array<string> = []
  for (const entry of await readdir(nodeModules, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || !(entry.isDirectory() || entry.isSymbolicLink())) {
      continue
    }
    const path = join(nodeModules, entry.name)
    const directories = entry.name.startsWith("@")
      ? (await readdir(path)).map((name) => join(path, name))
      : [path]
    for (const directory of directories) {
      found.push(directory, ...(await packageDirectories(join(directory, "node_modules"))))
    }
  }
  return found
}

const run = (
  command: ReadonlyArray<string>,
  cwd: string,
  env: Readonly<Record<string, string>> = {}
) => {
  const result = Bun.spawnSync([...command], {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe"
  })
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString().trim(),
    stderr: result.stderr.toString().trim()
  }
}

/** Bun prints a code frame before the error, so report the error line. */
const errorLine = (stderr: string) =>
  stderr.split("\n").find((line) => /error/i.test(line)) ?? stderr

const staged = await Promise.all(
  (await readdir(stageRoot)).map((directory) => readManifest(join(stageRoot, directory)))
)
const cli = staged.find((manifest) => manifest.name === "@nyc-transit-kit/cli")
if (cli === undefined) {
  console.error("the staged CLI is missing; run bun run release:prepare:npm")
  process.exit(1)
}

// The consumer is checked the way check:consumers checks the workspace: by the same
// compiler, under a config that extends the same one.
const consumers = /^(?<compiler>.+?) -p (?<project>\S+)$/.exec(
  (await readManifest(rootPath)).scripts?.["check:consumers"] ?? ""
)?.groups
if (consumers?.compiler === undefined || consumers.project === undefined) {
  console.error("check:consumers is no longer `<compiler> -p <project>`; update this script")
  process.exit(1)
}

const failures: Array<string> = []
const specifiers = staged.flatMap(subpaths)
const directory = await mkdtemp(join(tmpdir(), "ntk-cli-install-"))
try {
  const tarballs = Object.fromEntries(staged.map((manifest) => [manifest.name, tarball(manifest)]))
  await Bun.write(
    join(directory, "package.json"),
    JSON.stringify({
      name: "cli-install-check",
      private: true,
      dependencies: tarballs,
      overrides: tarballs
    })
  )
  await Bun.write(join(directory, "consumer.ts"), consumerSource(specifiers))
  await Bun.write(
    join(directory, "tsconfig.json"),
    JSON.stringify({ extends: join(rootPath, consumers.project), include: ["consumer.ts"] })
  )
  // Hoisted, so every installed package is a directory under node_modules to read. Bun
  // unpacks each tarball in its temporary directory and leaves the copy there.
  const install = run(["bun", "install", "--linker", "hoisted"], directory, {
    BUN_TMPDIR: directory
  })
  if (install.exitCode !== 0) {
    failures.push(`bun install failed: ${errorLine(install.stderr)}`)
  } else {
    const nodeModules = join(directory, "node_modules")
    const installed = await Promise.all((await packageDirectories(nodeModules)).map(readManifest))
    const copies = Map.groupBy(
      installed.filter(({ name }) => name === "effect" || name.startsWith("@effect/")),
      ({ name }) => name
    )
    for (const [name, manifests] of copies) {
      if (manifests.length > 1) {
        failures.push(
          `the install holds ${manifests.length} copies of ${name}: ${manifests.map((manifest) => manifest.version).join(", ")}`
        )
      }
    }
    const effect = copies.get("effect")?.[0]?.version ?? "missing"
    for (const manifest of installed) {
      const range = manifest.peerDependencies?.effect
      if (range !== undefined && !Bun.semver.satisfies(effect, range)) {
        failures.push(
          `${manifest.name}@${manifest.version} needs effect ${range}, but the install holds effect ${effect}`
        )
      }
    }
    const ntk = run([join(nodeModules, ".bin/ntk"), "--version", "--json"], directory)
    if (ntk.exitCode !== 0) {
      // A command that dies still writes its envelope to stdout.
      failures.push(`ntk --version --json failed: ${errorLine(ntk.stderr || ntk.stdout)}`)
    } else if (!ntk.stdout.includes(`"version":"${cli.version}"`)) {
      failures.push(`ntk --version --json did not report ${cli.version}: ${ntk.stdout}`)
    }
    const imports = run(["bun", "consumer.ts"], directory)
    if (imports.exitCode !== 0) {
      failures.push(`importing every public subpath failed: ${errorLine(imports.stderr)}`)
    }
    const types = run(
      [...consumers.compiler.split(" "), "-p", join(directory, "tsconfig.json")],
      rootPath
    )
    if (types.exitCode !== 0) {
      failures.push(`the consumer does not type-check:\n${types.stdout || types.stderr}`)
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(failures.join("\n"))
  process.exit(1)
}

console.log(
  `CLI fresh install check passed: ${cli.name}@${cli.version} starts, and ${specifiers.length} public subpaths import and type-check.`
)
