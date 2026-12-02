import { describe, expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as BusTime from "../../src/BusTime"
import * as GtfsRealtime from "../../src/GtfsRealtime"
import * as GtfsStatic from "../../src/GtfsStatic"
import * as Samples from "../../src/testing/Samples"
import * as TestMta from "../../src/testing/TestMta"

const bytesOf = (url: string) =>
  Effect.flatMap(HttpClient.get(url), (response) => response.arrayBuffer)

describe("handler", () => {
  // Whatever the fake leaves gets "next".
  const next = TestHttpClient.layer(
    TestMta.handler({
      gtfsRealtime: { "staten-island-railway": Samples.statenIslandRailwayFeed }
    }),
    () => new Response("next")
  )

  it.effect(
    "serves a feed it is given at the feed's URL, and leaves one it lacks to the next handler",
    () =>
      Effect.gen(function* () {
        const sir = yield* bytesOf(GtfsRealtime.feeds["staten-island-railway"].url)
        expect(new Uint8Array(sir)).toEqual(Samples.statenIslandRailwayFeed)
        const lirr = yield* HttpClient.get(GtfsRealtime.feeds.lirr.url)
        expect(yield* lirr.text).toBe("next")
      }).pipe(Effect.provide(next))
  )

  it.effect("answers a zip's HEAD with its headers, and a GET with its bytes", () =>
    Effect.gen(function* () {
      const url = GtfsStatic.feeds["staten-island-bus"].url
      const head = yield* HttpClient.head(url)
      expect(head.headers).toMatchObject(Samples.gtfsStaticHeadHeaders)
      expect(new Uint8Array(yield* bytesOf(url))).toEqual(Samples.gtfsStaticZipStart)
      // The bytes are cut down, so a GET leaves out the HEAD's content-length.
      const get = yield* HttpClient.get(url)
      expect(get.headers["content-length"]).toBeUndefined()
      expect(get.headers.etag).toBe(Samples.gtfsStaticHeadHeaders.etag)
    }).pipe(
      Effect.provide(
        TestMta.layer({
          gtfsStatic: {
            "staten-island-bus": {
              headers: Samples.gtfsStaticHeadHeaders,
              bytes: Samples.gtfsStaticZipStart
            }
          }
        })
      )
    )
  )

  it.effect("leaves Bus Time with a key to the next handler", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.get(BusTime.feeds["vehicle-monitoring"].url, {
        urlParams: { key: "bus-key" }
      })
      expect(yield* response.text).toBe("next")
    }).pipe(Effect.provide(next))
  )
})

describe("conformance", () => {
  const rules = TestMta.conformance()

  for (const [name, rule] of Object.entries(rules)) {
    it.effect(name, () =>
      rule.pipe(
        Effect.provide(
          TestMta.layer({
            gtfsStatic: { lirr: { headers: Samples.lirrHeadHeaders, bytes: Samples.lirrZip } }
          })
        )
      )
    )
  }

  it.effect(
    "every rule fails, saying what it expected and got, when the MTA answers otherwise",
    () =>
      Effect.gen(function* () {
        const failures = yield* Effect.forEach(Object.values(rules), (rule) => Effect.flip(rule), {
          concurrency: 1
        })
        expect(failures.map((failure) => failure._tag)).toEqual(
          Object.keys(rules).map(() => "ConformanceFailure")
        )
        expect(failures[0]?.message).toBe(
          "a GTFS-realtime path with no feed answers 200 with S3's NoSuchKey XML: expected 200 application/xml NoSuchKey, got 418 no content type no S3 error code"
        )
      }).pipe(Effect.provide(TestHttpClient.layer(() => new Response(null, { status: 418 }))))
  )
})
