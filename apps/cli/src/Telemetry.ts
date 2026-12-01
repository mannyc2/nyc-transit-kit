/**
 * OpenTelemetry export, off unless the standard `OTEL_*` variables turn it on.
 */
import * as Cause from "effect/Cause"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import * as Otlp from "effect/observability/Otlp"
import * as OtlpSerialization from "effect/observability/OtlpSerialization"
import * as References from "effect/References"
import * as BuildInfo from "./BuildInfo"

// Effect reads every other OTEL_* variable itself. OpenTelemetry's default is http/protobuf,
// and Effect has no gRPC exporter.
const serialization = Layer.unwrap(
  Effect.map(
    Config.String("OTEL_EXPORTER_OTLP_PROTOCOL").pipe(Config.withDefault("http/protobuf")),
    (protocol) =>
      protocol === "http/json" ? OtlpSerialization.layerJson : OtlpSerialization.layerProtobuf
  )
)

/**
 * Traces, metrics and logs over OTLP. A signal is exported only when its
 * `OTEL_<SIGNAL>_EXPORTER` lists `otlp` and an endpoint is set; otherwise the
 * layer changes nothing. Exports go through their own fetch client, so they
 * skip the CLI's retries, timeouts and `--dry-run`. A malformed variable turns
 * export off with a warning on stderr, and the command runs as usual.
 */
export const layer = Otlp.layerFromConfig({
  resource: {
    serviceName: "ntk",
    serviceVersion: BuildInfo.version,
    attributes: { "ntk.build.target": BuildInfo.buildTarget }
  }
}).pipe(
  Layer.provide(Layer.merge(serialization, FetchHttpClient.layer)),
  // The message names the variable, not its value, which may hold a collector's key.
  Layer.catchCause((cause) =>
    Layer.effectDiscard(
      Effect.logWarning(`OpenTelemetry export is off: ${String(Cause.squash(cause))}`).pipe(
        Effect.provideService(References.LogToStderr, true)
      )
    )
  )
)
