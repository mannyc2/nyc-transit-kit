// Points the root catalog's effect, @effect/platform-bun and @effect/vitest at a newer Effect
// release for the nightly canary, and lets the next install take it though it may be younger
// than bunfig.toml's minimum release age. `range` takes the newest release the libraries' peer
// range allows; `latest` takes npm's latest, even past that range. Run `bun install` after it,
// and never commit what it changes: `bun run scripts/use-newest-effect.ts range`.
import { join } from "node:path"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { rootPath } from "./workspaces"

// Effect releases these together, under one version.
const companions = ["@effect/platform-bun", "@effect/vitest"]
const released = ["effect", ...companions]
// @effect/platform-bun pins this one exactly, so it is just as new.
const exempt = [...released, "@effect/platform-node-shared"]

const Target = Schema.Literals(["range", "latest"])
const Packument = Schema.Struct({
  "dist-tags": Schema.Struct({ latest: Schema.String }),
  versions: Schema.Record(Schema.String, Schema.Unknown)
})
const Library = Schema.fromJsonString(
  Schema.Struct({ peerDependencies: Schema.Struct({ effect: Schema.String }) })
)
const Root = Schema.fromJsonString(
  Schema.Struct({
    workspaces: Schema.Struct({ catalog: Schema.Record(Schema.String, Schema.String) })
  })
)

class CanaryError extends Schema.TaggedError<CanaryError>()("CanaryError", {
  reason: Schema.String
}) {
  override get message() {
    return this.reason
  }
}

/** What npm knows about a package: its versions and dist-tags, without each version's manifest. */
const packument = (name: string) =>
  HttpClient.get(`https://registry.npmjs.org/${name}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" }
  }).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Packument))
  )

const program = Effect.gen(function* () {
  const target = yield* Schema.decodeUnknownEffect(Target)(process.argv[2])
  const fs = yield* FileSystem.FileSystem
  const range = (yield* Schema.decodeEffect(Library)(
    yield* fs.readFileString(join(rootPath, "packages/soda3/package.json"))
  )).peerDependencies.effect

  const effect = yield* packument("effect")
  const version =
    target === "latest"
      ? effect["dist-tags"].latest
      : Object.keys(effect.versions)
          .filter((candidate) => Bun.semver.satisfies(candidate, range))
          .toSorted(Bun.semver.order)
          .at(-1)
  if (version === undefined) {
    return yield* new CanaryError({ reason: `effect has no release in ${range}` })
  }
  for (const name of companions) {
    if ((yield* packument(name)).versions[version] === undefined) {
      return yield* new CanaryError({ reason: `${name} has no ${version} yet` })
    }
  }

  // Only the default catalog's three entries change; the rest of the file stays as it is.
  const manifestPath = join(rootPath, "package.json")
  const manifest = (yield* fs.readFileString(manifestPath)).replace(
    /"catalog": \{[^}]*\}/,
    (catalog) =>
      catalog.replaceAll(
        /"(effect|@effect\/platform-bun|@effect\/vitest)": "[^"]*"/g,
        `"$1": "${version}"`
      )
  )
  const { catalog } = (yield* Schema.decodeEffect(Root)(manifest)).workspaces
  if (released.some((name) => catalog[name] !== version)) {
    return yield* new CanaryError({ reason: `the root catalog must list ${released.join(", ")}` })
  }
  const bunfigPath = join(rootPath, "bunfig.toml")
  const bunfig = yield* fs.readFileString(bunfigPath)
  if (bunfig.includes("minimumReleaseAgeExcludes") || !/^\[install\]$/m.test(bunfig)) {
    return yield* new CanaryError({
      reason: "bunfig.toml must have an [install] table and no minimumReleaseAgeExcludes yet"
    })
  }

  yield* fs.writeFileString(manifestPath, manifest)
  yield* fs.writeFileString(
    bunfigPath,
    bunfig.replace(
      /^\[install\]\n/m,
      (table) =>
        `${table}minimumReleaseAgeExcludes = [${exempt.map((name) => `"${name}"`).join(", ")}]\n`
    )
  )
  yield* Console.log(
    `${released.join(", ")}: ${version}, ${target === "range" ? `the newest in ${range}` : "npm's latest"}`
  )
})

program.pipe(
  Effect.provide(Layer.mergeAll(BunServices.layer, FetchHttpClient.layer)),
  BunRuntime.runMain
)
