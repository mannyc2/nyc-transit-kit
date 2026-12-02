import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { describe, expect, it } from "@effect/vitest"
import * as NycOpenDataSamples from "@nyc-transit-kit/nyc-open-data/testing/Samples"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as TestSoda3 from "@nyc-transit-kit/soda3/testing/TestSoda3"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as References from "effect/References"
import * as Stdio from "effect/Stdio"
import * as TestConsole from "effect/testing/TestConsole"
import * as Cli from "../src/Cli"
import * as Telemetry from "../src/Telemetry"

interface Export {
  readonly path: string
  readonly contentType: string | null
  readonly body: string
}

/** An OTLP collector on a free local port, recording each export it receives. */
const collector = Effect.acquireRelease(
  Effect.sync(() => {
    const received: Array<Export> = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        received.push({
          path: new URL(request.url).pathname,
          contentType: request.headers.get("content-type"),
          body: await request.text()
        })
        return Response.json({})
      }
    })
    return { url: server.url.href, received, server }
  }),
  ({ server }) => Effect.promise(() => server.stop(true))
)

/** `Telemetry.layer`, reading its variables from `env` alone. */
const telemetry = (env: Readonly<Record<string, string>>) =>
  Telemetry.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))))

/**
 * One run of the real CLI under `Telemetry.layer`, configured by `env`. The
 * layer closes when the run ends, which sends what it has not exported yet.
 */
const traced = (args: ReadonlyArray<string>, env: Readonly<Record<string, string>>) =>
  Effect.exit(Cli.run(args)).pipe(
    Effect.provide(Layer.merge(Stdio.layerTest({ args: Effect.succeed(args) }), telemetry(env)))
  )

/** SODA3 with DOT Traffic Speeds, and Bun for everything but the network. */
const world = Layer.mergeAll(
  TestSoda3.layer({ datasets: { "i4gi-tjb9": NycOpenDataSamples.trafficSpeedRows } }),
  BunServices.layer,
  BunCrypto.layerDigest
)

const query = [
  "--json",
  "nyc-dot",
  "dataset",
  "query",
  "--name",
  "traffic-speeds",
  "--select",
  "speed LIMIT 2",
  "--app-token",
  "test-token"
]

/** What a run is observed through: its tracer and its loggers. */
const observers = Effect.all([Effect.tracer, References.CurrentLoggers], { concurrency: 1 })

const traces = (url: string) => ({ OTEL_TRACES_EXPORTER: "otlp", OTEL_EXPORTER_OTLP_ENDPOINT: url })

describe("OpenTelemetry export", () => {
  it.live("sends the run's spans to the collector, and no trace header to Socrata", () =>
    Effect.gen(function* () {
      const otlp = yield* collector
      const exit = yield* traced(query, {
        ...traces(otlp.url),
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json"
      })
      expect(Exit.isSuccess(exit)).toBe(true)
      // Only the query reached the provider's client: exports have a client of their own.
      const requests = yield* TestHttpClient.requests
      expect(requests.map((request) => request.url.pathname)).toEqual([
        "/api/v3/views/i4gi-tjb9/query.json"
      ])
      for (const header of ["traceparent", "tracestate", "b3"]) {
        expect(requests[0]?.headers[header]).toBeUndefined()
      }
      expect(otlp.received.map(({ path, contentType }) => ({ path, contentType }))).toEqual([
        { path: "/v1/traces", contentType: "application/json" }
      ])
      const body = otlp.received[0]?.body ?? ""
      for (const span of ["Cli.run", "Shared.queryRows", "Soda3Client.query"]) {
        expect(body).toContain(`"name":"${span}"`)
      }
      expect(body).toContain('"key":"socrata.dataset_id","value":{"stringValue":"i4gi-tjb9"}')
      expect(body).toContain('"key":"service.name","value":{"stringValue":"ntk"}')
      expect(body).not.toContain("test-token")
    }).pipe(Effect.provide(world))
  )

  it.live("sends protobuf unless OTEL_EXPORTER_OTLP_PROTOCOL asks for JSON", () =>
    Effect.gen(function* () {
      const otlp = yield* collector
      yield* traced(query, traces(otlp.url))
      expect(otlp.received.map(({ contentType }) => contentType)).toEqual([
        "application/x-protobuf"
      ])
    }).pipe(Effect.provide(world))
  )

  it.live.each([
    { case: "no variable", env: () => ({}) },
    { case: "an endpoint alone", env: (url: string) => ({ OTEL_EXPORTER_OTLP_ENDPOINT: url }) },
    {
      case: "OTEL_SDK_DISABLED",
      env: (url: string) => ({ ...traces(url), OTEL_SDK_DISABLED: "true" })
    }
  ])("with $case, nothing is exported and the tracer is the same", ({ env }) =>
    Effect.gen(function* () {
      const otlp = yield* collector
      const outside = yield* observers
      const inside = yield* observers.pipe(Effect.provide(telemetry(env(otlp.url))))
      expect(inside).toEqual(outside)
      expect(Exit.isSuccess(yield* traced(query, env(otlp.url)))).toBe(true)
      expect(otlp.received).toEqual([])
    }).pipe(Effect.provide(world))
  )

  it.live("a malformed variable turns export off with a warning, and the command runs", () =>
    Effect.gen(function* () {
      const otlp = yield* collector
      const exit = yield* traced(query, {
        ...traces(otlp.url),
        OTEL_EXPORTER_OTLP_HEADERS: "authorization=Bearer%ZZcollector-key"
      })
      expect(Exit.isSuccess(exit)).toBe(true)
      expect(otlp.received).toEqual([])
      const warnings = (yield* TestConsole.errorLines).join("\n")
      expect(warnings).toContain("OpenTelemetry export is off")
      expect(warnings).toContain("OTEL_EXPORTER_OTLP_HEADERS")
      expect(warnings).not.toContain("collector-key")
      expect(yield* TestConsole.logLines).toEqual([])
    }).pipe(Effect.provide(Layer.merge(world, TestConsole.layer)))
  )
})
