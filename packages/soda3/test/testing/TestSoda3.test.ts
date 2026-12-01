import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Redacted from "effect/Redacted"
// The NYC DOT rows belong to nyc-open-data, which depends on soda3, so they are reached by path.
import * as NycOpenData from "../../../nyc-open-data/src/testing/Samples"
import * as Discovery from "../../src/Discovery"
import { SocrataDatasetId, SocrataDomain } from "../../src/Socrata"
import * as Samples from "../../src/testing/Samples"
import * as TestHttpClient from "../../src/testing/TestHttpClient"
import * as TestSoda3 from "../../src/testing/TestSoda3"

const send = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClient.HttpClient.use((client) => client.execute(request))

const withToken = (request: HttpClientRequest.HttpClientRequest) =>
  send(request.pipe(HttpClientRequest.setHeader("x-app-token", "token")))

const views = "https://data.cityofnewyork.us/api/v3/views/i4gi-tjb9"
const query = `${views}/query.json`

describe("refusals", () => {
  // Whatever the fake does not answer gets a plain 200.
  const answered = TestHttpClient.layer(TestSoda3.handler(), () => new Response(null))

  it.effect("refuses SODA3 without an app token, as Socrata does", () =>
    Effect.gen(function* () {
      const response = yield* send(HttpClientRequest.post(query))
      expect(response.status).toBe(403)
      expect(yield* response.json).toEqual(Samples.authenticationRequired)
    }).pipe(Effect.provide(answered))
  )

  it.effect("refuses the exports and paging SODA3 refuses, with its real answers", () =>
    Effect.gen(function* () {
      for (const format of ["json", "geojson"]) {
        const refused = yield* withToken(HttpClientRequest.post(`${views}/export.${format}`))
        expect(refused.status).toBe(406)
        expect(yield* refused.json).toEqual(Samples.exportTypeUnavailable)
      }
      const csv = yield* withToken(HttpClientRequest.post(`${views}/export.csv`))
      expect(csv.status).toBe(200)
      const page = { pageNumber: 2, pageSize: 2 }
      const discarded = yield* withToken(
        HttpClientRequest.post(query).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            query: "SELECT *",
            page,
            orderingSpecifier: "discard"
          })
        )
      )
      expect(discarded.status).toBe(400)
      expect(yield* discarded.json).toEqual(Samples.discardWithPaging)
      const unpaged = yield* withToken(
        HttpClientRequest.post(query).pipe(
          HttpClientRequest.bodyJsonUnsafe({ query: "SELECT *", orderingSpecifier: "discard" })
        )
      )
      expect(unpaged.status).toBe(200)
    }).pipe(Effect.provide(answered))
  )

  it.effect("passes SODA3 with a token, and Discovery without one", () =>
    Effect.gen(function* () {
      const passed = yield* withToken(HttpClientRequest.post(query))
      expect(passed.status).toBe(200)
      const discovery = yield* send(
        HttpClientRequest.get("https://api.us.socrata.com/api/catalog/v1")
      )
      expect(discovery.status).toBe(200)
      expect(yield* TestHttpClient.requests).toHaveLength(2)
    }).pipe(Effect.provide(answered))
  )
})

describe("datasets", () => {
  const rows = NycOpenData.trafficSpeedRows
  const speeds = TestSoda3.layer({ datasets: { "i4gi-tjb9": rows } })
  const rowsOf = (body: object) =>
    Effect.flatMap(
      withToken(HttpClientRequest.post(query).pipe(HttpClientRequest.bodyJsonUnsafe(body))),
      (response) => response.json
    )

  it.effect("query.json answers with every row when no page is asked for", () =>
    Effect.gen(function* () {
      expect(yield* rowsOf({ query: "SELECT *" })).toEqual(rows)
    }).pipe(Effect.provide(speeds))
  )

  it.effect("a page is a 1-indexed slice of pageSize rows, short or empty at the end", () =>
    Effect.gen(function* () {
      const page = (pageNumber: number, pageSize: number) =>
        rowsOf({ query: "SELECT *", page: { pageNumber, pageSize } })
      expect(yield* page(1, 1)).toEqual([rows[0]])
      expect(yield* page(2, 1)).toEqual([rows[1]])
      expect(yield* page(3, 1)).toEqual([])
      expect(yield* page(1, rows.length + 1)).toEqual(rows)
    }).pipe(Effect.provide(speeds))
  )

  it.effect("a dataset it was not given, or a body it cannot read, goes to the next handler", () =>
    Effect.gen(function* () {
      const other = yield* withToken(
        HttpClientRequest.post(
          `https://data.cityofnewyork.us/api/v3/views/ycrg-ses3/query.json`
        ).pipe(HttpClientRequest.bodyJsonUnsafe({ query: "SELECT *" }))
      )
      expect(yield* other.text).toBe("next")
      const unread = yield* withToken(
        HttpClientRequest.post(query).pipe(HttpClientRequest.bodyText("SELECT *"))
      )
      expect(yield* unread.text).toBe("next")
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(
          TestSoda3.handler({ datasets: { "i4gi-tjb9": rows } }),
          () => new Response("next")
        )
      )
    )
  )
})

describe("Discovery", () => {
  const domain = SocrataDomain.make("data.cityofnewyork.us")

  it.effect("a search lists the catalog entries on its domains and ids", () =>
    Effect.gen(function* () {
      const ids = (response: Discovery.SearchResponse) =>
        response.results.map((result) => result.resource.id)
      expect(ids(yield* Discovery.search({ domain }))).toEqual(["i4gi-tjb9"])
      expect(
        ids(yield* Discovery.search({ domain, ids: [SocrataDatasetId.make("zzzz-zzzz")] }))
      ).toEqual([])
      const elsewhere = yield* Discovery.search({ domain: SocrataDomain.make("data.ny.gov") })
      expect(elsewhere).toEqual({ results: [], resultSetSize: 0 })
    }).pipe(Effect.provide(TestSoda3.layer({ catalog: Samples.catalogSearchResponse.results })))
  )
})

describe("conformance", () => {
  const rules = TestSoda3.conformance({
    domain: "data.cityofnewyork.us",
    dataset: "i4gi-tjb9",
    appToken: Redacted.make("test-token")
  })

  for (const [name, rule] of Object.entries(rules)) {
    it.effect(name, () => rule.pipe(Effect.provide(TestSoda3.layer())))
  }

  it.effect(
    "every rule fails, saying what it expected and got, when the API answers otherwise",
    () =>
      Effect.gen(function* () {
        const failures = yield* Effect.forEach(Object.values(rules), (rule) => Effect.flip(rule), {
          concurrency: 1
        })
        expect(failures.map((failure) => failure._tag)).toEqual(
          Object.keys(rules).map(() => "ConformanceFailure")
        )
        expect(failures[0]?.message).toBe(
          "query.json without an app token is 403 authentication_required: expected 403 authentication_required, got 418 without an error code"
        )
      }).pipe(Effect.provide(TestHttpClient.layer(() => Response.json({}, { status: 418 }))))
  )
})
