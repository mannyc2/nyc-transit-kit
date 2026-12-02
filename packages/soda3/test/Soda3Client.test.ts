import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Headers from "effect/http/Headers"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Inspectable from "effect/Inspectable"
import * as Layer from "effect/Layer"
import * as Logger from "effect/Logger"
import * as Redacted from "effect/Redacted"
import * as Stream from "effect/Stream"
import * as Tracer from "effect/Tracer"
// The NYC DOT rows belong to nyc-open-data, which depends on soda3, so they are reached by path.
import * as NycOpenData from "../../nyc-open-data/src/testing/Samples"
import { type DatasetRef, SocrataDatasetId, SocrataDomain } from "../src/Socrata"
import * as Soda3Client from "../src/Soda3Client"
import * as Soql from "../src/Soql"
import * as Samples from "../src/testing/Samples"
import * as TestHttpClient from "../src/testing/TestHttpClient"
import * as TestSoda3 from "../src/testing/TestSoda3"

const ref: DatasetRef = {
  domain: SocrataDomain.make("data.cityofnewyork.us"),
  datasetId: SocrataDatasetId.make("i4gi-tjb9")
}
const queryUrl = "https://data.cityofnewyork.us/api/v3/views/i4gi-tjb9/query.json"

/** The real client, with a token, against the SODA3 fake, then `handlers` for what it leaves. */
const soda3 = (options: TestSoda3.Options, ...handlers: ReadonlyArray<TestHttpClient.Handler>) =>
  Soda3Client.layer({ appToken: Redacted.make("test-token") }).pipe(
    Layer.provideMerge(TestHttpClient.layer(TestSoda3.handler(options), ...handlers))
  )
const speeds = { datasets: { "i4gi-tjb9": NycOpenData.trafficSpeedRows } }
const empty = { datasets: { "i4gi-tjb9": [] } }

const query = (request: Omit<Soda3Client.QueryRequest, "domain" | "datasetId">) =>
  Soda3Client.Soda3Client.use((soda) => soda.query({ ...ref, ...request }))

describe("query", () => {
  it.effect("posts the query with the app token and returns the rows", () =>
    Effect.gen(function* () {
      const rows = yield* query({ query: "SELECT *" })
      expect(rows).toEqual(NycOpenData.trafficSpeedRows)
      const [request] = yield* TestHttpClient.requests
      expect(request?.method).toBe("POST")
      expect(request?.url.href).toBe(queryUrl)
      expect(request?.headers["x-app-token"]).toBe("test-token")
      expect(request?.headers.accept).toBe("application/json")
      expect(request?.body).toEqual({ query: "SELECT *" })
    }).pipe(Effect.provide(soda3(speeds)))
  )

  it.effect("sends a fragment as SoQL text with its values written in", () =>
    Effect.gen(function* () {
      yield* query({ query: Soql.selectAll({ where: Soql.eq("borough", "Queens"), limit: 1 }) })
      const [request] = yield* TestHttpClient.requests
      // SODA3 has no bind parameters: `:borough` would name a system column.
      expect(request?.body).toEqual({ query: "SELECT * WHERE `borough` = 'Queens' LIMIT 1" })
    }).pipe(Effect.provide(soda3(empty)))
  )

  it.effect("sends only body fields, whatever else the request carries", () =>
    Effect.gen(function* () {
      const curated = { ...ref, title: "DOT Traffic Speeds", row: "not a body field" }
      yield* Soda3Client.Soda3Client.use((soda) =>
        soda.query({ ...curated, query: "SELECT *", includeSynthetic: false })
      )
      const [request] = yield* TestHttpClient.requests
      expect(request?.body).toEqual({ query: "SELECT *", includeSynthetic: false })
    }).pipe(Effect.provide(soda3(empty)))
  )

  it.effect("a query that cannot be written is refused before anything is sent", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(query({ query: Soql.eq("bad`name", 1) }))
      expect(error._tag).toBe("SoqlError")
      expect(yield* TestHttpClient.requests).toEqual([])
    }).pipe(Effect.provide(soda3(empty)))
  )

  it.effect("a body that breaks QueryBody is refused before anything is sent", () =>
    Effect.gen(function* () {
      const pages = [
        { pageNumber: 1, pageSize: 0 },
        { pageNumber: -1, pageSize: 10 },
        { pageNumber: 1, pageSize: 1.5 }
      ]
      for (const page of pages) {
        const error = yield* Effect.flip(query({ query: "SELECT *", page }))
        expect(error).toMatchObject({ _tag: "HttpBodyError", reason: { _tag: "SchemaError" } })
      }
      expect(yield* TestHttpClient.requests).toEqual([])
    }).pipe(Effect.provide(soda3(speeds)))
  )

  it.effect("a refusal carries Socrata's own sentence", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(query({ query: "SELECT *" }))
      expect(error).toMatchObject({
        _tag: "SocrataError",
        status: 403,
        code: Samples.authenticationRequired.code,
        message: Samples.authenticationRequired.message
      })
    }).pipe(
      Effect.provide(
        soda3({}, () => Response.json(Samples.authenticationRequired, { status: 403 }))
      )
    )
  )

  it.effect("a query SODA3 cannot run fails with its code and sentence", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(query({ query: "SELECT * WHERE `no_such_column` = 'x'" }))
      expect(error).toMatchObject({
        _tag: "SocrataError",
        status: 400,
        code: Samples.noSuchColumn.code,
        message: Samples.noSuchColumn.message
      })
    }).pipe(Effect.provide(soda3({}, () => Response.json(Samples.noSuchColumn, { status: 400 }))))
  )

  it.effect("a refusal without a body still says what happened", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(query({ query: "SELECT *" }))
      expect(error).toMatchObject({ _tag: "SocrataError", message: "Socrata answered HTTP 502" })
    }).pipe(Effect.provide(soda3({}, () => new Response(null, { status: 502 }))))
  )

  it.effect("a body that is not rows fails to decode", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(query({ query: "SELECT *" }))
      expect(error._tag).toBe("SchemaError")
    }).pipe(Effect.provide(soda3({}, () => Response.json(Samples.catalogSearchResponse))))
  )
})

describe("the app token", () => {
  /** soda3 over the caller's own client: `wrap` changes the fake, as an app changes its HttpClient. */
  const overCaller = (wrap: (client: HttpClient.HttpClient) => HttpClient.HttpClient) =>
    Soda3Client.layer({ appToken: Redacted.make("test-token") }).pipe(
      Layer.provideMerge(
        Layer.effect(HttpClient.HttpClient, Effect.map(HttpClient.HttpClient, wrap)).pipe(
          Layer.provideMerge(TestHttpClient.layer(TestSoda3.handler(empty)))
        )
      )
    )

  it.effect("shows only as <redacted> in spans, whatever names the caller set", () => {
    const spans: Array<Tracer.NativeSpan> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      }
    })
    // The caller sends a secret of its own and marks it with a list that replaces the defaults.
    const proxied = HttpClient.mapRequest(
      HttpClientRequest.setHeader("proxy-authorization", "caller-secret")
    )
    return Effect.gen(function* () {
      yield* query({ query: "SELECT *" })
      const client = spans.find((span) => span.kind === "client")
      expect(client?.attributes.get("http.request.header.x-app-token")).toBe("<redacted>")
      expect(client?.attributes.get("http.request.header.proxy-authorization")).toBe("<redacted>")
    }).pipe(
      Effect.provide(overCaller(proxied)),
      // Header capture is opt-in.
      Effect.provideService(HttpClient.TracerHeaderFilter, () => true),
      Effect.provideService(Headers.CurrentRedactedNames, ["proxy-authorization"]),
      Effect.withTracer(tracer)
    )
  })

  it.effect("a failed request shows no token, logged while it runs or printed after", () => {
    const logged: Array<string> = []
    const capture = Logger.map(Logger.formatJson, (line) => {
      logged.push(line)
    })
    return Effect.gen(function* () {
      yield* TestHttpClient.failNext({ _tag: "Disconnect" })
      const error = yield* Effect.flip(query({ query: "SELECT *" }))
      expect(error._tag).toBe("HttpClientError")
      expect(logged).toHaveLength(1)
      expect(logged[0]).toContain('"x-app-token":"<redacted>"')
      for (const printed of [...logged, Inspectable.toStringUnknown(error), error.message]) {
        expect(printed).not.toContain("test-token")
      }
    }).pipe(
      // The caller's client logs each failure. That runs inside soda3's request,
      // so it prints with soda3's names.
      Effect.provide(
        Layer.merge(
          overCaller(
            HttpClient.tapError((error) => Effect.logWarning("request failed", error.request))
          ),
          Logger.layer([capture])
        )
      )
    )
  })
})

describe("streamRows", () => {
  const rows = NycOpenData.trafficSpeedRows
  const pageSize = rows.length
  // Two full pages, then an empty one.
  const twoPages = { datasets: { "i4gi-tjb9": [...rows, ...rows] } }

  it.effect("requests pages until a short one", () =>
    Effect.gen(function* () {
      const streamed = yield* Stream.runCollect(
        Soda3Client.streamRows({ ...ref, query: "SELECT *" }, pageSize)
      )
      expect(streamed).toEqual([...rows, ...rows])
      const bodies = (yield* TestHttpClient.requests).map((request) => request.body)
      expect(bodies).toEqual(
        [1, 2, 3].map((pageNumber) => ({ query: "SELECT *", page: { pageNumber, pageSize } }))
      )
    }).pipe(Effect.provide(soda3(twoPages)))
  )

  it.effect("stops after one request when the first page is short", () =>
    Effect.gen(function* () {
      const streamed = yield* Stream.runCollect(
        Soda3Client.streamRows({ ...ref, query: "SELECT *" }, pageSize + 1)
      )
      expect(streamed).toEqual(rows)
      expect(yield* TestHttpClient.requests).toHaveLength(1)
    }).pipe(Effect.provide(soda3(speeds)))
  )
})

describe("countRows", () => {
  it.effect("counts the rows a fragment matches", () =>
    Effect.gen(function* () {
      expect(yield* Soda3Client.countRows(ref, Soql.eq("borough", "Queens"))).toBe(33539349)
      const [request] = yield* TestHttpClient.requests
      expect(request?.body).toEqual({
        query: "SELECT count(*) AS count WHERE `borough` = 'Queens'",
        includeSynthetic: false
      })
    }).pipe(Effect.provide(soda3({}, () => Response.json(NycOpenData.trafficSpeedQueensCount))))
  )

  it.effect("a blank count fails instead of reading as 0", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Soda3Client.countRows(ref))
      expect(error._tag).toBe("SchemaError")
    }).pipe(
      Effect.provide(
        soda3({}, () => Response.json([{ ...NycOpenData.trafficSpeedCount[0], count: "" }]))
      )
    )
  )

  it.effect("counts every row without a fragment", () =>
    Effect.gen(function* () {
      expect(yield* Soda3Client.countRows(ref)).toBe(113269686)
      const [request] = yield* TestHttpClient.requests
      expect(request?.body).toEqual({ query: "SELECT count(*) AS count", includeSynthetic: false })
    }).pipe(Effect.provide(soda3({}, () => Response.json(NycOpenData.trafficSpeedCount))))
  )
})

describe("export", () => {
  const exported = (request: Omit<Soda3Client.ExportRequest, "domain" | "datasetId"> = {}) =>
    Stream.unwrap(
      Effect.map(Soda3Client.Soda3Client, (soda) => soda.export({ ...ref, ...request }))
    ).pipe(Stream.decodeText(), Stream.mkString)

  // SODA3 ignores Range and sends the whole file, as this fake does.
  const csv = () =>
    new Response(NycOpenData.trafficSpeedCsv, { headers: { "content-type": "text/csv" } })

  it.effect("streams the CSV and sends a Range header only when asked", () =>
    Effect.gen(function* () {
      expect(yield* exported()).toBe(NycOpenData.trafficSpeedCsv)
      yield* exported({
        range: { start: 0, end: 9 },
        query: Soql.selectAll({ limit: 1 }),
        // The serialization options SODA3's documentation shows.
        serializationOptions: { separator: "\t", bom: true }
      })
      yield* exported({ range: { start: 10 } })
      const [whole, ranged, open] = yield* TestHttpClient.requests
      expect(whole?.url.href).toBe(
        "https://data.cityofnewyork.us/api/v3/views/i4gi-tjb9/export.csv"
      )
      expect(whole?.headers.range).toBeUndefined()
      expect(whole?.body).toEqual({})
      expect(ranged?.headers.range).toBe("bytes=0-9")
      expect(ranged?.body).toEqual({
        query: "SELECT * LIMIT 1",
        serializationOptions: { separator: "\t", bom: true }
      })
      expect(open?.url.pathname).toBe("/api/v3/views/i4gi-tjb9/export.csv")
      expect(open?.headers.range).toBe("bytes=10-")
    }).pipe(Effect.provide(soda3({}, csv)))
  )

  it.effect("a body that breaks ExportBody is refused before anything is sent", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(exported({ timeout: 0 }))
      expect(error).toMatchObject({ _tag: "HttpBodyError", reason: { _tag: "SchemaError" } })
      expect(yield* TestHttpClient.requests).toEqual([])
    }).pipe(Effect.provide(soda3({}, csv)))
  )

  it.effect("a refusal fails the stream with Socrata's sentence", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(exported())
      expect(error).toMatchObject({
        _tag: "SocrataError",
        status: 403,
        code: Samples.invalidAppToken.code,
        message: Samples.invalidAppToken.message
      })
    }).pipe(
      Effect.provide(soda3({}, () => Response.json(Samples.invalidAppToken, { status: 403 })))
    )
  )
})

describe("spans", () => {
  it.effect("query, export and streamRows name the dataset, and only the dataset", () => {
    const spans: Array<Tracer.NativeSpan> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      }
    })
    const csv = () =>
      new Response(NycOpenData.trafficSpeedCsv, { headers: { "content-type": "text/csv" } })
    return Effect.gen(function* () {
      yield* query({ query: "SELECT *" })
      yield* Stream.runDrain(Soda3Client.streamRows({ ...ref, query: "SELECT *" }))
      yield* Stream.runDrain(
        Stream.unwrap(Effect.map(Soda3Client.Soda3Client, (soda) => soda.export(ref)))
      )
      for (const name of ["Soda3Client.query", "Soda3Client.streamRows", "Soda3Client.export"]) {
        const span = spans.find((candidate) => candidate.name === name)
        expect(Object.fromEntries(span?.attributes ?? [])).toEqual({
          "socrata.domain": "data.cityofnewyork.us",
          "socrata.dataset_id": "i4gi-tjb9"
        })
      }
      const values = spans.flatMap((span) => [...span.attributes.values()].map(String))
      expect(values.filter((value) => value.includes("test-token"))).toEqual([])
    }).pipe(Effect.provide(soda3(speeds, csv)), Effect.withTracer(tracer))
  })
})
