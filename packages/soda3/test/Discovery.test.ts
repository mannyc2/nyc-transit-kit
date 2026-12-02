import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Tracer from "effect/Tracer"
import * as Discovery from "../src/Discovery"
import { SocrataDatasetId, SocrataDomain } from "../src/Socrata"
import * as Samples from "../src/testing/Samples"
import * as TestHttpClient from "../src/testing/TestHttpClient"
import * as TestSoda3 from "../src/testing/TestSoda3"

const domain = SocrataDomain.make("data.cityofnewyork.us")
const datasetId = SocrataDatasetId.make("i4gi-tjb9")
// Discovery lists i4gi-tjb9 on data.cityofnewyork.us.
const catalog = TestSoda3.layer({ catalog: Samples.catalogSearchResponse.results })

describe("search", () => {
  it.effect("searches one domain's datasets and decodes the real response", () =>
    Effect.gen(function* () {
      const response = yield* Discovery.search({ domain, query: "traffic speeds", limit: 5 })
      expect(response.results[0]?.resource.name).toBe("DOT Traffic Speeds")
      const [request] = yield* TestHttpClient.requests
      expect(request?.method).toBe("GET")
      expect(`${request?.url.origin}${request?.url.pathname}`).toBe(Discovery.url)
      expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
        domains: "data.cityofnewyork.us",
        search_context: "data.cityofnewyork.us",
        only: "dataset",
        q: "traffic speeds",
        limit: "5"
      })
      // Discovery is public: no app token goes with it.
      expect(request?.headers["x-app-token"]).toBeUndefined()
    }).pipe(Effect.provide(catalog))
  )

  it.effect("Discovery's error sentence becomes the message", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Discovery.search({ domain: SocrataDomain.make("not-a-domain.example") })
      )
      expect(error).toMatchObject({
        _tag: "SocrataError",
        status: 404,
        message: Samples.discoveryDomainNotFound.error
      })
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(() => Response.json(Samples.discoveryDomainNotFound, { status: 404 }))
      )
    )
  )
})

describe("metadata", () => {
  it.effect("asks for the id and returns its result", () =>
    Effect.gen(function* () {
      const result = yield* Discovery.metadata({ domain, datasetId })
      expect(result.resource.id).toBe(datasetId)
      const [request] = yield* TestHttpClient.requests
      expect(request?.url.searchParams.get("ids")).toBe("i4gi-tjb9")
    }).pipe(Effect.provide(catalog))
  )

  it.effect("an id Discovery does not know is DatasetNotFound, not an empty success", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Discovery.metadata({ domain, datasetId }))
      expect(error._tag).toBe("DatasetNotFound")
      expect(error.message).toBe("data.cityofnewyork.us has no public dataset i4gi-tjb9")
    }).pipe(Effect.provide(TestSoda3.layer()))
  )

  // This server ignores `ids` and lists i4gi-tjb9 whatever is asked.
  it.effect("a result for another id is not taken for the one asked about", () =>
    Effect.gen(function* () {
      const other = SocrataDatasetId.make("ycrg-ses3")
      const error = yield* Effect.flip(Discovery.metadata({ domain, datasetId: other }))
      expect(error._tag).toBe("DatasetNotFound")
    }).pipe(
      Effect.provide(TestHttpClient.layer(() => Response.json(Samples.catalogSearchResponse)))
    )
  )
})

it.effect("columns zips Discovery's parallel column arrays", () =>
  Effect.gen(function* () {
    const result = yield* Discovery.metadata({ domain, datasetId })
    const columns = Discovery.columns(result)
    expect(columns).toHaveLength(result.resource.columns_field_name.length)
    expect(columns.find((column) => column.field === "data_as_of")).toEqual({
      field: "data_as_of",
      name: "DATA_AS_OF",
      datatype: "Calendar date",
      description: ""
    })
  }).pipe(Effect.provide(catalog))
)

it.effect("spans name the domain, and metadata the dataset too", () => {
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
    yield* Discovery.metadata({ domain, datasetId })
    expect(Object.fromEntries(named("Discovery.metadata")?.attributes ?? [])).toEqual({
      "socrata.domain": "data.cityofnewyork.us",
      "socrata.dataset_id": "i4gi-tjb9"
    })
    const search = named("Discovery.search")
    expect(Object.fromEntries(search?.attributes ?? [])).toEqual({
      "socrata.domain": "data.cityofnewyork.us"
    })
    // metadata searches, and the search sends the request.
    expect(Option.getOrUndefined(search?.parent ?? Option.none())).toBe(named("Discovery.metadata"))
    const client = spans.find((span) => span.kind === "client")
    expect(Option.getOrUndefined(client?.parent ?? Option.none())).toBe(search)
  }).pipe(Effect.provide(catalog), Effect.withTracer(tracer))
})
