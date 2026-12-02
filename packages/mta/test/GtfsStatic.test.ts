import { describe, expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Stream from "effect/Stream"
import * as Tracer from "effect/Tracer"
import * as GtfsStatic from "../src/GtfsStatic"
import * as Samples from "../src/testing/Samples"
import * as TestMta from "../src/testing/TestMta"

const statenIsland = GtfsStatic.feeds["staten-island-bus"].url

// S3 answers a key it does not have with 403, since the bucket cannot be listed.
const bucket = TestMta.layer({
  gtfsStatic: {
    "staten-island-bus": {
      headers: Samples.gtfsStaticHeadHeaders,
      bytes: Samples.gtfsStaticZipStart
    }
  }
})

describe("probe", () => {
  it.effect("sends HEAD and reports the zip's size and freshness", () =>
    Effect.gen(function* () {
      expect(yield* GtfsStatic.probe(statenIsland)).toEqual({
        url: statenIsland,
        contentType: "application/zip",
        contentLength: 6406562,
        lastModified: "Fri, 16 Oct 2026 15:14:44 GMT",
        etag: '"0f957f2ae9e9e0001e8d33d2a5c2149c"'
      })
      const [request] = yield* TestHttpClient.requests
      expect(request?.method).toBe("HEAD")
    }).pipe(Effect.provide(bucket))
  )

  it.effect("reports a header the server leaves out as null", () =>
    Effect.gen(function* () {
      expect(yield* GtfsStatic.probe(statenIsland)).toEqual({
        url: statenIsland,
        contentType: null,
        contentLength: null,
        lastModified: null,
        etag: null
      })
    }).pipe(Effect.provide(TestHttpClient.layer(() => new Response(null))))
  )

  it.effect("reports a content-length that is not a byte count as null", () =>
    Effect.gen(function* () {
      for (const contentLength of ["", "abc", "-1", "1.5"]) {
        const zip = {
          headers: { ...Samples.gtfsStaticHeadHeaders, "content-length": contentLength },
          bytes: Samples.gtfsStaticZipStart
        }
        const probed = yield* GtfsStatic.probe(statenIsland).pipe(
          Effect.provide(TestMta.layer({ gtfsStatic: { "staten-island-bus": zip } }))
        )
        expect(probed.contentLength).toBeNull()
      }
    })
  )

  it.effect("a missing zip fails with its status", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        GtfsStatic.probe("https://rrgtfsfeeds.s3.amazonaws.com/gtfs_missing.zip")
      )
      expect(error.reason._tag).toBe("StatusCodeError")
    }).pipe(Effect.provide(bucket))
  )
})

describe("stream", () => {
  it.effect("streams the zip's bytes as they arrive", () =>
    Effect.gen(function* () {
      const chunks = yield* Stream.runCollect(GtfsStatic.stream(statenIsland))
      expect(Buffer.concat(chunks)).toEqual(Buffer.from(Samples.gtfsStaticZipStart))
    }).pipe(Effect.provide(bucket))
  )

  it.effect("a missing zip fails the stream with its status", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Stream.runDrain(GtfsStatic.stream("https://rrgtfsfeeds.s3.amazonaws.com/gtfs_missing.zip"))
      )
      expect(error.reason._tag).toBe("StatusCodeError")
    }).pipe(Effect.provide(bucket))
  )
})

it.effect("stream's span holds the download and ends once the bytes are read", () => {
  const spans: Array<Tracer.NativeSpan> = []
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    }
  })
  return Effect.gen(function* () {
    yield* Stream.runDrain(GtfsStatic.stream(statenIsland))
    const span = spans.find((candidate) => candidate.name === "GtfsStatic.stream")
    expect(span?.status._tag).toBe("Ended")
    const client = spans.find((candidate) => candidate.kind === "client")
    expect(Option.getOrUndefined(client?.parent ?? Option.none())).toBe(span)
  }).pipe(Effect.provide(bucket), Effect.withTracer(tracer))
})
