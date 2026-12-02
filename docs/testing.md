# Testing

Tests are `@effect/vitest`, run in Bun:

```sh
bun run test                                        # bun --bun vitest run
bun --bun vitest run packages/soda3/test/Soql.test.ts   # one file
bun run check                                       # tests plus the type, style and package gates
```

Each module's test sits in its package at the module's path:
`test/Soql.test.ts` tests `src/Soql.ts`, and `test/testing/TestSoda3.test.ts`
tests `src/testing/TestSoda3.ts`. `tests/architecture` and `tests/docs` hold
the repository-wide checks.

## Rules

- **Effect code is tested with `it.effect`.** It supplies `TestClock` and
  `TestConsole`, so a test never waits on real time or writes to the terminal.
- **Real samples.** Each package's `testing/Samples` holds responses captured
  from its providers, cut down, each with the date it was captured. Never
  hand-write one: a made-up row matches a made-up schema. When a provider
  changes shape, capture again.
- **Fakes refuse what the provider refuses.** `TestSoda3` answers with
  Socrata's real 403 when `X-App-Token` is missing, so no test passes with a
  client that forgets the token. It also answers `export.json` and
  `export.geojson` with the 406 SODA3 sent for them, and paging with
  `orderingSpecifier: "discard"` with its 400. `TestMta` answers a feed path
  with no feed behind it with the HTTP 200 XML the MTA really sends.
- **Every fake states its rules.** A kit's `conformance` holds the provider's
  behaviour the fake copies, as Effects keyed by rule name. The kit's own tests
  run every rule against the fake, and the nightly workflow runs them against
  the live providers (`scripts/conformance-live.ts`). When a rule fails live,
  capture the samples again and fix the fake in the same change.
- **Test the real component.** `TestHttpClient.layer` replaces only the
  transport; the client code under test is the code that ships. The CLI test
  runs the real `Cli.run` with `Stdio.layerTest`, `TestConsole`, a
  `ConfigProvider` standing in for the environment and the kits for the
  network, then decodes its stdout with `Envelope`.
- **Time is `TestClock`.** Backoff, `Retry-After`, timeouts and capture
  timestamps are asserted by moving the clock, never by sleeping.
- **Keep harness state in the fake.** Read requests with
  `TestHttpClient.requests` and queue failures with `TestHttpClient.failNext`,
  never with a module `let`.
- **Mutation-check each fix.** Undo the fix, watch its test fail, restore it. A
  test that passes both ways tests nothing.
- **No live network in tests.** Before a release, run the built binary against
  the providers by hand, and record what it taught you in the
  [official API map](official-api-map.md).

## Test kits

Each package ships its test kit under a `testing/` subpath, as Effect ships
`effect/testing/TestClock`. Every kit is `@stability unstable`: a fake changes
in a patch release when its provider changes.

| Import path | What it gives |
| --- | --- |
| `@nyc-transit-kit/soda3/testing/TestHttpClient` | The real `HttpClient` pipeline answered by handlers, where the first to answer wins. It records every request and queues faults: `Respond`, `Disconnect` and `Stall`. A request no handler answers dies with `UnhandledRequest`, so it is never retried. |
| `@nyc-transit-kit/soda3/testing/TestSoda3` | SODA3 and Discovery in memory: rows served from `query.json` in pages as SODA3 pages them, a Discovery catalog, Socrata's refusals, and `conformance`. |
| `@nyc-transit-kit/soda3/testing/Samples` | SODA3's refusals, a Discovery search and Discovery's errors. |
| `@nyc-transit-kit/nyc-open-data/testing/Samples` | NYC DOT rows, counts and a CSV export. |
| `@nyc-transit-kit/mta/testing/TestMta` | GTFS-realtime and elevator feeds, the GTFS static bucket and Bus Time in memory, with the MTA's own refusals and `conformance`. |
| `@nyc-transit-kit/mta/testing/Samples` | Feeds, elevator rows, MTA Open Data catalog rows, and the gateway's, bucket's and Bus Time's answers. |

Kits compose by handler: a test that reaches both providers provides
`TestHttpClient.layer(TestSoda3.handler({ datasets }), TestMta.handler({ gtfsRealtime }))`.
A kit imports only `effect`, its own package and the kits of the packages below
it. It never imports a test runner, and no module outside `testing/` imports a
kit; `tests/architecture` checks both.

## Capturing a sample

A sample is what a provider sent, never what it should send.

1. Send the request the code sends. `--dry-run` prints it, token redacted:

   ```sh
   ntk --dry-run --json nyc-dot dataset query --name traffic-speeds --select "* LIMIT 2"
   curl -s https://data.cityofnewyork.us/api/v3/views/i4gi-tjb9/query.json \
     -H "X-App-Token: $SOCRATA_APP_TOKEN" -H "Content-Type: application/json" \
     -d '{"query": "SELECT * LIMIT 2"}'
   ```

2. Cut it down to the fewest rows that still show each shape the code meets,
   such as a row with a cell left out or a `null` attribution. Keep every field
   of the rows you keep, and change no value. Cut a GTFS-realtime feed down by
   decoding it, keeping the header and a few entities, and encoding it again
   with `ProtobufMessage.encode` from `effect/protobuf`.
3. Add it to the `src/testing/Samples.ts` of the package that owns the
   provider, with a comment that names the request and the date: "SODA3,
   captured 2026-11-01". Bytes go in as base64, as in `mta/testing/Samples`.
   Name it in that package's section of the
   [API reference](api-reference.md#test-kits).
4. If the answer taught you something about the provider, such as a refusal,
   record it in the [official API map](official-api-map.md), dated, and give
   the fake a `conformance` rule for it.

## Testing code that uses the kit

`TestHttpClient.layer(...handlers)` is an `HttpClient` that answers each request
with the first handler that answers it, and records it; `TestMta.layer` and
`TestSoda3.layer` are that layer with their fake as the handler. Provide one
where your app provides `FetchHttpClient.layer`, and layer your own retry
policy over it as you would in production. With `TestClock`, a test of that
policy takes no time:

```ts
import { expect, it } from "@effect/vitest"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as Samples from "@nyc-transit-kit/mta/testing/Samples"
import * as TestMta from "@nyc-transit-kit/mta/testing/TestMta"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as HttpClient from "effect/http/HttpClient"
import * as Layer from "effect/Layer"
import * as Schedule from "effect/Schedule"
import * as TestClock from "effect/testing/TestClock"

// The MTA, serving the Staten Island Railway feed.
const mta = TestMta.layer({
  gtfsRealtime: { "staten-island-railway": Samples.statenIslandRailwayFeed }
})

// Your app's retry policy, over the test transport.
const Patient = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.retryTransient({ schedule: Schedule.spaced("1 second"), times: 1 })
  )
)

it.effect("retries a 503 one second later", () =>
  Effect.gen(function* () {
    // The first request gets a 503; the next gets the feed.
    yield* TestHttpClient.failNext({
      _tag: "Respond",
      response: new Response(null, { status: 503 })
    })
    const url = GtfsRealtime.feeds["staten-island-railway"].url
    const fiber = yield* Effect.forkChild(GtfsRealtime.fetchMessage(url))
    yield* TestClock.adjust("999 millis")
    expect(yield* TestHttpClient.requests).toHaveLength(1)
    yield* TestClock.adjust("1 millis")
    const message = yield* Fiber.join(fiber)
    expect(GtfsRealtime.summarize(message).entities).toBe(3)
    expect(yield* TestHttpClient.requests).toHaveLength(2)
  }).pipe(Effect.provide(Patient.pipe(Layer.provideMerge(mta))))
)
```

`Disconnect` fails the next request as a dropped connection does, and `Stall`
never answers it, so your own timeout fires once the `TestClock` passes it.

For SODA3, provide `Soda3Client.layer` over `TestSoda3.layer`, as in
[Getting started](getting-started.md#test-your-code-without-the-network). A
kit's `conformance` runs in your tests the same way:

```ts
import { it } from "@effect/vitest"
import * as TestSoda3 from "@nyc-transit-kit/soda3/testing/TestSoda3"
import * as Effect from "effect/Effect"
import * as Redacted from "effect/Redacted"

const rules = TestSoda3.conformance({
  domain: "data.cityofnewyork.us",
  dataset: "i4gi-tjb9",
  appToken: Redacted.make("test-token")
})

for (const [name, rule] of Object.entries(rules)) {
  it.effect(name, () => rule.pipe(Effect.provide(TestSoda3.layer())))
}
```

## What `bun run check` runs

| Step | Guards |
| --- | --- |
| `check:types` | `tsc` (TypeScript 7 with the Effect language service) over the whole repository, then the published sources alone under the strictest consumer settings (`tsconfig.published.json`): no Bun or Node types, `noPropertyAccessFromIndexSignature`, `isolatedModules`. |
| `check:consumers` | The published sources again with TypeScript 5.9, the oldest TypeScript Effect supports. Packages ship TypeScript source, so a consumer's compiler checks them. |
| `check:lint` | Oxlint, type-aware, with the Effect rules in `.oxlintrc.json`. Warnings fail. `bun run lint:fix` applies the fixes the rules offer. |
| `check:style` | Biome. |
| `test` | Package, CLI, architecture and docs tests. |
| `check:package` | Packed archives: no `workspace:`, `catalog:` or `file:` specs, no private paths. |

`tests/architecture` guards SODA3-only access, the apps and packages layout,
the package layering, PascalCase modules and their subpath exports, the test
kits' imports and stability, the design guide's lint table, service key names,
the release policy and the coverage scripts. `tests/docs` checks that every
export path is documented, that the documented names exist, that every
TypeScript block in the READMEs and `docs/` compiles against the current code,
that every environment variable the CLI reads is documented, and that the
Effect version the docs name is the one installed. It also walks `Cli.command`
with `CommandSpec` and fails on any command, flag or environment variable the
[API reference](api-reference.md#cli) leaves out or gets wrong. The `--json`
envelope ships as JSON Schema in `apps/cli/schema/envelope.schema.json`;
`apps/cli/test/Envelope.test.ts` fails when it no longer matches `Envelope`,
and `bun run apps/cli/scripts/schema.ts` writes it again.

## Effect tooling

`bun install` runs `effect-tsgo patch --oxlint`. Effect diagnostics come from
Oxlint: `bun run check:lint` in CI, and the Oxc extension in the editor.
`tsconfig.json` turns the plugin's own `diagnostics` off so nothing is reported
twice; the TypeScript 7 extension still gives Effect quick info, completions
and refactors. `.vscode/` lists the extensions and settings.
