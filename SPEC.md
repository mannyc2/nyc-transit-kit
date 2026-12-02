# nyc-transit-kit SPEC

The decisions that stand until someone reverses them here, one line each. The
code and its tests hold the detail. Last updated 2026-12-01, for 0.4.0.

## Mission

Typed, Effect-native access to official NYC and MTA transit data: libraries for
developers, a CLI for analysts and agents, and official clients that downstream
apps can depend on without inheriting anyone's product pipeline.

## Layout

- `apps/` holds what deploys: `apps/cli`, the `ntk` binary. `packages/` holds
  libraries. An app may depend on packages; a package never depends on an app.
- Packages follow the official provider. `soda3` is Socrata on any domain:
  SODA3, Discovery and SoQL. `mta` is the MTA's feeds and its datasets on NYS
  Open Data. `nyc-open-data` is NYC Open Data, NYC DOT included. Each ships its
  test kit under `testing/`.
- A schema lives in the module of the provider that defines it. There is no
  shared contracts package.
- A module is one PascalCase file, imported as a namespace:
  `import * as Soql from "@nyc-transit-kit/soda3/Soql"`. Each package's
  `index.ts` re-exports its modules as namespaces, and nothing else: not its
  test kits.

## Sources

- Socrata access is SODA3 only: `query.json`, `export.csv` and the Discovery
  API. No SODA2, no `/resource/` URLs, no fallbacks. An architecture test fails
  on either string.
- SODA3 query and export refuse requests without an app token, so
  `Soda3Client.layer` requires one. Discovery needs none.
- SoQL is built as `effect/sql` Statement fragments and compiled to text with
  every value written as a SoQL literal. SODA3 `parameters` bind only in
  parameterized views, and `:name` in SoQL names a system column.
- A curated dataset carries the schema of one full row, checked against real
  rows. Any other dataset is reachable by id through `soda3`.
- Provider facts that took a live request to learn go in
  `docs/official-api-map.md`, dated.

## Effect

- Effect 4.1.7 stable. Libraries take `effect` as a peer (`~4.1.7`) so an app
  never loads two copies; the CLI pins it exactly. The range stops before the
  next minor release because the libraries use modules Effect tags
  `@stability unstable`, such as `effect/http`, and a minor release may break
  them.
- Effect tags `effect/protobuf`, `effect/encoding/Zip` and `effect/encoding/Xml`
  experimental, which allows a breaking change in any release, a patch
  included. mta uses all three, the one published workspace allowed to, and
  still peers `~4.1.7`; `tests/architecture` lists them per workspace.
- The installed `node_modules/effect` is the API authority: its `AGENTS.md` and
  declarations, not a vendored checkout or memory of the betas.
- Libraries require `HttpClient` and choose no transport, retry or timeout.
  Callers compose `HttpClient.retryTransient`, `Effect.retry` and
  `Effect.timeout`.
- Libraries take values, never the environment: no `process.env`, `Config` or
  `ConfigProvider` outside `apps/cli`.
- Errors are `Schema.TaggedError`s that keep the provider's own sentence, such as
  Socrata's "This request must be authenticated or have an application token".
- Service keys are `@nyc-transit-kit/<workspace>/<Module>/<ClassName>`, or
  `@nyc-transit-kit/<workspace>/<Module>` for a class named after its module,
  as Oxlint's `deterministic-keys` rule computes them.
- The lint guards in `tests/architecture/package-boundaries.test.ts` are the
  design guide's table: no `as unknown as`, no wall-clock reads, no module `let`,
  no `Effect.promise`, no `new Error`, no `Effect.run*`, no global `fetch`.

## CLI

- One binary, `ntk`, on `effect/cli`. No hand-rolled argv parsing.
- `--json` writes exactly one envelope to stdout, `--help` included. Readable
  output is not a contract. Logs go to stderr, so stdout holds nothing else.
- A command that dies, which is a bug in ntk, still writes one envelope: the
  `internal-error` code, with the defect logged to stderr. The run exits 0 on
  success and 1 on any failure.
- `schemaVersion` changes whenever the envelope or an error code changes; the
  package version moves on its own. `apps/cli/schema/envelope.schema.json` is
  the envelope as JSON Schema, generated from `Envelope`, and a test fails when
  they differ. It ships in the CLI package as
  `@nyc-transit-kit/cli/envelope.schema.json` and with each GitHub release as
  `envelope.schema.json`.
- Error codes are a closed table, `ErrorCode` in `apps/cli/src/Envelope.ts`: an
  envelope with any other code fails to decode. A new error type does not
  compile until `apps/cli/src/Output.ts` gives it a code.
- Files are streamed into a new `.ntk-*` directory beside each destination, one
  per run, then renamed over it, keeping the old file's mode; a manifest goes
  last, after the old one is removed. A failure while streaming touches no
  destination. A failure while renaming can leave some files new and no
  manifest, never an old manifest beside new data.
- A GTFS static zip that S3 sent with an ETag is parked when its download
  fails, as `.<file>.ntk-partial-<ETag>` beside the destination. The next
  `fetch` to that file claims it by renaming it into its own staging
  directory, so two runs never share one, and asks for the rest with `Range`
  and `If-Match`; S3 answers 412 if the zip changed, and the run downloads it
  whole. A finished `fetch` removes every parked file of its destination.
- SIGINT and SIGTERM interrupt the run, which ends as a failed one does, its
  staging directories removed, except that it exits 130 and writes no
  envelope, `--json` or not. Only a killed run leaves a `.ntk-*` directory
  behind.
- `--dry-run` swaps in an HttpClient that records and a FileSystem that writes
  nothing. The same command code runs; tokens print as `<redacted>`.
- Secrets never reach an envelope, a log line, a span or a `--dry-run` listing.
  soda3 adds `x-app-token` to `Headers.CurrentRedactedNames` around its own
  requests and the CLI adds it for the whole run, since a printed header redacts
  by the names of the fiber that prints it. Bus Time's key is a `Redacted` URL
  parameter, and a capture manifest's URL hides userinfo and `key`.
- The CLI retries a transient failure (network, timeout, 408, 429, 5xx) twice,
  so a call sends at most three requests. A `Retry-After` of up to 60 s is
  honoured; a longer one fails the run at once with the provider's answer. Each
  attempt gets 30 s to answer and a whole call 2 minutes, and a response body
  that sends nothing for 30 s fails the run. The settings are
  `apps/cli/src/Policy.ts`. It sends no trace headers to providers.
- The CLI is the only reader of `SOCRATA_APP_TOKEN`. It reads the standard
  `OTEL_*` variables too, and exports traces, metrics and logs over OTLP only
  when they ask for it.
- `dataset info` keeps Discovery's answer for an hour in `effect/persistence`
  under `$XDG_CACHE_HOME/ntk`. A cache that fails is a miss, never a failed
  run. No other command caches.
- `ntk mcp` serves read commands as MCP tools over stdio with `effect/ai`'s
  `McpServer`, in the same binary. A tool's result is its command's `--json`
  data and a failure its `ErrorDetail`, so the error codes are the same table.
  It offers SODA3 query only with an app token, and every tool caps its rows.
- `gtfs-rt probe-all` decodes on two Bun workers over `effect/rpc`, the bytes
  moved, not copied. The worker is a second build entrypoint beside `bin.ts`.
- The CLI's HTTP client counts and times each attempt (`ntk_http_requests`,
  `ntk_http_request_duration`) with OpenTelemetry's attribute names.
- Every command, flag and environment variable is in `docs/api-reference.md`;
  a test walks the command tree with `CommandSpec` and fails on any it lacks.

## Packages and release

- Every public module of a package is a subpath export. Sibling packages are
  imported by subpath, Effect by module (`effect/Effect`).
- Packages are source-first: exports point at `.ts`. Moving to built JS is a
  separate decision.
- Packed manifests contain no `workspace:`, `catalog:`, `file:` or local paths.
  Internal dependencies are literal release versions.
- The CLI's npm bin is `src/bin.ts`, run by Bun through its shebang.
- Releases go through `release.yml` with npm trusted publishing, never on a
  bare tag push. It deploys the Alchemy stack in `alchemy.run.ts`: each package
  published after its dependencies, then the GitHub release, then its assets.
  Every step can repeat, so a release that stopped partway is finished by
  running it again. `alchemy.repo.ts` keeps the repository settings the release
  depends on, and the owner deploys it by hand.

## Testing

- Tests are `@effect/vitest`, run in Bun by `bun --bun vitest run`. Effect code
  is tested with `it.effect`, which supplies `TestClock` and `TestConsole`.
- HTTP is tested through `TestHttpClient.layer`, the real `HttpClient` pipeline
  answered by handlers. It records every request and queues the faults a test
  asks for. Code under test keeps its real client.
- Time is tested with `TestClock`: backoff and `Retry-After` are asserted by
  moving the clock, never by sleeping.
- Samples are real responses, cut down. Never hand-write one: a made-up row
  matches a made-up schema.
- A fake refuses what the provider refuses. Without a token, `TestSoda3`
  answers with Socrata's real 403; for `export.json`, `export.geojson` and
  paging with `orderingSpecifier: "discard"`, with SODA3's real 406 and 400.
  `TestMta` answers a static zip's conditional and ranged `GET` as S3 does,
  with S3's real 412 and 416.
- Test kits ship in the package they fake, under `testing/`, as Effect ships
  `effect/testing`: `soda3/testing/TestHttpClient`, `TestSoda3` and `Samples`,
  `mta/testing/TestMta` and `Samples`, and `nyc-open-data/testing/Samples`. A
  kit is `@stability unstable`, never imports a test runner, and states what it
  copies from its provider as `conformance` rules, which the nightly workflow
  also runs against the live providers. Nothing outside `testing/` imports a
  kit.
- Tests run the real component. The CLI test drives `Cli.run` with test Stdio,
  Console, environment and HTTP.
- Each fix gets a mutation check: undo it and watch a test fail.

## Out of scope

- Product analytics, route scoring, detectors, briefs, hosted pipelines and app
  UI stay downstream; see `docs/product-boundary.md`.
- Mirroring every NYC Open Data dataset as curated constants. Generic SODA3
  access already covers the domain.
- A Promise facade. `Effect.runPromise` at the caller's edge is one line, and a
  second API doubles every change.
- Hashing every download. That needs a streaming design first.
- A fetch-level token helper. `Soda3Client.layer` already takes the token.

## Waiting on product sign-off

Each of these removes published surface, and there is no evidence about its
users either way. None happens without a yes.

- Drop the SoQL window helpers: `Soql.monthWindow`, `Soql.dateWindow`,
  `Soql.timestampRange`, `Soql.monthRange` and `Soql.yearMonthRange`.
- Drop `ntk socrata range-probe`.
- Collapse the per-provider `dataset` command trees into `ntk socrata`.
- Drop the typed row schemas for curated datasets.
- Drop GTFS-realtime capture.
- Deprecate `@nyc-transit-kit/compat`, `@nyc-transit-kit/contracts` and
  `@nyc-transit-kit/nyc-dot` on npm. They left the workspace in 0.3.0; 0.2.0
  stays installable.

## Reversed in 0.3.0

- The CLI moved from `packages/cli` to `apps/cli`: it deploys, and nothing
  depends on it.
- `@nyc-transit-kit/contracts` dissolved into the provider modules that own each
  schema, and `@nyc-transit-kit/nyc-dot` became `NycDot` in `nyc-open-data`: one
  package per provider, not per publisher.
- The hand-written SoQL builder became `effect/sql` Statement fragments. Its
  `:name` placeholders asked SODA3 to bind parameters it binds only in
  parameterized views; values are now SoQL literals.
- `bun test` became `@effect/vitest`, `answeringFetch` became `HttpTest.layer`
  (since retired; see below), and the retry test that slept through real
  backoff moves `TestClock` instead.
- Kebab-case modules (`soql.ts`, `gtfs-realtime.ts`) became PascalCase
  namespaces (`Soql`, `GtfsRealtime`), and prefixed names lost their prefix:
  `soqlEq` is `Soql.eq`, `decodeFeedMessage` is `GtfsRealtime.decode`.
- A curated `Dataset` is a `DatasetRef`: its id is `datasetId`, not `id`.
- The CLI's npm bin wrappers, which imported a `main` that did not exist, are
  gone; the bin is `src/bin.ts`.
- The `GtfsRealtimeDecoder` service and its `Passthrough` layer became one
  function, `GtfsRealtime.decode`. Tests decode real feed bytes instead of
  passing them through.
- The hand-written fixtures, once "left alone", became real responses. The old
  ones hid wrong row field names and the `null` attribution that real
  Discovery results carry and the old schema refused.
- `effect` moved from an exact dependency to a peer, as recorded when 4.0
  stabilised.
- Descriptor metadata (`lastVerified`, `tags`, `adapterStatus`) is gone.
  Provenance belongs to git and CI, not to constants.
- Package-level retry and timeout options (`retryTimes` and the like) are gone.
  Callers compose them.
- `ntk mta gtfs-rt decode` now prints every entity; it used to repeat `probe`.

## Reversed in 0.4.0

- `@nyc-transit-kit/fixtures` retired into each package's `testing/` subpath,
  as Effect ships `effect/testing`, so each fake sits beside the client it
  copies. `HttpTest` became `TestHttpClient`, with a fault queue, and each fake
  states its rules as `conformance`.
- Libraries peer `effect` at `~4.1.7`, not `^4.0.6`: they use modules Effect
  tags unstable, which a minor release may break.
- Downloads stage in a per-run `.ntk-*` directory instead of `<path>.partial`,
  so two runs never share a file and the manifest is published last.
- The undocumented `--wizard` and `--completions` flags are gone; completions
  are `ntk completions --shell`.
- A dying command writes an `internal-error` envelope instead of a log line on
  stdout. `schemaVersion` went to `0.3.0` with it, with the closed `ErrorCode`
  and `issues`.
- `@effect/language-service` gave way to `@effect/tsgo` with TypeScript 7, and
  Oxlint reports the Effect diagnostics.

## Reversed since 0.4.0, not yet released

- `ts-release`, its separate `tools/release` package and `release.config.json`
  gave way to the Alchemy stack in `alchemy.run.ts`, on the Effect the workspace
  pins. A release that stopped partway is finished by running the workflow
  again, not recovered by hand, and release notes moved to `release-notes/`.
- `gtfs-realtime-bindings` became `effect/protobuf`, decoding with descriptors
  generated from the vendored `.proto` files
  (`scripts/generate-gtfs-realtime-descriptor.ts`). `FeedMessage` takes the
  proto's names, bigints and numeric enums; `toJson` and `summarize` are
  unchanged, and 66 packages left the lockfile. This changes a published
  type, so the release that carries it is a minor one.
- mta may use experimental Effect modules: `effect/protobuf`,
  `effect/encoding/Zip` and `effect/encoding/Xml`. Experimental modules had
  been kept out of every published package.
- Parked partial downloads return for GTFS static zips, named by ETag and
  claimed into a per-run staging directory, so the 0.4.0 rule that two runs
  never share a file holds.
- A missing MTA feed fails with `FeedNotFound`, not `GtfsRealtimeDecodeError`
  or a 403 `StatusCodeError`. `schemaVersion` went to `0.4.0` with
  `feed-not-found` and `table-not-found`.
