import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Struct from "effect/Struct"
import * as Tracer from "effect/Tracer"
// The NYC DOT rows belong to nyc-open-data, which depends on soda3, so they are reached by path.
import * as NycOpenData from "../../nyc-open-data/src/testing/Samples"
import * as Dataset from "../src/Dataset"
import { FloatingTimestamp, SocrataDatasetId, SocrataDomain } from "../src/Socrata"
import * as Soda3Client from "../src/Soda3Client"
import * as Soql from "../src/Soql"
import * as TestHttpClient from "../src/testing/TestHttpClient"
import * as TestSoda3 from "../src/testing/TestSoda3"

// Just enough of DOT Traffic Speeds to type its rows; the rest stays unknown.
const speeds = {
  domain: SocrataDomain.make("data.cityofnewyork.us"),
  datasetId: SocrataDatasetId.make("i4gi-tjb9"),
  title: "DOT Traffic Speeds",
  description: "Near-realtime speed and travel time for each TRANSCOM link.",
  row: Schema.Struct({ id: Schema.String, borough: Schema.String, data_as_of: FloatingTimestamp }),
  timestampColumn: "data_as_of"
} satisfies Dataset.Dataset

/** The real client, with a token, against the SODA3 fake, then `handlers` for what it leaves. */
const soda3 = (options: TestSoda3.Options, ...handlers: ReadonlyArray<TestHttpClient.Handler>) =>
  Soda3Client.layer({ appToken: Redacted.make("test-token") }).pipe(
    Layer.provideMerge(TestHttpClient.layer(TestSoda3.handler(options), ...handlers))
  )
const rows = NycOpenData.trafficSpeedRows

describe("query", () => {
  it.effect("selects whole rows with the given clauses and decodes them", () =>
    Effect.gen(function* () {
      const decoded = yield* Dataset.query(speeds, {
        where: Soql.eq("borough", "Staten Island"),
        orderBy: { column: "data_as_of", direction: "DESC" },
        limit: 2
      })
      expect(decoded.map((row) => row.id)).toEqual(rows.map((row) => row.id))
      const [request] = yield* TestHttpClient.requests
      expect(request?.url.pathname).toBe("/api/v3/views/i4gi-tjb9/query.json")
      // Only the query: nothing else from the curated dataset reaches the body.
      expect(request?.body).toEqual({
        query: "SELECT * WHERE `borough` = 'Staten Island' ORDER BY `data_as_of` DESC LIMIT 2"
      })
    }).pipe(Effect.provide(soda3({ datasets: { "i4gi-tjb9": rows } })))
  )

  it.effect("rows of another dataset fail to decode", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Dataset.query(speeds))
      expect(error._tag).toBe("SchemaError")
    }).pipe(Effect.provide(soda3({ datasets: { "i4gi-tjb9": NycOpenData.busLaneRows } })))
  )
})

describe("stream", () => {
  it.effect("pages oldest first by the timestamp column and decodes every row", () =>
    Effect.gen(function* () {
      const pageSize = rows.length
      const streamed = yield* Stream.runCollect(
        Dataset.stream(speeds, { where: Soql.isNotNull("speed") }, pageSize)
      )
      expect(streamed).toHaveLength(pageSize * 2)
      const bodies = (yield* TestHttpClient.requests).map((request) => request.body)
      // Rows added while it pages sort last, so the pages already read stay put.
      expect(bodies[0]).toEqual({
        query: "SELECT * WHERE `speed` IS NOT NULL ORDER BY `data_as_of` ASC",
        page: { pageNumber: 1, pageSize }
      })
      expect(bodies).toHaveLength(3)
    }).pipe(
      // Two full pages, then an empty one.
      Effect.provide(soda3({ datasets: { "i4gi-tjb9": [...rows, ...rows] } }))
    )
  )

  it.effect("keeps the order it is given, and orders nothing without a timestamp column", () =>
    Effect.gen(function* () {
      yield* Stream.runDrain(
        Dataset.stream(speeds, { orderBy: { column: "id", direction: "DESC" } })
      )
      yield* Stream.runDrain(Dataset.stream(Struct.omit(speeds, ["timestampColumn"])))
      const bodies = (yield* TestHttpClient.requests).map((request) => request.body)
      const firstPage = { pageNumber: 1, pageSize: 1000 }
      expect(bodies).toEqual([
        { query: "SELECT * ORDER BY `id` DESC", page: firstPage },
        { query: "SELECT *", page: firstPage }
      ])
    }).pipe(Effect.provide(soda3({ datasets: { "i4gi-tjb9": [] } })))
  )
})

it.effect("exportBytes asks for the CSV export and passes the body along", () =>
  Effect.gen(function* () {
    const text = yield* Dataset.exportBytes(speeds, {
      query: Soql.selectAll({ limit: 2 })
    }).pipe(Stream.decodeText(), Stream.mkString)
    expect(text).toBe(NycOpenData.trafficSpeedCsv)
    const [request] = yield* TestHttpClient.requests
    expect(request?.url.pathname).toBe("/api/v3/views/i4gi-tjb9/export.csv")
    expect(request?.body).toEqual({ query: "SELECT * LIMIT 2" })
  }).pipe(Effect.provide(soda3({}, () => new Response(NycOpenData.trafficSpeedCsv))))
)

it.effect("query, stream and exportBytes each span the client call they make", () => {
  const spans: Array<Tracer.NativeSpan> = []
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    }
  })
  const named = (name: string) => spans.find((span) => span.name === name)
  return Effect.gen(function* () {
    yield* Dataset.query(speeds)
    yield* Stream.runDrain(Dataset.stream(speeds))
    yield* Stream.runDrain(Dataset.exportBytes(speeds))
    for (const [outer, inner] of [
      ["Dataset.query", "Soda3Client.query"],
      ["Dataset.stream", "Soda3Client.streamRows"],
      ["Dataset.exportBytes", "Soda3Client.export"]
    ] as const) {
      const parent = named(inner)?.parent ?? Option.none()
      expect(Option.getOrUndefined(parent), inner).toBe(named(outer))
      // A stream's span ends when the stream does.
      expect(named(outer)?.status._tag, outer).toBe("Ended")
    }
  }).pipe(
    Effect.provide(
      soda3({ datasets: { "i4gi-tjb9": rows } }, () => new Response(NycOpenData.trafficSpeedCsv))
    ),
    Effect.withTracer(tracer)
  )
})
