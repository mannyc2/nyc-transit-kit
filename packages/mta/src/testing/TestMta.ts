/**
 * The MTA's feeds in memory: the GTFS-realtime and elevator feeds behind the
 * MTA's API gateway, the GTFS static bucket, and Bus Time. Each feed the
 * options give is served at its URL; a known feed they leave out goes to the
 * next handler. The rest gets the MTA's own answers: a gateway path with no
 * feed behind it answers HTTP 200 with S3's `NoSuchKey` XML, the gateway
 * refuses a HEAD or a route it does not serve with 403, the bucket answers a
 * missing zip with 403 and S3's `AccessDenied` XML, and Bus Time answers a
 * request without a key with 401. `conformance` holds the rules this fake and
 * the live MTA both obey.
 *
 * @stability unstable
 * @since 0.4.0
 */
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import type * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import type * as HttpClientResponse from "effect/http/HttpClientResponse"
import type * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as BusTime from "../BusTime"
import * as ElevatorEscalator from "../ElevatorEscalator"
import * as GtfsRealtime from "../GtfsRealtime"
import * as GtfsStatic from "../GtfsStatic"
import * as Samples from "./Samples"

/** A zip on the static bucket: the headers a HEAD answers with, and the bytes a GET sends. */
export interface StaticZip {
  readonly headers: Record.ReadonlyRecord<string, string>
  readonly bytes: Uint8Array
}

export interface Options {
  /** Feed bytes by `GtfsRealtime` feed name. */
  readonly gtfsRealtime?: { readonly [Name in GtfsRealtime.FeedName]?: Uint8Array }
  /** Rows by `ElevatorEscalator` feed name, sent as JSON under the MTA's own content type. */
  readonly elevatorEscalator?: {
    readonly [Name in ElevatorEscalator.FeedName]?: ReadonlyArray<unknown>
  }
  /** Zips by `GtfsStatic` feed name. */
  readonly gtfsStatic?: { readonly [Name in GtfsStatic.FeedName]?: StaticZip }
}

const gateway = "https://api-endpoint.mta.info"
const feedPath = `${gateway}/Dataservice/mtagtfsfeeds/`
const bucket = "https://rrgtfsfeeds.s3.amazonaws.com"
const busTime = "https://bustime.mta.info/api/siri/"
const xml = { "content-type": "application/xml" }
// The MTA labels its elevator JSON with this literal content type.
const elevatorContentType = `\${header.s3FileType}`

/** The name of the feed at `url`, if one of `feeds` lives there. */
const feedAt = <Name extends string>(
  feeds: Record.ReadonlyRecord<Name, { readonly url: string }>,
  url: string
) => Record.keys(feeds).find((name) => feeds[name].url === url)

const fromGateway = (options: Options, request: TestHttpClient.SentRequest, url: string) => {
  if (request.method === "HEAD") {
    return new Response(null, { status: 403 })
  }
  if (request.method !== "GET" || !url.startsWith(feedPath)) {
    return Response.json(Samples.mtaGatewayForbidden, { status: 403 })
  }
  const realtime = feedAt(GtfsRealtime.feeds, url)
  if (realtime !== undefined) {
    const bytes = options.gtfsRealtime?.[realtime]
    return bytes === undefined ? undefined : new Response(bytes.slice())
  }
  const elevator = feedAt(ElevatorEscalator.feeds, url)
  if (elevator !== undefined) {
    const rows = options.elevatorEscalator?.[elevator]
    return rows === undefined
      ? undefined
      : Response.json(rows, { headers: { "content-type": elevatorContentType } })
  }
  return new Response(Samples.mtaFeedNoSuchKey, { headers: xml })
}

const fromBucket = (options: Options, request: TestHttpClient.SentRequest, url: string) => {
  const name = feedAt(GtfsStatic.feeds, url)
  if (name === undefined) {
    const body = request.method === "HEAD" ? null : Samples.gtfsStaticAccessDenied
    return new Response(body, { status: 403, headers: xml })
  }
  const zip = options.gtfsStatic?.[name]
  if (zip === undefined) {
    return undefined
  }
  if (request.method === "HEAD") {
    return new Response(null, { headers: zip.headers })
  }
  // The bytes may be cut down, so a GET leaves out the HEAD's content-length.
  const headers = Record.filter(zip.headers, (_, key) => key.toLowerCase() !== "content-length")
  return request.method === "GET" ? new Response(zip.bytes.slice(), { headers }) : undefined
}

const fromBusTime = (request: TestHttpClient.SentRequest) =>
  request.url.searchParams.has("key")
    ? undefined
    : Response.json(Samples.busTimeKeyRequired, { status: 401 })

/** A `TestHttpClient` handler that answers like the MTA's feeds. */
export const handler =
  (options: Options = {}): TestHttpClient.Handler =>
  (request) => {
    const url = `${request.url.origin}${request.url.pathname}`
    switch (request.url.origin) {
      case gateway:
        return fromGateway(options, request, url)
      case bucket:
        return fromBucket(options, request, url)
      default:
        return url.startsWith(busTime) ? fromBusTime(request) : undefined
    }
  }

/** An `HttpClient` that answers like the MTA's feeds, and the `TestHttpClient` that records it. */
export const layer = (
  options: Options = {}
): Layer.Layer<HttpClient.HttpClient | TestHttpClient.TestHttpClient> =>
  TestHttpClient.layer(handler(options))

/** One rule: an Effect that fails unless the MTA answers as it did when its samples were captured. */
export type Rule = Effect.Effect<
  void,
  TestHttpClient.ConformanceFailure | HttpClientError.HttpClientError,
  HttpClient.HttpClient
>

// S3's error code in its XML, such as NoSuchKey.
const s3Code = (body: string) => /<Code>([^<]*)<\/Code>/.exec(body)?.[1] ?? "no S3 error code"

const KeyRequired = Schema.Struct({
  Siri: Schema.Struct({
    ServiceDelivery: Schema.Struct({
      VehicleMonitoringDelivery: Schema.Array(
        Schema.Struct({ ErrorCondition: Schema.Struct({ Description: Schema.String }) })
      )
    })
  })
})
const decodeKeyRequired = Schema.decodeUnknownOption(Schema.fromJsonString(KeyRequired))

// Bus Time's own sentence for what went wrong, in its SIRI body.
const siriError = (body: string) =>
  Option.match(decodeKeyRequired(body), {
    onNone: () => "no SIRI error",
    onSome: ({ Siri }) =>
      Siri.ServiceDelivery.VehicleMonitoringDelivery[0]?.ErrorCondition.Description ??
      "no SIRI error"
  })

/**
 * The MTA's refusals, as Effects keyed by rule name. Unit tests run them
 * against `layer()`; a canary runs them against the live MTA. Each asks for a
 * path with no feed behind it, or leaves out the key, so none downloads a feed.
 */
export const conformance = (): Record.ReadonlyRecord<string, Rule> => {
  const rules: { [name: string]: Rule } = {}
  const rule = (
    name: string,
    request: HttpClientRequest.HttpClientRequest,
    expected: string,
    describe: (response: HttpClientResponse.HttpClientResponse, body: string) => string
  ) => {
    rules[name] = Effect.gen(function* () {
      const response = yield* HttpClient.execute(request)
      const actual = describe(response, yield* response.text)
      if (actual !== expected) {
        return yield* new TestHttpClient.ConformanceFailure({ rule: name, expected, actual })
      }
    })
  }

  rule(
    "a GTFS-realtime path with no feed answers 200 with S3's NoSuchKey XML",
    HttpClientRequest.get(`${feedPath}nyct%2Fgtfs-missing`),
    "200 application/xml NoSuchKey",
    (response, body) =>
      `${response.status} ${response.headers["content-type"] ?? "no content type"} ${s3Code(body)}`
  )
  rule(
    "the API gateway refuses HEAD on a feed with 403",
    HttpClientRequest.head(GtfsRealtime.feeds["staten-island-railway"].url),
    "403",
    (response) => `${response.status}`
  )
  rule(
    "the static bucket answers a missing zip with 403 and S3's AccessDenied XML",
    HttpClientRequest.get(`${bucket}/gtfs_missing.zip`),
    "403 AccessDenied",
    (response, body) => `${response.status} ${s3Code(body)}`
  )
  rule(
    "Bus Time answers a request without a key with 401",
    HttpClientRequest.get(BusTime.feeds["vehicle-monitoring"].url, { acceptJson: true }),
    "401 API key required.",
    (response, body) => `${response.status} ${siriError(body)}`
  )
  return rules
}
