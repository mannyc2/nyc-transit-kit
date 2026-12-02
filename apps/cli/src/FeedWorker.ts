/**
 * A GTFS-realtime decode worker: `FeedRpcs` served over the worker's port. It
 * is a second `Bun.build` entrypoint beside `bin.ts`, since a worker in a
 * nested directory breaks `bun build --compile` (bun#29124).
 */
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunWorkerRunner from "@effect/platform-bun/BunWorkerRunner"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as RpcServer from "effect/rpc/RpcServer"
import { FeedRpcs } from "./FeedRpcs"

const handlers = FeedRpcs.toLayer({
  Summarize: ({ bytes }) => Effect.map(GtfsRealtime.decode(bytes), GtfsRealtime.summarize)
})

RpcServer.layer(FeedRpcs).pipe(
  Layer.provide([handlers, RpcServer.layerProtocolWorkerRunner]),
  Layer.provide(BunWorkerRunner.layer),
  Layer.launch,
  BunRuntime.runMain
)
