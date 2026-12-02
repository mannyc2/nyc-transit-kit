/**
 * MTA GTFS-realtime feeds: protobuf `FeedMessage`s for trip updates and alerts.
 */
import * as Digest from "effect/crypto/Digest"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as UrlParams from "effect/http/UrlParams"
import * as Option from "effect/Option"
import * as ProtobufDescriptor from "effect/protobuf/ProtobufDescriptor"
import * as ProtobufMessage from "effect/protobuf/ProtobufMessage"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Descriptor from "./internal/GtfsRealtimeDescriptor"
import { FeedNotFound, gatewayClient } from "./internal/Refusal"

export { FeedNotFound }

export interface Feed {
  readonly title: string
  readonly kind: "trip-updates" | "alerts"
  readonly url: string
}

const dataservice = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/"

const tripUpdates = (title: string, path: string): Feed => ({
  title,
  kind: "trip-updates",
  url: `${dataservice}${path}`
})

const alerts = (title: string, path: string): Feed => ({
  title,
  kind: "alerts",
  url: `${dataservice}${path}`
})

export const feeds = {
  "subway-ace": tripUpdates("Subway A/C/E", "nyct%2Fgtfs-ace"),
  "subway-bdfm": tripUpdates("Subway B/D/F/M", "nyct%2Fgtfs-bdfm"),
  "subway-g": tripUpdates("Subway G", "nyct%2Fgtfs-g"),
  "subway-jz": tripUpdates("Subway J/Z", "nyct%2Fgtfs-jz"),
  "subway-nqrw": tripUpdates("Subway N/Q/R/W", "nyct%2Fgtfs-nqrw"),
  "subway-l": tripUpdates("Subway L", "nyct%2Fgtfs-l"),
  "subway-1234567": tripUpdates("Subway 1/2/3/4/5/6/7", "nyct%2Fgtfs"),
  "staten-island-railway": tripUpdates("Staten Island Railway", "nyct%2Fgtfs-si"),
  lirr: tripUpdates("Long Island Rail Road", "lirr%2Fgtfs-lirr"),
  "metro-north": tripUpdates("Metro-North Railroad", "mnr%2Fgtfs-mnr"),
  "alerts-all": alerts("All MTA service alerts", "camsys%2Fall-alerts"),
  "alerts-subway": alerts("Subway service alerts", "camsys%2Fsubway-alerts"),
  "alerts-bus": alerts("Bus service alerts", "camsys%2Fbus-alerts"),
  "alerts-lirr": alerts("LIRR service alerts", "camsys%2Flirr-alerts"),
  "alerts-metro-north": alerts("Metro-North service alerts", "camsys%2Fmnr-alerts")
} satisfies Record<string, Feed>
export type FeedName = keyof typeof feeds

// GTFS-realtime and the NYCT subway extension, which extends FeedHeader, TripDescriptor and
// StopTimeUpdate at 1001. The alert feeds' Mercury extension uses 1001 on FeedHeader too, so it
// would need a registry of its own.
const registry = Result.getOrThrow(
  ProtobufDescriptor.make([Descriptor.gtfsRealtime, Descriptor.nyctSubway])
)
const messageDescriptor = (typeName: string) =>
  Option.getOrThrow(Option.fromUndefinedOr(registry.getMessage(typeName)))
const extension = (extendee: string) =>
  Option.getOrThrow(Option.fromUndefinedOr(registry.findExtension(extendee, 1001)))

const FeedMessageDescriptor = messageDescriptor("transit_realtime.FeedMessage")
const FeedHeaderDescriptor = messageDescriptor("transit_realtime.FeedHeader")

/**
 * A decoded GTFS-realtime feed, field names as in gtfs-realtime.proto: snake_case, 64-bit
 * integers as bigints, enums as their numbers, absent fields left out and repeated fields `[]`.
 */
export type FeedMessage = Descriptor.FeedMessage
export type FeedHeader = Descriptor.FeedHeader
export type FeedEntity = Descriptor.FeedEntity
export type TripDescriptor = Descriptor.TripDescriptor
export type StopTimeUpdate = Descriptor.TripUpdate_StopTimeUpdate
/** NYCT's subway extension of `FeedHeader`. */
export type NyctFeedHeader = Descriptor.NyctFeedHeader
/** NYCT's subway extension of `TripDescriptor`: train id, assignment and direction. */
export type NyctTripDescriptor = Descriptor.NyctTripDescriptor
/** NYCT's subway extension of `StopTimeUpdate`: scheduled and actual track. */
export type NyctStopTimeUpdate = Descriptor.NyctStopTimeUpdate

export class GtfsRealtimeDecodeError extends Schema.TaggedError<GtfsRealtimeDecodeError>()(
  "GtfsRealtimeDecodeError",
  { cause: Schema.Defect() }
) {
  override get message() {
    return `The bytes are not a GTFS-realtime FeedMessage (${String(this.cause)})`
  }
}

const decodeFeedMessage = ProtobufMessage.decode(FeedMessageDescriptor)

// effect/protobuf decodes to plain objects that follow the descriptor, which FeedMessage spells out.
const asFeedMessage = (message: ProtobufMessage.Message): FeedMessage => message as FeedMessage

export const decode = (bytes: Uint8Array): Effect.Effect<FeedMessage, GtfsRealtimeDecodeError> =>
  Effect.suspend(() => Effect.fromResult(decodeFeedMessage(bytes))).pipe(
    Effect.mapError((cause) => new GtfsRealtimeDecodeError({ cause })),
    Effect.map(asFeedMessage)
  )

const jsonValue = (type: ProtobufDescriptor.ValueType, value: unknown): unknown => {
  switch (type.kind) {
    case "enum":
      return type.enum.values.find((candidate) => candidate.number === value)?.name ?? value
    case "message":
      return jsonMessage(type.message, value as ProtobufMessage.Message)
    case "scalar":
      return typeof value === "bigint" ? Number(value) : value
  }
}

const jsonMessage = (
  descriptor: ProtobufDescriptor.MessageDescriptor,
  message: ProtobufMessage.Message
): { readonly [key: string]: unknown } => {
  const json: Record<string, unknown> = {}
  // The generated descriptor lists fields in number order, as protobuf.js wrote the keys.
  for (const field of descriptor.fields) {
    const value = message[field.name]
    if (value === undefined || (Array.isArray(value) && value.length === 0)) continue
    json[field.proto.json_name ?? field.name] = Array.isArray(value)
      ? value.map((item) => jsonValue(field.type, item))
      : jsonValue(field.type, value)
  }
  return json
}

/**
 * The feed as plain JSON: camelCase keys, 64-bit integers as numbers, enums as their names, and
 * absent fields and empty lists left out.
 */
export const toJson = (message: FeedMessage): { readonly [key: string]: unknown } =>
  jsonMessage(FeedMessageDescriptor, message)

/** What the feed holds, counted. */
export const summarize = (message: FeedMessage) => {
  const { incrementality } = jsonMessage(FeedHeaderDescriptor, message.header)
  const count = (has: (entity: FeedEntity) => unknown) =>
    message.entity.filter((entity) => has(entity) !== undefined).length
  return {
    gtfsRealtimeVersion: message.header.gtfs_realtime_version,
    // GTFS-realtime's default when the header leaves it out, as NYCT's do.
    incrementality: typeof incrementality === "string" ? incrementality : "FULL_DATASET",
    timestamp: message.header.timestamp === undefined ? null : Number(message.header.timestamp),
    entities: message.entity.length,
    tripUpdates: count((entity) => entity.trip_update),
    vehicles: count((entity) => entity.vehicle),
    alerts: count((entity) => entity.alert)
  }
}

const readExtension = <A>(extendee: string) => {
  const descriptor = extension(extendee)
  return (message: object): Result.Result<Option.Option<A>, GtfsRealtimeDecodeError> =>
    ProtobufMessage.getExtension(message, descriptor).pipe(
      Result.map((value) => Option.fromUndefinedOr(value as A | undefined)),
      Result.mapError((cause) => new GtfsRealtimeDecodeError({ cause }))
    )
}

/**
 * NYCT's subway extension of a feed header, read from the bytes `decode` kept. None when the
 * feed has none, as LIRR's and Metro-North's do; a malformed extension fails. The alert feeds
 * carry MTA's Mercury extension at the same field number, and its version reads here as
 * `nyct_subway_version`, so read this from the subway trip-update feeds only.
 */
export const nyctFeedHeader: (
  header: FeedHeader
) => Result.Result<Option.Option<NyctFeedHeader>, GtfsRealtimeDecodeError> = readExtension(
  "transit_realtime.FeedHeader"
)

/** NYCT's subway extension of a trip: train id, whether a train is assigned, and direction. */
export const nyctTripDescriptor: (
  trip: TripDescriptor
) => Result.Result<Option.Option<NyctTripDescriptor>, GtfsRealtimeDecodeError> = readExtension(
  "transit_realtime.TripDescriptor"
)

/** NYCT's subway extension of a stop time update: its scheduled and actual track. */
export const nyctStopTimeUpdate: (
  update: StopTimeUpdate
) => Result.Result<Option.Option<NyctStopTimeUpdate>, GtfsRealtimeDecodeError> = readExtension(
  "transit_realtime.TripUpdate.StopTimeUpdate"
)

/**
 * The feed's bytes. A refusal's description is the API gateway's sentence,
 * such as "Forbidden". A path with no feed behind it fails with
 * `FeedNotFound`, though the gateway answers it with HTTP 200.
 */
export const fetchBytes = Effect.fn("GtfsRealtime.fetchBytes")(function* (url: string) {
  const client = yield* gatewayClient
  const response = yield* client.get(url)
  return new Uint8Array(yield* response.arrayBuffer)
})

export const fetchMessage = Effect.fn("GtfsRealtime.fetchMessage")(function* (url: string) {
  return yield* decode(yield* fetchBytes(url))
})

/** Written beside captured bytes so that they can be traced to the fetch. */
export const CaptureManifest = Schema.Struct({
  feed: Schema.String,
  url: Schema.String,
  byteLength: Schema.Int,
  sha256: Schema.String.check(
    Schema.isPattern(/^[a-f0-9]{64}$/, { message: "Expected a lowercase SHA-256 hex digest" })
  ),
  capturedAt: Schema.DateTimeUtcFromString
})
export type CaptureManifest = typeof CaptureManifest.Type

/**
 * Raw bytes for replay, and a manifest that ties them to the fetch. Fails
 * unless the bytes decode. The manifest's `url` hides secrets: userinfo, the
 * MTA's `key` parameter and the fiber's `UrlParams.CurrentRedactedNames`.
 */
export const capture = Effect.fn("GtfsRealtime.capture")(function* (feed: string, url: string) {
  // The feed's name, not its URL, which may carry a key.
  yield* Effect.annotateCurrentSpan("mta.feed", feed)
  const bytes = yield* fetchBytes(url)
  yield* decode(bytes)
  const digest = yield* Digest.Digest
  const sha256 = yield* digest.digestHex(Digest.sha256, bytes)
  const redactedNames = yield* UrlParams.CurrentRedactedNames
  const manifest: CaptureManifest = {
    feed,
    url: UrlParams.redactUrl(url, [...redactedNames, "key"]),
    byteLength: bytes.byteLength,
    sha256,
    capturedAt: yield* DateTime.now
  }
  return { bytes, manifest }
})
