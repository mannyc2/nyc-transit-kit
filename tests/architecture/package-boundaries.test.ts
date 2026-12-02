import { readdir } from "node:fs/promises"
import { basename, dirname, join, relative, resolve } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import {
  allowedInternalDependencies,
  apps,
  codeFiles,
  display,
  moduleNames,
  packages,
  readManifest,
  rootPath,
  walkFiles,
  workspaces
} from "./helpers"

const directories = async (path: string) =>
  (await readdir(path, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()

describe("layout", () => {
  it("apps deploy and packages are libraries", async () => {
    expect(await directories(join(rootPath, "apps"))).toEqual(apps.toSorted())
    expect(await directories(join(rootPath, "packages"))).toEqual(packages.toSorted())
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const manifest = await readManifest(workspace.path)
      if (workspace.kind === "app" && manifest.bin === undefined) {
        offenders.push(`${workspace.name}: an app has a bin`)
      }
      if (workspace.kind === "package" && manifest.bin !== undefined) {
        offenders.push(`${workspace.name}: a library has no bin`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("names modules in PascalCase, and each test after the module it tests", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const sources = await codeFiles(workspace, ["src"])
      const modules = new Set(sources.map((file) => relative(join(workspace.path, "src"), file)))
      for (const file of sources) {
        const name = basename(file)
        if (name !== "index.ts" && name !== "bin.ts" && !/^[A-Z][A-Za-z0-9]*\.ts$/.test(name)) {
          offenders.push(`${display(file)}: module file names are PascalCase`)
        }
      }
      // test/Soql.test.ts tests src/Soql.ts, and test/testing/TestSoda3.test.ts tests src/testing/TestSoda3.ts.
      // test/bin.test.ts runs the binary built from src/bin.ts.
      for (const file of await codeFiles(workspace, ["test"])) {
        const tested = relative(join(workspace.path, "test"), file).match(
          /^((?:[a-z]+\/)*[A-Z][A-Za-z0-9]*|bin)\.test\.ts$/
        )?.[1]
        if (tested === undefined || !modules.has(`${tested}.ts`)) {
          offenders.push(`${display(file)}: a test is named after a module of src, at its path`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("keeps SODA2 endpoints out of code, manifests and samples", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const files = (await walkFiles(workspace.path)).filter(
        (file) => !file.includes("/test/") && /\.(ts|json|md)$/.test(file)
      )
      for (const file of files) {
        if (/\/resource\/|soda2/i.test(await Bun.file(file).text())) {
          offenders.push(display(file))
        }
      }
    }
    expect(offenders).toEqual([])
  })
})

describe("public modules", () => {
  it("every module of a package is a subpath export, and the app exports what it lists", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const manifest = await readManifest(workspace.path)
      const exported = Object.keys(manifest.exports ?? {}).filter((key) => key !== ".")
      const kits = (await codeFiles(workspace, ["src/testing"])).map(
        (file) => `./testing/${basename(file, ".ts")}`
      )
      if (workspace.kind === "package") {
        const expected = [
          ...(await moduleNames(workspace)).map((name) => `./${name}`),
          ...kits
        ].toSorted()
        if (exported.toSorted().join() !== expected.join()) {
          offenders.push(
            `${workspace.name}: exports ${exported.join(", ")} instead of ${expected.join(", ")}`
          )
        }
      }
      // index.ts re-exports each public module under its own name, and nothing else. It
      // re-exports no kit, so importing the package root pulls in no test code. A .json
      // export, such as the CLI's envelope schema, is data and is not re-exported.
      const modules = exported.filter((key) => !kits.includes(key) && !key.endsWith(".json"))
      const index = await Bun.file(join(workspace.path, "src", "index.ts")).text()
      const lines = index.split("\n").filter((line) => line.trim() !== "")
      const barrel = lines.map((line) => line.match(/^export \* as (\w+) from "\.\/(\w+)"$/))
      if (barrel.some((match) => match === null || match[1] !== match[2])) {
        offenders.push(`${workspace.name}: index.ts is not a namespace barrel`)
      }
      const reexported = barrel.map((match) => `./${match?.[1]}`).toSorted()
      if (reexported.join() !== modules.toSorted().join()) {
        offenders.push(
          `${workspace.name}: index.ts re-exports ${reexported.join(", ")}, not ${modules.join(", ")}`
        )
      }
    }
    expect(offenders).toEqual([])
  })

  it("export targets exist and ship", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const manifest = await readManifest(workspace.path)
      const files = manifest.files ?? []
      const targets = [
        ...Object.entries(manifest.exports ?? {}),
        ...Object.entries(manifest.bin ?? {})
      ]
      for (const [key, target] of targets) {
        const path = target.replace(/^\.\//, "")
        if (!target.startsWith("./")) {
          offenders.push(`${workspace.name}: ${key} target ${target} is not relative`)
        }
        if (!(await Bun.file(join(workspace.path, path)).exists())) {
          offenders.push(`${workspace.name}: ${key} target ${target} does not exist`)
        }
        if (!files.some((entry) => path === entry || path.startsWith(`${entry}/`))) {
          offenders.push(`${workspace.name}: ${key} target ${target} is outside files`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})

describe("imports", () => {
  it("import sibling packages by subpath and Effect by module", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      for (const file of await codeFiles(workspace)) {
        const source = await Bun.file(file).text()
        if (/from\s+["']@nyc-transit-kit\/[^/"']+["']/.test(source)) {
          offenders.push(`${display(file)}: imports a package root`)
        }
        if (/from\s+["']effect["']/.test(source)) {
          offenders.push(`${display(file)}: imports effect's root`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("each workspace depends only on the packages below it", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const allowed = new Set(
        (allowedInternalDependencies[workspace.name] ?? []).map(
          (name) => `@nyc-transit-kit/${name}`
        )
      )
      const manifest = await readManifest(workspace.path)
      for (const name of Object.keys(manifest.dependencies ?? {})) {
        if (name.startsWith("@nyc-transit-kit/") && !allowed.has(name)) {
          offenders.push(`${workspace.name}: depends on ${name}`)
        }
      }
      for (const file of await codeFiles(workspace, ["src", "scripts"])) {
        const source = await Bun.file(file).text()
        for (const [, name] of source.matchAll(/from\s+["'](@nyc-transit-kit\/[^/"']+)/g)) {
          if (name !== undefined && !allowed.has(name)) {
            offenders.push(`${display(file)}: imports ${name}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("root scripts and tests reach packages by path, not through installed copies", async () => {
    const files = [
      ...(await walkFiles(join(rootPath, "scripts"))),
      ...(await walkFiles(join(rootPath, "tests")))
    ]
    const offenders: Array<string> = []
    for (const file of files) {
      const source = await Bun.file(file).text()
      if (/(?:\/node_modules\/|from\s+["']@nyc-transit-kit\/)/.test(source)) {
        offenders.push(display(file))
      }
    }
    expect(offenders).toEqual([])
  })
})

describe("testing kits", () => {
  /** What a file imports: `from "x"`, `import "x"` and `import("x")`. */
  const importsOf = async (file: string) =>
    [
      ...(await Bun.file(file).text()).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)
    ].map(([, specifier]) => specifier ?? "")

  /** Every kit, the modules of a workspace's src/testing. */
  const kits = async () => {
    const found = (
      await Promise.all(
        workspaces.map(async (workspace) =>
          (await codeFiles(workspace, ["src/testing"])).map((file) => ({ workspace, file }))
        )
      )
    ).flat()
    expect(found.length).toBeGreaterThan(0)
    return found
  }

  it("no module outside src/testing imports a testing module", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const testing = join(workspace.path, "src", "testing")
      for (const file of await codeFiles(workspace, ["src"])) {
        if (file.startsWith(`${testing}/`)) {
          continue
        }
        for (const specifier of await importsOf(file)) {
          if (/(?:^|\/)testing\//.test(specifier)) {
            offenders.push(`${display(file)}: imports ${specifier}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("kits import only effect, their own package and the kits below it: never a test runner", async () => {
    const offenders: Array<string> = []
    for (const { workspace, file } of await kits()) {
      const src = join(workspace.path, "src")
      const below = allowedInternalDependencies[workspace.name] ?? []
      for (const specifier of await importsOf(file)) {
        const allowed =
          specifier.startsWith("effect/") ||
          (specifier.startsWith(".") && resolve(dirname(file), specifier).startsWith(`${src}/`)) ||
          below.some((name) => specifier.startsWith(`@nyc-transit-kit/${name}/testing/`))
        if (!allowed) {
          offenders.push(`${display(file)}: imports ${specifier}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("every kit is @stability unstable, with the version it came in", async () => {
    const offenders: Array<string> = []
    for (const { file } of await kits()) {
      const doc = (await Bun.file(file).text()).match(/^\/\*\*[\s\S]*?\*\//)?.[0] ?? ""
      if (!/^ \* @stability unstable$/m.test(doc) || !/^ \* @since \d+\.\d+\.\d+$/m.test(doc)) {
        offenders.push(`${display(file)}: the module doc needs @stability unstable and @since`)
      }
    }
    expect(offenders).toEqual([])
  })
})

describe("Effect style", () => {
  // The guards from the Effect design guide's lint table.
  const guards = [
    {
      pattern: /\bas unknown as\b/,
      rule: "no `as unknown as`: a double cast claims a type nothing checked"
    },
    {
      pattern: /\bnew Date\(\s*\)|\bDate\.now\(\)/,
      rule: "no reading the wall clock: read Clock, which a test can move"
    },
    { pattern: /^(?:export )?let /m, rule: "no top-level `let`: no module state" },
    { pattern: /\bEffect\.promise\(/, rule: "no `Effect.promise`: a rejection becomes a defect" },
    { pattern: /\bnew Error\(/, rule: "no `new Error`: fail with a Schema.TaggedError" },
    {
      pattern: /\bEffect\.run[A-Z]\w*\(/,
      rule: "no `Effect.run*`: effects run at the runtime edge"
    },
    {
      pattern: /(?:^|[^.\w])fetch\(/m,
      rule: "no global `fetch`: use HttpClient, which a test replaces"
    },
    {
      pattern: /effect\/unstable\//,
      rule: "no `effect/unstable/*`: since 4.0 these modules live at family paths such as `effect/http`, still tagged `@stability unstable`"
    }
  ]
  const libraryGuards = [
    {
      pattern: /\bprocess\.env\b|from "effect\/Config(?:Provider)?"/,
      rule: "no `process.env`, Config or ConfigProvider in a library: packages take values"
    },
    {
      pattern: /\bEffect\.(?:retry|timeout\w*)\b|\bretryTransient\b|from "effect\/Schedule"/,
      rule: "no retry or timeout in a library: callers compose Effect.retry and Effect.timeout"
    }
  ]

  it("follows the design guide's lint guards", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const applicable = workspace.kind === "package" ? [...guards, ...libraryGuards] : guards
      for (const file of await codeFiles(workspace, ["src"])) {
        const source = await Bun.file(file).text()
        for (const { pattern, rule } of applicable) {
          if (pattern.test(source)) {
            offenders.push(`${display(file)}: ${rule}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("names each service key @nyc-transit-kit/<workspace>/<Module>/<ClassName>", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      for (const file of await codeFiles(workspace, ["src"])) {
        const source = await Bun.file(file).text()
        // The module's path under src, as Oxlint's deterministic-keys rule builds the key:
        // `Http` for src/Http.ts, `commands/Mta` for src/commands/Mta.ts.
        const modulePath = relative(join(workspace.path, "src"), file).replace(/\.ts$/, "")
        for (const [, className, key] of source.matchAll(
          /class (\w+) extends Context\.Service<[\s\S]*?>\(\)\(\s*"([^"]+)"/g
        )) {
          // A class named after its module is not named twice: `@nyc-transit-kit/cli/Output`.
          const expected =
            basename(modulePath) === className
              ? `@nyc-transit-kit/${workspace.name}/${modulePath}`
              : `@nyc-transit-kit/${workspace.name}/${modulePath}/${className}`
          if (key !== expected) {
            offenders.push(`${display(file)}: ${className} has key ${key}, not ${expected}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("parses the command line with effect/cli", async () => {
    const forbidden = /\b(parseOptions|commandTokensFrom|sameCommandPath|CommandDefinition)\b/
    const offenders: Array<string> = []
    for (const workspace of workspaces.filter((candidate) => candidate.kind === "app")) {
      for (const file of await codeFiles(workspace, ["src"])) {
        if (forbidden.test(await Bun.file(file).text())) {
          offenders.push(display(file))
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
