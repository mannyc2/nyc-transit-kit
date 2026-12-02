import { describe, expect, it } from "@effect/vitest"
import * as MtaSamples from "@nyc-transit-kit/mta/testing/Samples"
import * as TestMta from "@nyc-transit-kit/mta/testing/TestMta"
import * as NycOpenDataSamples from "@nyc-transit-kit/nyc-open-data/testing/Samples"
import * as Soda3Samples from "@nyc-transit-kit/soda3/testing/Samples"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as TestSoda3 from "@nyc-transit-kit/soda3/testing/TestSoda3"
import * as McpTest from "effect/ai/McpTest"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import { ErrorDetail } from "../src/Envelope"
import * as Mcp from "../src/Mcp"

const speeds = { domain: "data.cityofnewyork.us", datasetId: "i4gi-tjb9" }

// SODA3 and Discovery holding Traffic Speeds, and the MTA serving the SIR feed and the LIRR zip.
const network = TestHttpClient.layer(
  TestSoda3.handler({
    datasets: { "i4gi-tjb9": NycOpenDataSamples.trafficSpeedRows },
    catalog: Soda3Samples.catalogSearchResponse.results
  }),
  TestMta.handler({
    gtfsRealtime: { "staten-island-railway": MtaSamples.statenIslandRailwayFeed },
    gtfsStatic: { lirr: { headers: MtaSamples.lirrHeadHeaders, bytes: MtaSamples.lirrZip } },
    elevatorEscalator: { "elevator-escalator-current": MtaSamples.elevatorOutageRows }
  })
)

const connect = (
  appToken: Option.Option<Redacted.Redacted>,
  protocolVersion: (typeof Mcp.protocols)[number]["protocolVersion"] = "2025-11-25"
) =>
  McpTest.makeClient(Mcp.registrations(appToken), {
    protocols: Mcp.protocols,
    protocolVersion
  })

const token = Option.some(Redacted.make("test-token"))

describe("ntk mcp", () => {
  for (const version of Mcp.protocols.map((protocol) => protocol.protocolVersion)) {
    it.effect(`soda3_query answers with the rows of --json, capped by limit (${version})`, () =>
      Effect.gen(function* () {
        const client = yield* connect(token, version)
        const result = yield* client.callTool({
          name: "soda3_query",
          arguments: { ...speeds, select: "*", limit: 2 }
        })
        expect(result.isError ?? false).toBe(false)
        expect(result.structuredContent).toEqual({
          rows: NycOpenDataSamples.trafficSpeedRows.slice(0, 2)
        })
      }).pipe(Effect.scoped, Effect.provide(network))
    )
  }

  it.effect("every tool is read-only and idempotent", () =>
    Effect.gen(function* () {
      const { tools } = yield* (yield* connect(token)).listTools()
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "catalog_search",
        "dataset_info",
        "mta_elevator_escalator",
        "mta_gtfs_rt_probe",
        "mta_gtfs_static_table",
        "soda3_query"
      ])
      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true })
      }
    }).pipe(Effect.scoped, Effect.provide(network))
  )

  it.effect("without an app token, the query tool is not offered", () =>
    Effect.gen(function* () {
      const { tools } = yield* (yield* connect(Option.none())).listTools()
      expect(tools.map((tool) => tool.name)).not.toContain("soda3_query")
      expect(tools.map((tool) => tool.name)).toContain("catalog_search")
    }).pipe(Effect.scoped, Effect.provide(network))
  )

  it.effect("dataset_info answers with the data of info --json", () =>
    Effect.gen(function* () {
      const result = yield* (yield* connect(Option.none())).callTool({
        name: "dataset_info",
        arguments: speeds
      })
      expect(result.structuredContent).toMatchObject({
        id: "i4gi-tjb9",
        name: "DOT Traffic Speeds",
        columns: expect.arrayContaining([
          { field: "data_as_of", name: "DATA_AS_OF", datatype: "Calendar date", description: "" }
        ])
      })
    }).pipe(Effect.scoped, Effect.provide(network))
  )

  it.effect("a failure is the error detail of --json, with its code", () =>
    Effect.gen(function* () {
      const result = yield* (yield* connect(Option.none())).callTool({
        name: "dataset_info",
        arguments: { domain: "data.cityofnewyork.us", datasetId: "zzzz-zzzz" }
      })
      // McpServer sends a failure as JSON text, not as structured content.
      expect(result.isError).toBe(true)
      const [content] = result.content
      const detail = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ErrorDetail))(
        content?.type === "text" ? content.text : ""
      )
      expect(detail).toEqual({
        code: "dataset-not-found",
        message: "data.cityofnewyork.us has no public dataset zzzz-zzzz"
      })
    }).pipe(Effect.scoped, Effect.provide(network))
  )

  it.effect("parameters are checked as the CLI's flags are", () =>
    Effect.gen(function* () {
      const result = yield* (yield* connect(token)).callTool({
        name: "soda3_query",
        arguments: { ...speeds, select: "*", limit: 0 }
      })
      expect(result.isError).toBe(true)
      expect(yield* TestHttpClient.requests).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(network))
  )

  it.effect("the MTA tools read the feeds", () =>
    Effect.gen(function* () {
      const client = yield* connect(Option.none())
      const probe = yield* client.callTool({
        name: "mta_gtfs_rt_probe",
        arguments: { feed: "staten-island-railway" }
      })
      expect(probe.structuredContent).toMatchObject({ entities: 3, tripUpdates: 2, vehicles: 1 })
      const table = yield* client.callTool({
        name: "mta_gtfs_static_table",
        arguments: { feed: "lirr", table: "routes", limit: 1 }
      })
      expect(table.structuredContent).toMatchObject({
        table: "routes",
        rows: [{ route_id: "1", route_long_name: "Babylon Branch" }]
      })
      const outages = yield* client.callTool({
        name: "mta_elevator_escalator",
        arguments: { feed: "elevator-escalator-current" }
      })
      expect(outages.structuredContent).toMatchObject({
        rows: MtaSamples.elevatorOutageRows
      })
    }).pipe(Effect.scoped, Effect.provide(network))
  )
})
