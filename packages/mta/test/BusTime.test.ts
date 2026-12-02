import { expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as Inspectable from "effect/Inspectable"
import * as Redacted from "effect/Redacted"
import * as Tracer from "effect/Tracer"
import * as BusTime from "../src/BusTime"
import * as Samples from "../src/testing/Samples"

// Bus Time refuses a request without a key, and a request whose key it does not know.
it.effect("sends its key as the query parameter Bus Time requires", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      BusTime.fetchJson("vehicle-monitoring", Redacted.make("bus-key"), {
        LineRef: "MTA NYCT_B63"
      })
    )
    expect(error.reason._tag).toBe("StatusCodeError")
    const [request] = yield* TestHttpClient.requests
    expect(`${request?.url.origin}${request?.url.pathname}`).toBe(
      BusTime.feeds["vehicle-monitoring"].url
    )
    expect(request?.url.searchParams.get("key")).toBe("bus-key")
    expect(request?.url.searchParams.get("LineRef")).toBe("MTA NYCT_B63")
  }).pipe(
    Effect.provide(
      TestHttpClient.layer(() => Response.json(Samples.busTimeKeyRequired, { status: 401 }))
    )
  )
)

it.effect("a refusal carries Bus Time's own sentence, and never the key", () => {
  const spans: Array<Tracer.NativeSpan> = []
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    }
  })
  return Effect.gen(function* () {
    const error = yield* Effect.flip(
      BusTime.fetchJson("vehicle-monitoring", Redacted.make("bus-key"))
    )
    const sentence = Samples.busTimeKeyRequired.Siri.ServiceDelivery.VehicleMonitoringDelivery[0]
    expect(error.reason).toMatchObject({
      _tag: "StatusCodeError",
      description: sentence.ErrorCondition.Description
    })
    const client = spans.find((span) => span.kind === "client")
    expect(client?.attributes.get("url.full")).toBe(
      `${BusTime.feeds["vehicle-monitoring"].url}?key=REDACTED`
    )
    for (const printed of [error.message, Inspectable.toStringUnknown(error)]) {
      expect(printed).not.toContain("bus-key")
    }
  }).pipe(
    Effect.provide(
      TestHttpClient.layer(() => Response.json(Samples.busTimeKeyRequired, { status: 401 }))
    ),
    Effect.withTracer(tracer)
  )
})
