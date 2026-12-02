/**
 * GTFS static downloads that pick up where a failed one stopped.
 *
 * Each run writes only inside its own `.ntk-*` staging directory, as
 * `writeFiles` does, so two runs never write one file. A run that fails after
 * S3 sent the zip's ETag parks what it has beside the output, as
 * `.<output>.ntk-partial-<ETag in base64url>`, with one rename. The next run
 * claims a parked file with another rename into its own staging directory, so
 * only one run can win it, and asks S3 for the rest with `Range` and
 * `If-Match`. Nothing records the URL: `If-Match` makes S3 send the rest only
 * from the zip whose start is held, and answer 412 otherwise. A killed process
 * loses what its staging directory held.
 */
import * as GtfsStatic from "@nyc-transit-kit/mta/GtfsStatic"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Base64Url from "effect/encoding/Base64Url"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Result from "effect/Result"
import * as Stream from "effect/Stream"

/** How a fetch went: the zip was downloaded, finished from a parked start, or not needed. */
export type Outcome = "downloaded" | "resumed" | "unchanged"

const partialMarker = ".ntk-partial-"

/** The start of a zip that an earlier run parked, and the ETag of that zip. */
interface Parked {
  readonly file: string
  readonly etag: string
}

const parkedPartials = Effect.fnUntraced(function* (directory: string, prefix: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  // A directory that cannot be listed holds nothing to resume; the write reports its own error.
  const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []))
  return names.flatMap((name): Array<Parked> => {
    if (!name.startsWith(prefix)) {
      return []
    }
    const etag = Base64Url.decodeString(name.slice(prefix.length))
    return Result.isSuccess(etag) ? [{ file: path.join(directory, name), etag: etag.success }] : []
  })
})

/**
 * Downloads the zip at `url` to `output`, resuming a parked start, or asks
 * with `If-None-Match: ifNoneMatch` and leaves `output` alone while the zip has
 * that ETag. The file lands whole, keeping the mode of the file it replaces.
 */
export const fetchZip = Effect.fn("Resumable.fetchZip")(function* (options: {
  readonly url: string
  readonly output: string
  readonly ifNoneMatch: string | undefined
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.dirname(options.output)
  const prefix = `.${path.basename(options.output)}${partialMarker}`
  const staging = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".ntk-" })
  const staged = path.join(staging, "zip")

  // The ETag of the zip whose bytes are staged, so a run that fails or is interrupted parks them.
  let etag: string | undefined
  yield* Effect.addFinalizer((exit) =>
    Exit.isFailure(exit) && etag !== undefined
      ? fs
          .rename(staged, path.join(directory, `${prefix}${Base64Url.encode(etag)}`))
          .pipe(Effect.ignore)
      : Effect.void
  )

  const parked = yield* parkedPartials(directory, prefix)
  // Claim the first parked start this run can rename; another run may win one first. The ETag is
  // set before the rename, so a run stopped just after it parks the start again.
  let claimed: Parked | undefined
  for (const candidate of parked) {
    etag = candidate.etag
    const renamed = yield* fs.rename(candidate.file, staged).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false)
    )
    if (renamed) {
      claimed = candidate
      break
    }
    etag = undefined
  }

  const complete: GtfsStatic.Held | undefined =
    options.ifNoneMatch === undefined ? undefined : { _tag: "Complete", etag: options.ifNoneMatch }
  let download = yield* GtfsStatic.download(
    options.url,
    claimed === undefined
      ? complete
      : { _tag: "Partial", etag: claimed.etag, offset: Number((yield* fs.stat(staged)).size) }
  )
  if (download._tag === "Changed") {
    // The parked start is of an older zip. The download that replaces it truncates it.
    etag = undefined
    download = yield* GtfsStatic.download(options.url, complete)
  }
  if (download._tag === "Unchanged") {
    return { outcome: "unchanged" as Outcome, etag: download.etag, bytes: null }
  }
  if (download._tag === "Changed") {
    return yield* Effect.die("S3 answered 412 to a GET without If-Match")
  }

  etag = download.etag ?? undefined
  yield* Stream.run(
    download.body,
    fs.sink(staged, download._tag === "Rest" ? { flag: "a" } : undefined)
  )
  const bytes = Number((yield* fs.stat(staged)).size)
  const mode = yield* fs.stat(options.output).pipe(
    Effect.map((info) => info.mode & 0o7777),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined)
  )
  if (mode !== undefined) {
    yield* fs.chmod(staged, mode)
  }
  yield* fs.rename(staged, options.output)
  // Other parked starts are of this zip or an older one; neither is needed now.
  for (const other of parked) {
    yield* fs.remove(other.file, { force: true })
  }
  return {
    outcome: (download._tag === "Rest" ? "resumed" : "downloaded") as Outcome,
    etag: download.etag,
    bytes
  }
}, Effect.scoped)
