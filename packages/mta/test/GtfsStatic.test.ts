import { assert, describe, expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Stream from "effect/Stream"
import * as Tracer from "effect/Tracer"
import * as GtfsStatic from "../src/GtfsStatic"
import * as Samples from "../src/testing/Samples"
import * as TestMta from "../src/testing/TestMta"

const statenIsland = GtfsStatic.feeds["staten-island-bus"].url
const lirr = GtfsStatic.feeds.lirr.url
const missing = "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_missing.zip"
const etag = Samples.lirrHeadHeaders.etag
const size = Samples.lirrZip.length

// S3 answers a key it does not have with 403, since the bucket cannot be listed.
const bucket = TestMta.layer({
  gtfsStatic: {
    "staten-island-bus": {
      headers: Samples.gtfsStaticHeadHeaders,
      bytes: Samples.gtfsStaticZipStart
    },
    lirr: { headers: Samples.lirrHeadHeaders, bytes: Samples.lirrZip }
  }
})

const collect = (body: GtfsStatic.Body) =>
  Effect.map(Stream.runCollect(body), (chunks) => Buffer.concat(chunks))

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

  // S3 answers HEAD on a missing zip with a bare 403: there is no XML to read.
  it.effect("a missing zip fails with its status", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsStatic.probe(missing))
      expect(error).toMatchObject({ _tag: "HttpClientError", reason: { _tag: "StatusCodeError" } })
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

  it.effect("a missing zip is FeedNotFound, with S3's AccessDenied", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(GtfsStatic.stream(missing)))
      expect(error).toMatchObject({
        _tag: "FeedNotFound",
        url: missing,
        code: "AccessDenied",
        description: "Access Denied"
      })
      expect(error.message).toBe(
        `The MTA has no feed at ${missing}: S3 answered AccessDenied, "Access Denied"`
      )
    }).pipe(Effect.provide(bucket))
  )

  it.effect("another S3 refusal carries S3's code and sentence", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(GtfsStatic.stream(statenIsland)))
      expect(error).toMatchObject({
        _tag: "HttpClientError",
        reason: {
          _tag: "StatusCodeError",
          description:
            "PreconditionFailed: At least one of the pre-conditions you specified did not hold"
        }
      })
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(
          () =>
            new Response(Samples.gtfsStaticPreconditionFailed, {
              status: 412,
              headers: { "content-type": "application/xml" }
            })
        )
      )
    )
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

describe("download", () => {
  it.effect("with nothing held, downloads the whole zip with its ETag", () =>
    Effect.gen(function* () {
      const download = yield* GtfsStatic.download(lirr)
      assert(download._tag === "Whole")
      expect(download.etag).toBe(etag)
      expect(yield* collect(download.body)).toEqual(Buffer.from(Samples.lirrZip))
      const [request] = yield* TestHttpClient.requests
      expect(request?.headers).not.toHaveProperty("range")
      expect(request?.headers).not.toHaveProperty("if-none-match")
    }).pipe(Effect.provide(bucket))
  )

  it.effect("with the current zip held, S3 answers 304 and nothing is downloaded", () =>
    Effect.gen(function* () {
      const download = yield* GtfsStatic.download(lirr, { _tag: "Complete", etag })
      expect(download).toEqual({ _tag: "Unchanged", etag })
      const [request] = yield* TestHttpClient.requests
      expect(request?.headers["if-none-match"]).toBe(etag)
    }).pipe(Effect.provide(bucket))
  )

  it.effect("with an older zip held, downloads the new one", () =>
    Effect.gen(function* () {
      const download = yield* GtfsStatic.download(lirr, { _tag: "Complete", etag: '"older"' })
      assert(download._tag === "Whole")
      expect(download.etag).toBe(etag)
    }).pipe(Effect.provide(bucket))
  )

  it.effect("with the start held, asks for the rest of that zip only", () =>
    Effect.gen(function* () {
      const download = yield* GtfsStatic.download(lirr, { _tag: "Partial", etag, offset: 1000 })
      assert(download._tag === "Rest")
      expect(download.offset).toBe(1000)
      expect(download.etag).toBe(etag)
      expect(yield* collect(download.body)).toEqual(Buffer.from(Samples.lirrZip.slice(1000)))
      const [request] = yield* TestHttpClient.requests
      expect(request?.headers.range).toBe("bytes=1000-")
      expect(request?.headers["if-match"]).toBe(etag)
    }).pipe(Effect.provide(bucket))
  )

  it.effect("when the zip changed since the start was held, S3 answers 412: Changed", () =>
    Effect.gen(function* () {
      const held = { _tag: "Partial", etag: '"older"', offset: 1000 } as const
      expect(yield* GtfsStatic.download(lirr, held)).toEqual({ _tag: "Changed", etag: '"older"' })
    }).pipe(Effect.provide(bucket))
  )

  it.effect("when the start held is the whole zip, S3 answers 416: nothing is left", () =>
    Effect.gen(function* () {
      const download = yield* GtfsStatic.download(lirr, { _tag: "Partial", etag, offset: size })
      assert(download._tag === "Rest")
      expect(download.offset).toBe(size)
      expect(yield* collect(download.body)).toEqual(Buffer.alloc(0))
    }).pipe(Effect.provide(bucket))
  )

  it.effect("a server that sends the whole zip in place of the rest gives Whole", () =>
    Effect.gen(function* () {
      const download = yield* GtfsStatic.download(lirr, { _tag: "Partial", etag, offset: 1000 })
      assert(download._tag === "Whole")
      expect(yield* collect(download.body)).toEqual(Buffer.from(Samples.lirrZip))
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(() => new Response(Samples.lirrZip.slice(), { headers: { etag } }))
      )
    )
  )

  it.effect("a range that does not start at the offset held fails", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        GtfsStatic.download(lirr, { _tag: "Partial", etag, offset: 1000 })
      )
      expect(error).toMatchObject({
        _tag: "HttpClientError",
        reason: {
          _tag: "DecodeError",
          description: "asked for the bytes from 1000, got content-range bytes 0-9/10"
        }
      })
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(
          () =>
            new Response(Samples.lirrZip.slice(0, 10), {
              status: 206,
              headers: { "content-range": "bytes 0-9/10" }
            })
        )
      )
    )
  )

  it.effect("a missing zip is FeedNotFound", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(GtfsStatic.download(missing))
      expect(error).toMatchObject({ _tag: "FeedNotFound", code: "AccessDenied" })
    }).pipe(Effect.provide(bucket))
  )

  it.effect("the span says how the download went", () => {
    const spans: Array<Tracer.NativeSpan> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      }
    })
    return Effect.gen(function* () {
      yield* GtfsStatic.download(lirr, { _tag: "Complete", etag })
      const span = spans.find((candidate) => candidate.name === "GtfsStatic.download")
      expect(span?.attributes.get("mta.gtfs_static.download")).toBe("Unchanged")
    }).pipe(Effect.provide(bucket), Effect.withTracer(tracer))
  })
})

// The offset of an entry's local header in the zip, found by its name after the 30-byte header.
const entryOffset = (zip: Uint8Array, name: string) => {
  const signature = Buffer.from([0x50, 0x4b, 0x03, 0x04])
  const bytes = Buffer.from(zip)
  for (let at = bytes.indexOf(signature); at !== -1; at = bytes.indexOf(signature, at + 1)) {
    const nameLength = bytes.readUInt16LE(at + 26)
    if (bytes.toString("utf8", at + 30, at + 30 + nameLength) === name) {
      return at
    }
  }
  throw new Error(`no ${name} in the zip`)
}

describe("table", () => {
  it.effect("reads one table's records, keyed by its header", () =>
    Effect.gen(function* () {
      const routes = yield* Stream.runCollect(GtfsStatic.table(lirr, "routes"))
      expect(routes[0]).toEqual({
        route_id: "1",
        route_long_name: "Babylon Branch",
        route_type: "2",
        route_color: "00985F",
        route_text_color: "FFFFFF"
      })
      expect(routes.map((route) => route.route_long_name)).toContain("Port Washington Branch")
      const named = yield* Stream.runCollect(GtfsStatic.table(lirr, "routes.txt"))
      expect(named).toEqual(routes)
    }).pipe(Effect.provide(bucket))
  )

  it.effect("stops reading the zip once the table is read", () =>
    Effect.gen(function* () {
      // Everything from routes.txt on is cut, so reading on would fail.
      const cut = Samples.lirrZip.slice(0, entryOffset(Samples.lirrZip, "routes.txt") + 10)
      const zip = { headers: Samples.lirrHeadHeaders, bytes: cut }
      const layer = TestMta.layer({ gtfsStatic: { lirr: zip } })
      const feedInfo = yield* Stream.runCollect(GtfsStatic.table(lirr, "feed_info")).pipe(
        Effect.provide(layer)
      )
      expect(feedInfo).toEqual([
        {
          feed_publisher_name: "Long Island Rail Road",
          feed_publisher_url: "http://web.mta.info/lirr",
          feed_timezone: "America/New York",
          feed_lang: "en",
          feed_version: "GO203_26"
        }
      ])
      const error = yield* Effect.flip(
        Stream.runDrain(GtfsStatic.table(lirr, "routes")).pipe(Effect.provide(layer))
      )
      expect(error._tag).toBe("ZipError")
    })
  )

  it.effect("a table the zip does not hold is TableNotFound, listing the ones it does", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(GtfsStatic.table(lirr, "stops")))
      expect(error).toMatchObject({
        _tag: "TableNotFound",
        url: lirr,
        table: "stops.txt",
        tables: ["agency.txt", "calendar_dates.txt", "feed_info.txt", "routes.txt"]
      })
      expect(error.message).toBe(
        `${lirr} has no stops.txt; it holds agency.txt, calendar_dates.txt, feed_info.txt, routes.txt`
      )
    }).pipe(Effect.provide(bucket))
  )

  it.effect("bytes that are not a zip fail with ZipError", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(GtfsStatic.table(statenIsland, "routes")))
      expect(error._tag).toBe("ZipError")
    }).pipe(Effect.provide(TestHttpClient.layer(() => new Response("not a zip"))))
  )

  it.effect("a missing zip is FeedNotFound", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(GtfsStatic.table(missing, "routes")))
      expect(error._tag).toBe("FeedNotFound")
    }).pipe(Effect.provide(bucket))
  )
})
