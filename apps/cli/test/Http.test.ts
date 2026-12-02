import { describe, expect, it } from "@effect/vitest"
import * as BusTime from "@nyc-transit-kit/mta/BusTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Ref from "effect/Ref"
import * as Http from "../src/Http"

describe("dryRun", () => {
  it.effect("records a secret query parameter redacted, such as Bus Time's key", () =>
    Effect.gen(function* () {
      const recorded = yield* Ref.make<ReadonlyArray<Http.RecordedRequest>>([])
      // The dry run fails every request after recording it.
      yield* BusTime.fetchJson("vehicle-monitoring", Redacted.make("secret-key"), {
        LineRef: "MTA NYCT_S40"
      }).pipe(
        Effect.provide(Http.dryRun.pipe(Layer.provide(Layer.succeed(Http.DryRun, recorded)))),
        Effect.ignore
      )
      expect((yield* Ref.get(recorded)).map((request) => request.url)).toEqual([
        `${BusTime.feeds["vehicle-monitoring"].url}?LineRef=MTA+NYCT_S40&key=REDACTED`
      ])
    })
  )
})
