/**
 * GTFS-realtime feeds probed many at a time: each feed is fetched on the main
 * thread, under the CLI's HTTP policy and `--dry-run`, and decoded on a pool
 * of two Bun workers, so decoding one feed never holds up the fetches of the
 * others. A decode took under 3 ms on every MTA feed on 2026-12-02, so the
 * pool pays off only when many feeds arrive together.
 */
import * as BunWorker from "@effect/platform-bun/BunWorker"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as RpcClient from "effect/rpc/RpcClient"
import * as Worker from "effect/workers/Worker"
import { FeedRpcs } from "./FeedRpcs"
import { errorDetail } from "./Output"

/** Two decode workers, terminated when the run ends. */
export const layer = RpcClient.layerProtocolWorker({ size: 2 }).pipe(
  Layer.provide(
    BunWorker.layer(() => new globalThis.Worker(new URL("./FeedWorker.ts", import.meta.url)))
  ),
  // The workers hold no state, so they are terminated rather than asked to close: on Bun 1.4 a
  // worker asked to close did not, and a run waited out Worker.CloseTimeout, 5 s by default.
  Layer.provide(Layer.succeed(Worker.CloseTimeout, Duration.zero)),
  // Workers that cannot start are a bug in ntk.
  Layer.orDie
)

/**
 * Each feed's summary, as `gtfs-rt probe` reports it, or its error detail: one
 * feed failing does not hide the others. Fetches run four at a time.
 */
export const probeAll = Effect.fn("FeedPool.probeAll")(function* (
  feeds: ReadonlyArray<GtfsRealtime.FeedName>
) {
  const client = yield* RpcClient.make(FeedRpcs)
  // A worker that cannot start or answer is a bug in ntk, not the MTA's doing.
  const summarize = (bytes: Uint8Array<ArrayBuffer>) =>
    client.Summarize({ bytes }).pipe(Effect.catchTag("RpcClientError", Effect.die))
  return yield* Effect.forEach(
    feeds,
    (feed) => {
      const { url } = GtfsRealtime.feeds[feed]
      const probe = GtfsRealtime.fetchBytes(url).pipe(
        Effect.flatMap((bytes) => {
          // Read before the bytes move to a worker, which leaves this view empty.
          const size = bytes.byteLength
          return Effect.map(summarize(bytes), (summary) => ({
            feed,
            url,
            bytes: size,
            ...summary
          }))
        })
      )
      return Effect.catch(probe, (error) =>
        Effect.succeed({ feed, url, error: errorDetail(error) })
      )
    },
    { concurrency: 4 }
  )
}, Effect.scoped)
