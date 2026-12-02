import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import * as GtfsRealtime from "../src/GtfsRealtime"
import * as Samples from "../src/testing/Samples"
import * as TestMta from "../src/testing/TestMta"

const lirrAlerts = GtfsRealtime.feeds["alerts-lirr"].url
const lirrFeed = TestMta.layer({ gtfsRealtime: { "alerts-lirr": Samples.lirrAlertsFeed } })
// What the MTA answers, with HTTP 200, for a feed path it does not serve.
const notAFeed = new TextEncoder().encode(Samples.mtaFeedNoSuchKey)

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

  it.effect("a feed path the MTA does not serve answers 200, and fails to decode", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsRealtime.fetchMessage(`${lirrAlerts}-missing`))
      expect(error._tag).toBe("GtfsRealtimeDecodeError")
    }).pipe(Effect.provide(TestMta.layer()))
  )

  it.effect("a refused fetch fails with its status", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsRealtime.fetchBytes(lirrAlerts))
      expect(error.reason._tag).toBe("StatusCodeError")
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
      expect(error.reason).toMatchObject({
        _tag: "StatusCodeError",
        description: Samples.mtaGatewayForbidden.message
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
