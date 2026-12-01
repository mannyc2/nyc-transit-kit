import { expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as Redacted from "effect/Redacted"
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
