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

describe("export records", () => {
  const csv = () => new Response(NycOpenData.trafficSpeedCsv)
  // The same file, one byte per chunk: quoted cells and lines are cut everywhere.
  const csvByteByByte = () => {
    const bytes = new TextEncoder().encode(NycOpenData.trafficSpeedCsv)
    return new Response(
      new ReadableStream({
        start: (controller) => {
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
          controller.close()
        }
      })
    )
  }

  it.effect("exportRecords keys each row by the export's header, every cell as text", () =>
    Effect.gen(function* () {
      const records = yield* Stream.runCollect(
        Dataset.exportRecords(speeds, { query: Soql.selectAll({ limit: 2 }) })
      )
      expect(records).toHaveLength(2)
      expect(records[0]).toMatchObject({
        ID: "385",
        SPEED: "58.4",
        DATA_AS_OF: "2026 Oct 26 10:48:03 PM",
        LINK_POINTS: "40.6077805,-74.14091 40.60826,-74.132101",
        BOROUGH: "Staten Island"
      })
      const [request] = yield* TestHttpClient.requests
      expect(request?.url.pathname).toBe("/api/v3/views/i4gi-tjb9/export.csv")
      expect(request?.body).toEqual({ query: "SELECT * LIMIT 2" })
    }).pipe(Effect.provide(soda3({}, csv)))
  )

  it.effect("records do not depend on where the body's chunks break", () =>
    Effect.gen(function* () {
      const whole = yield* Stream.runCollect(Dataset.exportRecords(speeds))
      const split = yield* Stream.runCollect(Dataset.exportRecords(speeds)).pipe(
        Effect.provide(soda3({}, csvByteByByte))
      )
      expect(split).toEqual(whole)
    }).pipe(Effect.provide(soda3({}, csv)))
  )

  // Display names to field names, as Discovery pairs them for i4gi-tjb9.
  const SpeedCsv = Schema.Struct({
    id: Schema.String,
    speed: Schema.Finite,
    travel_time: Schema.Int,
    borough: Schema.String
  }).pipe(
    Schema.encodeKeys({ id: "ID", speed: "SPEED", travel_time: "TRAVEL_TIME", borough: "BOROUGH" })
  )

  it.effect("exportRows decodes each record with a schema keyed by the header", () =>
    Effect.gen(function* () {
      const decoded = yield* Stream.runCollect(Dataset.exportRows(speeds, SpeedCsv))
      expect(decoded).toEqual([
        { id: "385", speed: 58.4, travel_time: 24, borough: "Staten Island" },
        { id: "385", speed: 57.78, travel_time: 24, borough: "Staten Island" }
      ])
    }).pipe(Effect.provide(soda3({}, csv)))
  )

  it.effect("a record that breaks the schema fails the stream with a SchemaError", () =>
    Effect.gen(function* () {
      const Wrong = Schema.Struct({ link: Schema.Finite }).pipe(
        Schema.encodeKeys({ link: "LINK_NAME" })
      )
      const error = yield* Effect.flip(Stream.runDrain(Dataset.exportRows(speeds, Wrong)))
      expect(error._tag).toBe("SchemaError")
    }).pipe(Effect.provide(soda3({}, csv)))
  )

  it.effect("a malformed file fails with a CsvError that names its line", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(Dataset.exportRecords(speeds)))
      expect(error).toMatchObject({ _tag: "CsvError", kind: "Syntax", line: 2 })
    }).pipe(
      Effect.provide(
        soda3({}, () => new Response(NycOpenData.trafficSpeedCsv.replace('"385"', '"385')))
      )
    )
  )
})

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
    yield* Stream.runDrain(Dataset.exportRecords(speeds))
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
    // exportRecords reads the export through exportBytes.
    const records = named("Dataset.exportRecords")
    const exports = spans.filter((span) => span.name === "Dataset.exportBytes")
    expect(exports.map((span) => Option.getOrUndefined(span.parent))).toContain(records)
    expect(records?.status._tag).toBe("Ended")
  }).pipe(
    Effect.provide(
      soda3({ datasets: { "i4gi-tjb9": rows } }, () => new Response(NycOpenData.trafficSpeedCsv))
    ),
    Effect.withTracer(tracer)
  )
})
