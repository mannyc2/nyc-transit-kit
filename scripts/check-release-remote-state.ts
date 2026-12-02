#!/usr/bin/env bun
/**
 * Whether the root package.json's version is fully released: every package on npm, and a
 * published GitHub release carrying every asset. `release.yml` runs it before releasing, to skip a
 * version that is complete, and after, with `--require-complete`, to wait for npm to show what it
 * published. A release that stopped partway is not complete, so the workflow runs the release
 * stack again, which finishes it.
 */
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import root from "../package.json" with { type: "json" }
import { assetPaths, owner, repository } from "./release"
import { rootPath } from "./workspaces"

export type NpmReleasePackageState = {
  readonly packageName: string
  readonly state: "missing" | "published"
}

export type GitHubReleaseState = {
  readonly state: "draft" | "missing" | "published"
  /** The names of the files the release carries. */
  readonly assets: ReadonlyArray<string>
}

export type RemoteReleaseState = {
  readonly github: GitHubReleaseState
  readonly npmStates: ReadonlyArray<NpmReleasePackageState>
  readonly tag: string
  /** The names of the files a complete release carries. */
  readonly expectedAssets: ReadonlyArray<string>
}

export type ReleaseEligibility = {
  readonly githubState: GitHubReleaseState["state"]
  readonly npmSummary: string
  readonly reason: string
  readonly shouldRelease: boolean
  readonly status: "complete" | "partial" | "ready"
}

export const classifyReleaseState = (state: RemoteReleaseState): ReleaseEligibility => {
  const npmSummary = state.npmStates
    .map((entry) => `${entry.packageName}:${entry.state}`)
    .join(", ")
  const githubState = state.github.state
  const missingAssets = state.expectedAssets.filter((name) => !state.github.assets.includes(name))

  if (
    state.npmStates.every((entry) => entry.state === "published") &&
    githubState === "published" &&
    missingAssets.length === 0
  ) {
    return {
      githubState,
      npmSummary,
      reason: `${state.tag} is released.`,
      shouldRelease: false,
      status: "complete"
    }
  }
  if (state.npmStates.every((entry) => entry.state === "missing") && githubState === "missing") {
    return {
      githubState,
      npmSummary,
      reason: `${state.tag} is missing from npm and GitHub.`,
      shouldRelease: true,
      status: "ready"
    }
  }
  const assets = missingAssets.length === 0 ? "" : `; assets missing: ${missingAssets.join(", ")}`
  return {
    githubState,
    npmSummary,
    reason: `${state.tag} stopped partway: npm=[${npmSummary}] github=${githubState}${assets}`,
    shouldRelease: true,
    status: "partial"
  }
}

/** npm or gh answered with something other than the release or its absence. */
class RemoteStateError extends Schema.TaggedError<RemoteStateError>()("RemoteStateError", {
  message: Schema.String
}) {}

const ReleaseView = Schema.fromJsonString(
  Schema.Struct({
    isDraft: Schema.Boolean,
    assets: Schema.Array(Schema.Struct({ name: Schema.String }))
  })
)

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString)

/** Runs a command from the root, and collects how it exited and what it printed. */
const run = Effect.fn("run")(function* (command: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(ChildProcess.make(command, args, { cwd: rootPath }))
  const [exitCode, stdout, stderr] = yield* Effect.all(
    [handle.exitCode, text(handle.stdout), text(handle.stderr)],
    { concurrency: "unbounded" }
  )
  return { exitCode, stdout: stdout.trim(), output: `${stdout}\n${stderr}`.trim() }
}, Effect.scoped)

const npmState = Effect.fn("npmState")(function* (packageName: string, version: string) {
  const spec = `${packageName}@${version}`
  const result = yield* run("npm", ["view", spec, "version"])
  // npm answers E404 for a package or version it lacks; older npms print nothing for the version.
  if (result.exitCode === 0 || result.output.includes("E404")) {
    return {
      packageName,
      state: result.stdout === version ? "published" : "missing"
    } satisfies NpmReleasePackageState
  }
  return yield* new RemoteStateError({ message: `npm view ${spec} failed: ${result.output}` })
})

/** gh finds a draft release too, which GitHub's release-by-tag endpoint leaves out. */
const githubState = Effect.fn("githubState")(function* (tag: string) {
  const slug = `${owner}/${repository}`
  const result = yield* run("gh", [
    "release",
    "view",
    tag,
    "--repo",
    slug,
    "--json",
    "isDraft,assets"
  ])
  if (result.exitCode === 0) {
    const release = yield* Schema.decodeEffect(ReleaseView)(result.stdout)
    return {
      state: release.isDraft ? "draft" : "published",
      assets: release.assets.map((asset) => asset.name)
    } satisfies GitHubReleaseState
  }
  if (result.output.includes("release not found")) {
    return { state: "missing", assets: [] } satisfies GitHubReleaseState
  }
  return yield* new RemoteStateError({ message: `gh release view ${tag} failed: ${result.output}` })
})

/** Every app and package, `@nyc-transit-kit/<folder>`, as each is published. */
const packageNames = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folders = yield* Effect.forEach(
    ["apps", "packages"],
    (parent) =>
      fs.readDirectory(path.join(rootPath, parent)).pipe(
        Effect.flatMap((names) =>
          Effect.filter(
            names,
            (name) => fs.exists(path.join(rootPath, parent, name, "package.json")),
            {
              concurrency: "unbounded"
            }
          )
        )
      ),
    { concurrency: "unbounded" }
  )
  return folders
    .flat()
    .map((folder) => `@nyc-transit-kit/${folder}`)
    .toSorted()
})

const remoteState = Effect.gen(function* () {
  const version = root.version
  const tag = `v${version}`
  const path = yield* Path.Path
  const names = yield* packageNames
  const [github, npmStates] = yield* Effect.all(
    [
      githubState(tag),
      Effect.forEach(names, (name) => npmState(name, version), { concurrency: "unbounded" })
    ],
    { concurrency: "unbounded" }
  )
  return classifyReleaseState({
    github,
    npmStates,
    tag,
    expectedAssets: assetPaths(names, version).map((asset) => path.basename(asset))
  })
})

/** Hands the result to later steps of the workflow, when GitHub Actions runs it. */
const writeOutputs = Effect.fn("writeOutputs")(function* (eligibility: ReleaseEligibility) {
  const file = yield* Config.String("GITHUB_OUTPUT").pipe(Config.withDefault(""))
  if (file === "") {
    return
  }
  const fs = yield* FileSystem.FileSystem
  yield* fs.writeFileString(
    file,
    [
      `should_release=${eligibility.shouldRelease}`,
      `status=${eligibility.status}`,
      `reason=${eligibility.reason}`,
      `github_state=${eligibility.githubState}`,
      `npm_summary=${eligibility.npmSummary}`,
      ""
    ].join("\n"),
    { flag: "a" }
  )
})

const check = Command.make(
  "check-release-remote-state",
  {
    requireComplete: Flag.Boolean("require-complete").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Succeed only once npm and GitHub hold the whole release")
    ),
    settleAttempts: Flag.Int("settle-attempts").pipe(
      Flag.withDefault(1),
      Flag.filter(
        (attempts) => attempts >= 1,
        () => "must be at least 1"
      ),
      Flag.withDescription("With --require-complete, how many times to check")
    ),
    settleDelayMs: Flag.Int("settle-delay-ms").pipe(
      Flag.withDefault(5000),
      Flag.filter(
        (delay) => delay >= 0,
        () => "must not be negative"
      ),
      Flag.withDescription("Milliseconds between checks")
    )
  },
  Effect.fn(function* ({ requireComplete, settleAttempts, settleDelayMs }) {
    const checked = remoteState.pipe(
      Effect.tap((eligibility) =>
        Console.log(
          `release state: ${eligibility.status}; should_release=${eligibility.shouldRelease}; ${eligibility.reason}`
        )
      )
    )
    // npm takes minutes to show a fresh publish.
    const eligibility = requireComplete
      ? yield* Effect.repeat(checked, {
          until: (latest) => latest.status === "complete",
          times: settleAttempts - 1,
          schedule: Schedule.spaced(Duration.millis(settleDelayMs))
        })
      : yield* checked
    yield* writeOutputs(eligibility)
    if (requireComplete && eligibility.status !== "complete") {
      return yield* new RemoteStateError({
        message: `release did not complete remotely: ${eligibility.reason}`
      })
    }
  })
)

if (import.meta.main) {
  Command.run(check, { version: root.version }).pipe(
    Effect.provide(BunServices.layer),
    BunRuntime.runMain
  )
}
