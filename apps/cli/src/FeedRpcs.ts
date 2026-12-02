/**
 * The contract between `ntk` and its GTFS-realtime decode workers: the feed's
 * bytes go over, moved rather than copied, and a small summary comes back.
 * Sending the whole decoded message back would cost about what decoding does.
 */
import { GtfsRealtimeDecodeError } from "@nyc-transit-kit/mta/GtfsRealtime"
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Schema from "effect/Schema"
import * as Transferable from "effect/workers/Transferable"

/** What `GtfsRealtime.summarize` reports of a feed. */
export const Summary = Schema.Struct({
  gtfsRealtimeVersion: Schema.String,
  incrementality: Schema.String,
  timestamp: Schema.NullOr(Schema.Finite),
  entities: Schema.Int,
  tripUpdates: Schema.Int,
  vehicles: Schema.Int,
  alerts: Schema.Int
})

export const FeedRpcs = RpcGroup.make(
  Rpc.make("Summarize", {
    // Transferable moves the buffer to the worker; a Schema.Uint8Array field would copy it as base64.
    payload: { bytes: Transferable.Uint8Array },
    success: Summary,
    error: GtfsRealtimeDecodeError
  })
)
