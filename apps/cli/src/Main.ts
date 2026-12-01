/**
 * The one composition root: `bin.ts` runs it as is, and the unpublished
 * `scripts/dev.ts` runs it with Effect DevTools.
 */
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import * as Stdio from "effect/Stdio"
import * as Cli from "./Cli"
import * as Telemetry from "./Telemetry"

/** Runs `ntk` on Bun with the process's arguments, observed through `observability`. */
export const main = (observability: Layer.Layer<never> = Telemetry.layer) =>
  Stdio.Stdio.pipe(
    Effect.flatMap((stdio) => stdio.args),
    Effect.flatMap(Cli.run),
    Effect.provide(
      Layer.mergeAll(BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer, observability)
    ),
    BunRuntime.runMain
  )
