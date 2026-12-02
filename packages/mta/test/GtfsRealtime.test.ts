import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import * as GtfsRealtime from "../src/GtfsRealtime"
import * as Samples from "../src/testing/Samples"
import * as TestMta from "../src/testing/TestMta"

const lirrAlerts = GtfsRealtime.feeds["alerts-lirr"].url
const lirrFeed = TestMta.layer({ gtfsRealtime: { "alerts-lirr": Samples.lirrAlertsFeed } })
// What the MTA answers, with HTTP 200, for a feed path it does not serve.
const notAFeed = new TextEncoder().encode(Samples.mtaFeedNoSuchKey)

// Each object as its entries, so that toEqual holds JSON to its key order too.
const keyOrder = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(keyOrder)
    : typeof value === "object" && value !== null
      ? Object.entries(value).map(([key, item]) => [key, keyOrder(item)])
      : value

// What `toJson` gave on the two samples with gtfs-realtime-bindings 2.0.0, before effect/protobuf
// replaced it. `ntk mta gtfs-rt decode` prints this, so the switch must not change a key or its order.
const sirJson = {
  header: { gtfsRealtimeVersion: "1.0", timestamp: 1793103872 },
  entity: [
    {
      id: "000001SI",
      tripUpdate: {
        trip: {
          tripId: "046500_SI.N28R",
          startTime: "07:46:44",
          startDate: "20261027",
          routeId: "SS"
        },
        stopTimeUpdate: [
          {
            arrival: { time: 1793106026 },
            departure: { time: 1793106026 },
            stopId: "S31N",
            departureOccupancyStatus: "NO_DATA_AVAILABLE"
          }
        ]
      }
    },
    {
      id: "000002SI",
      vehicle: {
        trip: {
          tripId: "046500_SI.N28R",
          startTime: "07:46:44",
          startDate: "20261027",
          routeId: "SS"
        },
        currentStopSequence: 11,
        currentStatus: "STOPPED_AT",
        timestamp: 1793103014,
        stopId: "S22N"
      }
    },
    {
      id: "000003SI",
      tripUpdate: {
        trip: {
          tripId: "048000_SI.N28R",
          startTime: "08:00:43",
          startDate: "20261027",
          routeId: "SS"
        },
        stopTimeUpdate: [
          {
            arrival: { time: 1793103926 },
            departure: { time: 1793103926 },
            stopId: "S22N",
            departureOccupancyStatus: "NO_DATA_AVAILABLE"
          },
          {
            arrival: { time: 1793106026 },
            departure: { time: 1793106026 },
            stopId: "S31N",
            departureOccupancyStatus: "NO_DATA_AVAILABLE"
          }
        ]
      }
    }
  ]
}
const lirrAlertsJson = {
  header: { gtfsRealtimeVersion: "2.0", incrementality: "FULL_DATASET", timestamp: 1793101602 },
  entity: [
    {
      id: "lmm:alert:273649:24",
      alert: {
        activePeriod: [{ start: 1793098716, end: 1793101680 }],
        informedEntity: [
          { agencyId: "LI", routeId: "6" },
          {
            agencyId: "LI",
            trip: { tripId: "GO202_26_812", startDate: "2026-10-27", routeId: "6" }
          }
        ],
        headerText: {
          translation: [
            {
              text: "The 6:39am train from Penn Station to Long Beach is operating 10-15 minutes late due to signal trouble west of Woodside.",
              language: "en"
            },
            {
              text: "<p>The <strong>6:39am train from Penn Station to Long Beach</strong> is operating 10-15 minutes late due to signal trouble west of Woodside.</p>",
              language: "en-html"
            }
          ]
        }
      }
    }
  ]
}

describe("decoding", () => {
  it.effect("a summary counts what the feed holds", () =>
    Effect.gen(function* () {
      const trains = yield* GtfsRealtime.decode(Samples.statenIslandRailwayFeed)
      // NYCT omits incrementality; GTFS-realtime defaults it to FULL_DATASET.
      expect(GtfsRealtime.summarize(trains)).toEqual({
        gtfsRealtimeVersion: "1.0",
        incrementality: "FULL_DATASET",
        timestamp: 1793103872,
        entities: 3,
        tripUpdates: 2,
        vehicles: 1,
        alerts: 0
      })
      const alerts = yield* GtfsRealtime.decode(Samples.lirrAlertsFeed)
      expect(GtfsRealtime.summarize(alerts)).toMatchObject({
        entities: 1,
        tripUpdates: 0,
        alerts: 1
      })
    })
  )

  it.effect("the JSON form keeps every entity, with plain numbers and enum names", () =>
    Effect.gen(function* () {
      const json = GtfsRealtime.toJson(yield* GtfsRealtime.decode(Samples.lirrAlertsFeed))
      expect(json.header).toEqual({
        gtfsRealtimeVersion: "2.0",
        incrementality: "FULL_DATASET",
        timestamp: 1793101602
      })
      expect(json.entity).toHaveLength(1)
    })
  )

  it.effect("the JSON form is what gtfs-realtime-bindings gave, key for key and in order", () =>
    Effect.gen(function* () {
      for (const [bytes, expected] of [
        [Samples.statenIslandRailwayFeed, sirJson],
        [Samples.lirrAlertsFeed, lirrAlertsJson]
      ] as const) {
        const json = GtfsRealtime.toJson(yield* GtfsRealtime.decode(bytes))
        expect(json).toEqual(expected)
        expect(keyOrder(json)).toEqual(keyOrder(expected))
      }
    })
  )

  it.effect("the message keeps the proto's names, with 64-bit integers as bigints", () =>
    Effect.gen(function* () {
      const trains = yield* GtfsRealtime.decode(Samples.statenIslandRailwayFeed)
      expect(trains.header.gtfs_realtime_version).toBe("1.0")
      expect(trains.header.timestamp).toBe(1793103872n)
      // Left out, so absent: the default lives in summarize, not in the message.
      expect(trains.header.incrementality).toBeUndefined()
      const [first] = trains.entity
      expect(first?.trip_update?.stop_time_update[0]?.departure_occupancy_status).toBe(7)
    })
  )

  it.effect("NYCT's subway extension can be read from the decoded message", () =>
    Effect.gen(function* () {
      const trains = yield* GtfsRealtime.decode(Samples.statenIslandRailwayFeed)
      const header = Result.getOrThrow(GtfsRealtime.nyctFeedHeader(trains.header))
      expect(Option.getOrThrow(header)).toEqual({
        nyct_subway_version: "1.0",
        trip_replacement_period: [{ route_id: "SI", replacement_period: { end: 1793107472n } }]
      })
      const update = trains.entity[0]?.trip_update
      if (update === undefined) return yield* Effect.die("the sample starts with a trip update")
      expect(Result.getOrThrow(GtfsRealtime.nyctTripDescriptor(update.trip))).toEqual(
        Option.some({ train_id: "1SS 0745 TNV/STG", is_assigned: true })
      )
      expect(
        update.stop_time_update.map((stop) =>
          Result.getOrThrow(GtfsRealtime.nyctStopTimeUpdate(stop))
        )
      ).toEqual([Option.some({ scheduled_track: "9", actual_track: "9" })])
    })
  )

  it.effect("a trip without the extension reads as none", () =>
    Effect.gen(function* () {
      const alerts = yield* GtfsRealtime.decode(Samples.lirrAlertsFeed)
      const trip = alerts.entity[0]?.alert?.informed_entity[1]?.trip
      if (trip === undefined) return yield* Effect.die("the sample's alert names a trip")
      expect(Result.getOrThrow(GtfsRealtime.nyctTripDescriptor(trip))).toEqual(Option.none())
    })
  )

  it.effect("bytes that are not a FeedMessage fail to decode", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsRealtime.decode(notAFeed))
      expect(error._tag).toBe("GtfsRealtimeDecodeError")
    })
  )
})

describe("fetching", () => {
  it.effect("fetches and decodes a feed", () =>
    Effect.gen(function* () {
      const message = yield* GtfsRealtime.fetchMessage(lirrAlerts)
      expect(message.entity).toHaveLength(1)
      const [request] = yield* TestHttpClient.requests
      expect(request?.method).toBe("GET")
      expect(request?.url.href).toBe(lirrAlerts)
    }).pipe(Effect.provide(lirrFeed))
  )

  it.effect(
    "a feed path the MTA does not serve answers 200 with S3's XML, and is FeedNotFound",
    () =>
      Effect.gen(function* () {
        const missing = `${lirrAlerts}-missing`
        const error = yield* Effect.flip(GtfsRealtime.fetchMessage(missing))
        expect(error).toMatchObject({
          _tag: "FeedNotFound",
          url: missing,
          code: "NoSuchKey",
          description: "The specified key does not exist."
        })
        expect(error.message).toBe(
          `The MTA has no feed at ${missing}: S3 answered NoSuchKey, "The specified key does not exist."`
        )
      }).pipe(Effect.provide(TestMta.layer()))
  )

  it.effect("XML that is not S3's error goes on as it came", () =>
    Effect.gen(function* () {
      const bytes = yield* GtfsRealtime.fetchBytes(lirrAlerts)
      expect(new TextDecoder().decode(bytes)).toBe("<feed>not S3</feed>")
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(
          () =>
            new Response("<feed>not S3</feed>", { headers: { "content-type": "application/xml" } })
        )
      )
    )
  )

  it.effect("a refused fetch fails with its status", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsRealtime.fetchBytes(lirrAlerts))
      expect(error._tag === "HttpClientError" && error.reason._tag).toBe("StatusCodeError")
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(() => Response.json(Samples.mtaGatewayForbidden, { status: 403 }))
      )
    )
  )

  it.effect("a refusal carries the API gateway's own sentence", () =>
    Effect.gen(function* () {
      // The gateway refuses a route it does not serve.
      const error = yield* Effect.flip(
        GtfsRealtime.fetchBytes("https://api-endpoint.mta.info/Dataservice/gtfs-lirr")
      )
      expect(error).toMatchObject({
        reason: { _tag: "StatusCodeError", description: Samples.mtaGatewayForbidden.message }
      })
      expect(error.message).toContain("Forbidden (403 GET")
    }).pipe(Effect.provide(TestMta.layer()))
  )
})

describe("capture", () => {
  const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex")

  it.effect("the manifest ties the bytes to the fetch and the clock", () =>
    Effect.gen(function* () {
      const capturedAt = DateTime.makeUnsafe("2026-10-27T13:44:32Z")
      yield* TestClock.setTime(DateTime.toEpochMillis(capturedAt))
      const { bytes, manifest } = yield* GtfsRealtime.capture("alerts-lirr", lirrAlerts)
      expect(bytes).toEqual(Samples.lirrAlertsFeed)
      expect(manifest).toEqual({
        feed: "alerts-lirr",
        url: lirrAlerts,
        byteLength: Samples.lirrAlertsFeed.byteLength,
        sha256: sha256(Samples.lirrAlertsFeed),
        capturedAt
      })
    }).pipe(Effect.provide(Layer.mergeAll(lirrFeed, BunCrypto.layerDigest)))
  )

  it.effect("the manifest hides secrets in the URL", () =>
    Effect.gen(function* () {
      const { manifest } = yield* GtfsRealtime.capture(
        "alerts-lirr",
        `https://user:pass@${lirrAlerts.slice("https://".length)}?key=mta-key&X-Amz-Signature=abc`
      )
      expect(manifest.url).toBe(
        `https://REDACTED:REDACTED@${lirrAlerts.slice("https://".length)}?key=REDACTED&X-Amz-Signature=REDACTED`
      )
    }).pipe(Effect.provide(Layer.mergeAll(lirrFeed, BunCrypto.layerDigest)))
  )

  it.effect.prop(
    "the manifest round-trips through its encoded form",
    [GtfsRealtime.CaptureManifest],
    ([manifest]) =>
      Schema.encodeEffect(GtfsRealtime.CaptureManifest)(manifest).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(GtfsRealtime.CaptureManifest)),
        Effect.map((back) => Schema.toEquivalence(GtfsRealtime.CaptureManifest)(manifest, back))
      )
  )

  it.effect("bytes that are not GTFS-realtime are not captured", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsRealtime.capture("alerts-lirr", lirrAlerts))
      expect(error._tag).toBe("GtfsRealtimeDecodeError")
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHttpClient.layer(() => new Response(notAFeed)),
          BunCrypto.layerDigest
        )
      )
    )
  )
})
