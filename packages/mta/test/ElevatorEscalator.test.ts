import { expect, it } from "@effect/vitest"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as Effect from "effect/Effect"
import * as ElevatorEscalator from "../src/ElevatorEscalator"
import * as Samples from "../src/testing/Samples"
import * as TestMta from "../src/testing/TestMta"

// TestMta labels the JSON as the MTA does, with the literal content type `${header.s3FileType}`.
it.effect("outages decode although the MTA labels the JSON with a broken content type", () =>
  Effect.gen(function* () {
    const feed = ElevatorEscalator.feeds["elevator-escalator-current"]
    expect(yield* ElevatorEscalator.fetchRows(feed)).toEqual(Samples.elevatorOutageRows)
    const [request] = yield* TestHttpClient.requests
    expect(request?.url.href).toBe(feed.url)
  }).pipe(
    Effect.provide(
      TestMta.layer({
        elevatorEscalator: { "elevator-escalator-current": Samples.elevatorOutageRows }
      })
    )
  )
)

it.effect("equipment rows decode with their own schema", () =>
  Effect.gen(function* () {
    const rows = yield* ElevatorEscalator.fetchRows(
      ElevatorEscalator.feeds["elevator-escalator-equipment"]
    )
    expect(rows.map((row) => row.redundant)).toEqual(
      Samples.elevatorEquipmentRows.map((row) => row.redundant)
    )
  }).pipe(
    Effect.provide(
      TestMta.layer({
        elevatorEscalator: { "elevator-escalator-equipment": Samples.elevatorEquipmentRows }
      })
    )
  )
)

it.effect("a refusal carries the API gateway's own sentence", () =>
  Effect.gen(function* () {
    // The gateway refuses a route it does not serve.
    const feed = {
      ...ElevatorEscalator.feeds["elevator-escalator-current"],
      url: "https://api-endpoint.mta.info/Dataservice/nyct_ene.json"
    }
    const error = yield* Effect.flip(ElevatorEscalator.fetchRows(feed))
    expect(error).toMatchObject({
      _tag: "HttpClientError",
      reason: { _tag: "StatusCodeError", description: Samples.mtaGatewayForbidden.message }
    })
  }).pipe(Effect.provide(TestMta.layer()))
)

it.effect("outage rows are not equipment rows", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      ElevatorEscalator.fetchRows(ElevatorEscalator.feeds["elevator-escalator-equipment"])
    )
    expect(error._tag).toBe("SchemaError")
  }).pipe(
    Effect.provide(
      TestMta.layer({
        elevatorEscalator: { "elevator-escalator-equipment": Samples.elevatorOutageRows }
      })
    )
  )
)
