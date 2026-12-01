/**
 * SODA3 and the Socrata Discovery API in memory. It serves the rows it is given
 * from `query.json`, page by page as SODA3 pages them, searches the catalog it
 * is given, and refuses what Socrata refuses with Socrata's own answers. It
 * runs no SoQL. `conformance` holds the rules this fake and the live API both
 * obey.
 *
 * @stability unstable
 * @since 0.4.0
 */
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import type * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import type * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as Samples from "./Samples"
import * as TestHttpClient from "./TestHttpClient"

/** A Discovery result: what `catalog/v1` lists for one dataset, such as `Samples.catalogSearchResponse.results[0]`. */
export interface CatalogEntry {
  readonly resource: { readonly id: string }
  readonly metadata: { readonly domain: string }
}

export interface Options {
  /** Rows by dataset id, such as `i4gi-tjb9`, on any domain. */
  readonly datasets?: Readonly<Record<string, ReadonlyArray<Readonly<Record<string, unknown>>>>>
  /** What Discovery lists. A search returns the entries on its `domains` and `ids`. */
  readonly catalog?: ReadonlyArray<CatalogEntry>
}

const discoveryUrl = "https://api.us.socrata.com/api/catalog/v1"
const queryPath = /^\/api\/v3\/views\/([a-z0-9]{4}-[a-z0-9]{4})\/query\.json$/

// Socrata's own answers to what it refuses, from Samples. Discovery needs no token.
const refusal = (request: TestHttpClient.SentRequest): Response | undefined => {
  const { pathname } = request.url
  if (!pathname.startsWith("/api/v3/")) {
    return undefined
  }
  if (request.headers["x-app-token"] === undefined) {
    return Response.json(Samples.authenticationRequired, { status: 403 })
  }
  if (/\/export\.(?:json|geojson)$/.test(pathname)) {
    return Response.json(Samples.exportTypeUnavailable, { status: 406 })
  }
  const { body } = request
  return Predicate.hasProperty(body, "page") &&
    Predicate.hasProperty(body, "orderingSpecifier") &&
    body.orderingSpecifier === "discard"
    ? Response.json(Samples.discardWithPaging, { status: 400 })
    : undefined
}

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

// What the fake reads of a query.json body: SoQL it does not run, and the page.
const QueryBody = Schema.Struct({
  query: Schema.String,
  page: Schema.optionalKey(Schema.Struct({ pageNumber: PositiveInt, pageSize: PositiveInt }))
})
const decodeQueryBody = Schema.decodeUnknownOption(QueryBody)

// A page is a 1-indexed slice of `pageSize` rows; past the last row, a page is empty.
const query = (options: Options, request: TestHttpClient.SentRequest): Response | undefined => {
  const id = queryPath.exec(request.url.pathname)?.[1]
  const rows = id === undefined ? undefined : options.datasets?.[id]
  if (request.method !== "POST" || rows === undefined) {
    return undefined
  }
  return Option.match(decodeQueryBody(request.body), {
    onNone: () => undefined,
    onSome: ({ page }) =>
      Response.json(
        page === undefined
          ? rows
          : rows.slice((page.pageNumber - 1) * page.pageSize, page.pageNumber * page.pageSize)
      )
  })
}

const discovery = (options: Options, request: TestHttpClient.SentRequest): Response | undefined => {
  if (request.method !== "GET" || `${request.url.origin}${request.url.pathname}` !== discoveryUrl) {
    return undefined
  }
  const domains = request.url.searchParams.getAll("domains")
  const ids = request.url.searchParams.getAll("ids")
  const results = (options.catalog ?? []).filter(
    (entry) =>
      (domains.length === 0 || domains.includes(entry.metadata.domain)) &&
      (ids.length === 0 || ids.includes(entry.resource.id))
  )
  return Response.json({ ...Samples.discoveryNoResults, results, resultSetSize: results.length })
}

/**
 * A `TestHttpClient` handler that answers like SODA3 and Discovery. Without
 * an `X-App-Token` header, SODA3 gets Socrata's 403; `export.json` and
 * `export.geojson` get its 406, and a page asked for with
 * `orderingSpecifier: "discard"` its 400. `query.json` on a dataset in
 * `datasets` gets its rows, or the page asked for. A Discovery search gets the
 * `catalog` entries on its domains and ids, and ignores its other parameters.
 * Anything else goes to the next handler.
 */
export const handler =
  (options: Options = {}): TestHttpClient.Handler =>
  (request) =>
    refusal(request) ?? query(options, request) ?? discovery(options, request)

/** An `HttpClient` that answers like SODA3 and Discovery, and the `TestHttpClient` that records it. */
export const layer = (
  options: Options = {}
): Layer.Layer<HttpClient.HttpClient | TestHttpClient.TestHttpClient> =>
  TestHttpClient.layer(handler(options))

/** Where `conformance` sends its requests: a public dataset, and an app token for it. */
export interface Target {
  readonly domain: string
  readonly dataset: string
  readonly appToken: Redacted.Redacted
}

/** One rule: an Effect that fails unless the API answers as Socrata does. */
export type Rule = Effect.Effect<
  void,
  TestHttpClient.ConformanceFailure | HttpClientError.HttpClientError,
  HttpClient.HttpClient
>

const ErrorCode = Schema.Struct({ code: Schema.String })
const decodeErrorCode = Schema.decodeUnknownOption(Schema.fromJsonString(ErrorCode))

const SearchResults = Schema.Struct({ results: Schema.Array(Schema.Unknown) })
const decodeSearchResults = Schema.decodeUnknownOption(Schema.fromJsonString(SearchResults))

// A refusal as a rule compares it: the status and Socrata's error code.
const statusAndCode = (status: number, body: string) =>
  `${status} ${Option.match(decodeErrorCode(body), {
    onNone: () => "without an error code",
    onSome: ({ code }) => code
  })}`

// A search as a rule compares it: the status and whether results came back.
const statusAndResults = (status: number, body: string) =>
  `${status} ${Option.isSome(decodeSearchResults(body)) ? "with results" : "without results"}`

/**
 * The rules SODA3 and Discovery obey, as Effects keyed by rule name. Unit
 * tests run them against `layer()`; a canary runs them against the live API.
 * Each sends one small request, the way the live API needs it: a JSON body,
 * and the target's app token wherever the rule is not about its absence.
 */
export const conformance = (target: Target): Readonly<Record<string, Rule>> => {
  const rules: Record<string, Rule> = {}
  const rule = (
    name: string,
    request: HttpClientRequest.HttpClientRequest,
    expected: string,
    describe: (status: number, body: string) => string
  ) => {
    rules[name] = Effect.gen(function* () {
      const response = yield* HttpClient.execute(request)
      const actual = describe(response.status, yield* response.text)
      if (actual !== expected) {
        return yield* new TestHttpClient.ConformanceFailure({ rule: name, expected, actual })
      }
    })
  }
  const view = (file: string, body: object) =>
    HttpClientRequest.post(`https://${target.domain}/api/v3/views/${target.dataset}/${file}`, {
      acceptJson: true
    }).pipe(HttpClientRequest.bodyJsonUnsafe(body))
  const withToken = HttpClientRequest.setHeader("x-app-token", Redacted.value(target.appToken))
  const firstRow = { query: "SELECT * LIMIT 1" }

  rule(
    "query.json without an app token is 403 authentication_required",
    view("query.json", firstRow),
    `403 ${Samples.authenticationRequired.code}`,
    statusAndCode
  )
  for (const format of ["json", "geojson"]) {
    rule(
      `export.${format} is 406 unacceptable_response_type`,
      withToken(view(`export.${format}`, firstRow)),
      `406 ${Samples.exportTypeUnavailable.code}`,
      statusAndCode
    )
  }
  rule(
    "paging with orderingSpecifier discard is 400 invalid_request",
    withToken(
      view("query.json", {
        query: "SELECT *",
        page: { pageNumber: 1, pageSize: 1 },
        orderingSpecifier: "discard"
      })
    ),
    `400 ${Samples.discardWithPaging.code}`,
    statusAndCode
  )
  rule(
    "Discovery answers a search without an app token",
    HttpClientRequest.get(discoveryUrl, {
      acceptJson: true,
      urlParams: { domains: target.domain, ids: target.dataset }
    }),
    "200 with results",
    statusAndResults
  )
  return rules
}
