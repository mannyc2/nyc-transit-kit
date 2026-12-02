/**
 * MTA GTFS static schedules: zip files on the MTA's S3 bucket.
 */
import * as Effect from "effect/Effect"
import * as Csv from "effect/encoding/Csv"
import * as Zip from "effect/encoding/Zip"
import * as Headers from "effect/http/Headers"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Stream from "effect/Stream"
import { FeedNotFound, s3Client, s3Refusal } from "./internal/Refusal"

export { FeedNotFound }

export interface Feed {
  readonly title: string
  readonly mode: "subway" | "rail" | "bus"
  readonly url: string
}

const feed = (title: string, mode: Feed["mode"], file: string): Feed => ({
  title,
  mode,
  url: `https://rrgtfsfeeds.s3.amazonaws.com/${file}`
})

export const feeds = {
  "subway-regular": feed("Subway Regular GTFS", "subway", "gtfs_subway.zip"),
  "subway-supplemented": feed("Subway Supplemented GTFS", "subway", "gtfs_supplemented.zip"),
  lirr: feed("Long Island Rail Road GTFS", "rail", "gtfslirr.zip"),
  "metro-north": feed("Metro-North Railroad GTFS", "rail", "gtfsmnr.zip"),
  "bronx-bus": feed("Bronx Bus GTFS", "bus", "gtfs_bx.zip"),
  "brooklyn-bus": feed("Brooklyn Bus GTFS", "bus", "gtfs_b.zip"),
  "manhattan-bus": feed("Manhattan Bus GTFS", "bus", "gtfs_m.zip"),
  "queens-bus": feed("Queens Bus GTFS", "bus", "gtfs_q.zip"),
  "staten-island-bus": feed("Staten Island Bus GTFS", "bus", "gtfs_si.zip"),
  "mta-bus-company": feed("MTA Bus Company GTFS", "bus", "gtfs_busco.zip")
} satisfies Record<string, Feed>
export type FeedName = keyof typeof feeds

// Digits only, so a blank or garbled content-length is null rather than 0 or NaN.
const ContentLength = Schema.String.check(Schema.isPattern(/^\d+$/u)).pipe(
  Schema.decodeTo(Schema.Natural, SchemaTransformation.numberFromString)
)
const decodeContentLength = Schema.decodeUnknownOption(ContentLength)

/**
 * HEAD a zip: its size and freshness without downloading it. Missing or
 * unreadable headers are null. S3 answers HEAD on a missing zip with a bare
 * 403, so that fails with its status, not `FeedNotFound`.
 */
export const probe = Effect.fn("GtfsStatic.probe")(function* (url: string) {
  const client = yield* s3Client
  const { headers } = yield* client.head(url)
  const header = (name: string) => Option.getOrNull(Headers.get(headers, name))
  return {
    url,
    contentType: header("content-type"),
    contentLength: Headers.get(headers, "content-length").pipe(
      Option.flatMap(decodeContentLength),
      Option.getOrNull
    ),
    lastModified: header("last-modified"),
    etag: header("etag")
  }
})

/** The zip's bytes as they arrive. A zip the bucket does not have fails with `FeedNotFound`. */
export const stream = (url: string) =>
  HttpClientResponse.stream(Effect.flatMap(s3Client, (client) => client.get(url))).pipe(
    Stream.withSpan("GtfsStatic.stream")
  )

/**
 * What is already on disk: a whole zip with its ETag, or the first `offset`
 * bytes of the zip that had this ETag.
 */
export type Held =
  | { readonly _tag: "Complete"; readonly etag: string }
  | { readonly _tag: "Partial"; readonly etag: string; readonly offset: number }

/** The zip's bytes from where a download starts, as they arrive. */
export type Body = Stream.Stream<Uint8Array, HttpClientError.HttpClientError>

/**
 * How `download` went:
 *
 * - `Unchanged`: the complete zip held is still current (304).
 * - `Changed`: the zip changed since the partial download, so the bytes held
 *   are stale (412). Download it again with nothing held.
 * - `Whole`: the whole zip follows in `body`, with its ETag when S3 sent one.
 *   S3 may send it in place of the rest, so a partial download held is replaced.
 * - `Rest`: the rest of the zip follows in `body`, from `offset`. It is empty
 *   when the bytes held were already the whole zip (416).
 */
export type Download =
  | { readonly _tag: "Unchanged"; readonly etag: string }
  | { readonly _tag: "Changed"; readonly etag: string }
  | { readonly _tag: "Whole"; readonly etag: string | null; readonly body: Body }
  | { readonly _tag: "Rest"; readonly etag: string; readonly offset: number; readonly body: Body }

const request = (url: string, held: Held | undefined) => {
  switch (held?._tag) {
    case undefined:
      return HttpClientRequest.get(url)
    case "Complete":
      return HttpClientRequest.get(url, { headers: { "if-none-match": held.etag } })
    case "Partial":
      return HttpClientRequest.get(url, {
        headers: { range: `bytes=${held.offset}-`, "if-match": held.etag }
      })
  }
}

// `bytes 1000-1691803/1691804`: the first byte S3 sent.
const firstByte = (response: HttpClientResponse.HttpClientResponse) =>
  Headers.get(response.headers, "content-range").pipe(
    Option.flatMap((range) => Option.fromNullishOr(/^bytes (\d+)-\d+\/(?:\d+|\*)$/u.exec(range))),
    Option.map(([, start]) => Number(start))
  )

const misplacedRange = (response: HttpClientResponse.HttpClientResponse, offset: number) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.DecodeError({
      request: response.request,
      response,
      description: `asked for the bytes from ${offset}, got content-range ${Option.getOrElse(
        Headers.get(response.headers, "content-range"),
        () => "none"
      )}`
    })
  })

/**
 * GET a zip, or what is missing of it. With a complete zip held, S3 is asked
 * with `If-None-Match`, and answers 304 while the zip has not changed. With a
 * partial download held, S3 is asked for the rest with `Range` and
 * `If-Match`, so the rest comes only from the zip whose start is held. The
 * static bucket answered both as HTTP says on 2026-12-02. The span covers the
 * request; the body is read after it ends. A zip the bucket does not have
 * fails with `FeedNotFound`.
 */
export const download = Effect.fn("GtfsStatic.download")(
  function* (
    url: string,
    held?: Held
  ): Effect.fn.Return<
    Download,
    HttpClientError.HttpClientError | FeedNotFound,
    HttpClient.HttpClient
  > {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.execute(request(url, held))
    if (held !== undefined && response.status === 304) {
      return { _tag: "Unchanged", etag: held.etag }
    }
    const etag = Option.getOrNull(Headers.get(response.headers, "etag"))
    if (held?._tag === "Partial") {
      switch (response.status) {
        case 412:
          return { _tag: "Changed", etag: held.etag }
        // S3 checks If-Match before the range, so the range starts at the end of the zip held.
        case 416:
          return { _tag: "Rest", etag: held.etag, offset: held.offset, body: Stream.empty }
        case 206:
          if (Option.getOrUndefined(firstByte(response)) !== held.offset) {
            return yield* misplacedRange(response, held.offset)
          }
          return {
            _tag: "Rest",
            etag: etag ?? held.etag,
            offset: held.offset,
            body: response.stream
          }
      }
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* s3Refusal(response)
    }
    return { _tag: "Whole", etag, body: response.stream }
  },
  Effect.tap((outcome) => Effect.annotateCurrentSpan({ "mta.gtfs_static.download": outcome._tag }))
)

/** The zip has no such table. `tables` lists the files it does hold. */
export class TableNotFound extends Schema.TaggedError<TableNotFound>()("TableNotFound", {
  url: Schema.String,
  table: Schema.String,
  tables: Schema.Array(Schema.String)
}) {
  override get message() {
    return `${this.url} has no ${this.table}; it holds ${this.tables.join(", ")}`
  }
}

/**
 * One table of a GTFS zip, such as `routes` or `stops.txt`, as records keyed
 * by its header. The zip is read as it arrives, and the download stops once
 * the table is read. Cells are text as GTFS writes them, and an empty cell is
 * "". A zip without the table fails with `TableNotFound`; a damaged zip with a
 * `ZipError`, and a damaged table with a `CsvError`.
 */
export const table = (url: string, name: string) =>
  Stream.suspend(() => {
    const file = name.endsWith(".txt") ? name : `${name}.txt`
    const tables: Array<string> = []
    let found = false
    return stream(url).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.flatMap((entry) => {
        if (entry.header.path !== file) {
          if (entry.header.type === "File") {
            tables.push(entry.header.path)
          }
          return Stream.empty
        }
        found = true
        // Each record, then a marker that the table ended.
        return entry.body.pipe(
          Stream.pipeThroughChannel(Csv.decode({ headers: true })),
          Stream.map(Option.some),
          Stream.concat(Stream.succeed(Option.none<Readonly<Record<string, string>>>()))
        )
      }),
      Stream.takeWhile(Option.isSome),
      Stream.map((record) => record.value),
      Stream.concat(
        Stream.suspend(() =>
          found ? Stream.empty : Stream.fail(new TableNotFound({ url, table: file, tables }))
        )
      ),
      Stream.withSpan("GtfsStatic.table", { attributes: { "mta.gtfs_static.table": file } })
    )
  })
