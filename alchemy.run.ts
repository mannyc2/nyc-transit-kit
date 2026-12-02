/**
 * The release, as an Alchemy stack. `.github/workflows/release.yml` deploys it in the `release`
 * environment after `bun run build:cli` and `bun run release:prepare:npm`, and
 * `bun run release:plan` previews it. It releases the version in the root package.json:
 *
 *   1. publishes each package staged under `.release/npm`, from its tarball in
 *      `.release/artifacts`, after the packages it depends on, unless npm already has that version
 *   2. creates the `v<version>` GitHub release at the commit the binary was built from, with the
 *      notes in `release-notes/v<version>.md`, once every publish has succeeded
 *   3. uploads the binary, its manifest, the envelope schema and the package tarballs to it
 *
 * Each step is safe to repeat, so running it again finishes a release that stopped partway. State
 * is local and starts empty on each CI run: the release resource finds an existing release by its
 * tag, and a version npm already has is skipped. npm authorizes the publishes by trusted
 * publishing (OIDC) from the workflow, so there is no npm token, and `--provenance` fails anywhere
 * else; `GITHUB_TOKEN` authorizes the GitHub steps.
 */
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as Command from "alchemy/Command"
import * as Output from "alchemy/Output"
import * as RemovalPolicy from "alchemy/RemovalPolicy"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as CommandLine from "effect/process/CommandLine"
import * as Schema from "effect/Schema"
import { ReleaseManifest } from "./apps/cli/src/ReleaseManifest"
import root from "./package.json" with { type: "json" }
import { assetPaths, notesPath, owner, repository, tarballName } from "./scripts/release"

const version = root.version
const tag = `v${version}`

/** The checkout is not ready to release: something is unbuilt, unstaged or out of step. */
class ReleaseInputError extends Schema.TaggedError<ReleaseInputError>()("ReleaseInputError", {
  message: Schema.String
}) {}

const StagedManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
  })
)

interface Staged {
  /** The folder under `.release/npm`, such as `soda3`, which names its resource. */
  readonly directory: string
  readonly name: string
  /** The `@nyc-transit-kit/*` packages it depends on, which publish before it. */
  readonly internal: ReadonlyArray<string>
  readonly tarball: string
}

const staged = Effect.fn(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const manifest = yield* Schema.decodeEffect(StagedManifest)(
    yield* fs.readFileString(path.resolve(".release/npm", directory, "package.json"))
  )
  return {
    directory,
    name: manifest.name,
    internal: Object.keys(manifest.dependencies ?? {}).filter((name) =>
      name.startsWith("@nyc-transit-kit/")
    ),
    tarball: path.resolve(".release/artifacts", tarballName(manifest.name, version))
  } satisfies Staged
})

/** The staged packages, each after the ones it depends on. */
const publishOrder = (packages: ReadonlyArray<Staged>) => {
  const ordered: Array<Staged> = []
  const remaining = [...packages]
  while (remaining.length > 0) {
    const next = remaining.findIndex((candidate) =>
      candidate.internal.every((name) => ordered.some((done) => done.name === name))
    )
    if (next === -1) {
      return Effect.fail(
        new ReleaseInputError({
          message: `cannot order ${remaining.map((pkg) => pkg.name).join(", ")}: each depends on a package that is not staged, or on one another`
        })
      )
    }
    ordered.push(...remaining.splice(next, 1))
  }
  return Effect.succeed(ordered)
}

/** The commit `dist/ntk` was built from, which must be the one being released. */
const builtCommit = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const manifest = yield* Schema.decodeEffect(Schema.fromJsonString(ReleaseManifest))(
    yield* fs.readFileString("dist/ntk-release-manifest.json")
  )
  if (manifest.version !== version) {
    return yield* new ReleaseInputError({
      message: `dist/ntk was built as ${manifest.version}, not ${version}`
    })
  }
  const released = yield* Config.String("GITHUB_SHA").pipe(Config.option)
  if (Option.isSome(released) && released.value !== manifest.generatedSourceCommit) {
    return yield* new ReleaseInputError({
      message: `dist/ntk was built from ${manifest.generatedSourceCommit}, not ${released.value}`
    })
  }
  return manifest.generatedSourceCommit
})

const releaseNotes = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const file = notesPath(version)
  const notes = yield* fs
    .readFileString(file)
    .pipe(
      Effect.mapError(
        () => new ReleaseInputError({ message: `${file} is missing: write ${tag}'s notes there` })
      )
    )
  if (notes.trim().length === 0) {
    return yield* new ReleaseInputError({ message: `${file} is empty` })
  }
  return notes.trim()
})

/** Everything the release reads from the checkout, checked before any resource is declared. */
const releaseInputs = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directories = yield* fs
    .readDirectory(".release/npm")
    .pipe(
      Effect.mapError(
        () =>
          new ReleaseInputError({ message: "nothing is staged: run bun run release:prepare:npm" })
      )
    )
  const packages = yield* publishOrder(
    yield* Effect.forEach(directories.toSorted(), staged, { concurrency: "unbounded" })
  )
  const assets = assetPaths(packages.map((pkg) => pkg.name).toSorted(), version).map((asset) =>
    path.resolve(asset)
  )
  for (const asset of assets) {
    if (!(yield* fs.exists(asset))) {
      return yield* new ReleaseInputError({
        message: `${path.relative(".", asset)} is missing: run bun run build:cli and bun run release:prepare:npm`
      })
    }
  }
  return { packages, assets, commit: yield* builtCommit, notes: yield* releaseNotes }
})

/** Quotes words into one line of sh. It fails only on a NUL byte, which no word here has. */
const shell = (words: ReadonlyArray<string>) => Effect.fromResult(CommandLine.join(words))

/**
 * Publishes one package's tarball unless npm already has its version. npm takes minutes to show a
 * fresh publish, so after a run that stopped partway `npm view` can miss a version that run
 * published; npm then refuses to publish over it, which counts as published too.
 */
const publishCommand = Effect.fn("publishCommand")(function* (pkg: Staged) {
  const spec = `${pkg.name}@${version}`
  const view = yield* shell(["npm", "view", spec, "version"])
  const publish = yield* shell([
    "npm",
    "publish",
    pkg.tarball,
    "--access",
    "public",
    "--provenance"
  ])
  const skipped = yield* shell(["echo", `${spec} is already on npm, skipped`])
  return [
    `if [ "$(${view} 2>/dev/null)" = ${yield* shell([version])} ]; then`,
    `  ${skipped}`,
    "  exit 0",
    "fi",
    `output=$(${publish} 2>&1)`,
    "status=$?",
    `printf '%s\\n' "$output"`,
    `[ "$status" -eq 0 ] && exit 0`,
    `case "$output" in *"cannot publish over the previously published version"*) ${skipped}; exit 0;; esac`,
    `exit "$status"`
  ].join("\n")
})

/** Uploads the assets to the release whose tag is in `RELEASE_TAG`, replacing any it has. */
const uploadCommand = Effect.fn("uploadCommand")(function* (assets: ReadonlyArray<string>) {
  const files = yield* shell([...assets, "--clobber", "--repo", `${owner}/${repository}`])
  return `gh release upload "$RELEASE_TAG" ${files}`
})

export default Alchemy.Stack(
  "Release",
  {
    providers: Layer.mergeAll(Command.providers(), GitHub.providers()),
    state: Alchemy.localState()
  },
  Effect.gen(function* () {
    const inputs = yield* releaseInputs.pipe(Effect.orDie)

    const publishes = new Map<string, Command.Exec["hash"]>()
    for (const pkg of inputs.packages) {
      const first = pkg.internal.flatMap((name) => publishes.get(name) ?? [])
      const publish = yield* Command.Exec(`npm-publish-${pkg.directory}`, {
        command: yield* publishCommand(pkg).pipe(Effect.orDie),
        shell: true,
        memo: false,
        timeout: "10 minutes",
        // Waiting on these values is what makes the publish wait on its dependencies'.
        env:
          first.length === 0
            ? {}
            : { PUBLISHED_FIRST: Output.map(Output.all(...first), () => pkg.internal.join(" ")) }
      })
      publishes.set(pkg.name, publish.hash)
    }

    const release = yield* GitHub.Release("github-release", {
      owner,
      repository,
      tagName: tag,
      // Waiting on every publish keeps a failed one from leaving a GitHub release behind.
      name: Output.map(Output.all(...publishes.values()), () => tag),
      body: inputs.notes,
      targetCommitish: inputs.commit,
      draft: false,
      prerelease: version.includes("-")
    }).pipe(RemovalPolicy.retain())

    yield* Command.Exec("github-release-assets", {
      command: yield* uploadCommand(inputs.assets).pipe(Effect.orDie),
      env: { RELEASE_TAG: release.tagName },
      shell: true,
      memo: false,
      timeout: "20 minutes"
    })

    return { tag: release.tagName, url: release.htmlUrl }
  })
)
