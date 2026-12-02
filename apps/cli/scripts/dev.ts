// `ntk` with Effect DevTools, for development: `bun run dev:devtools -- <args>`. Spans go to
// the Effect extension's panel in VS Code, on ws://localhost:34437, which waits up to a second
// when nothing listens. apps/cli publishes only src/, so this entry never ships.
import * as DevTools from "effect/devtools/DevTools"
import * as Layer from "effect/Layer"
import * as Main from "../src/Main"
import * as Telemetry from "../src/Telemetry"

// Built over Telemetry, so DevTools wraps OTLP's tracer when the OTEL_* variables turn it on.
Main.main(DevTools.layer().pipe(Layer.provideMerge(Telemetry.layer)))
