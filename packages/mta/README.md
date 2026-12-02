# @nyc-transit-kit/mta

Effect access to official MTA data: GTFS static zips, GTFS-realtime feeds,
elevator and escalator outages, Bus Time, and MTA datasets on NYS Open Data.

```sh
bun add effect@~4.1.7 @nyc-transit-kit/mta
```

```ts
import * as ElevatorEscalator from "@nyc-transit-kit/mta/ElevatorEscalator"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"

export const program = Effect.gen(function* () {
  const lirr = yield* GtfsRealtime.fetchMessage(GtfsRealtime.feeds.lirr.url)
  const outages = yield* ElevatorEscalator.fetchRows(
    ElevatorEscalator.feeds["elevator-escalator-current"]
  )
  return { lirr: GtfsRealtime.summarize(lirr), outages: outages.length }
}).pipe(Effect.provide(FetchHttpClient.layer))
```

- Each module's `feeds` is a plain record indexed by name:
  `GtfsStatic.feeds`, `GtfsRealtime.feeds`, `ElevatorEscalator.feeds`,
  `BusTime.feeds`.
- A feed the MTA does not have fails with `FeedNotFound`, which keeps S3's
  code and sentence. The API gateway answers a wrong feed path with HTTP 200
  and S3's `NoSuchKey` XML; the static bucket answers a missing zip with 403
  and `AccessDenied`.
- `GtfsStatic.download(url, held)` downloads only what is needed: with the
  ETag of a zip held it answers `Unchanged` while the zip has not changed,
  and with the first bytes of a zip held it sends the rest of that zip, or
  `Changed` once the zip has changed.
- `GtfsStatic.table(url, "routes")` streams one table of a zip as records
  keyed by its header, reading the zip as it arrives and stopping once the
  table is read.
- `GtfsRealtime.decode` keeps gtfs-realtime.proto's names: `trip_update`,
  64-bit integers as bigints, enums as their numbers. `GtfsRealtime.toJson`
  gives camelCase JSON with numbers and enum names.
- NYCT's subway extension reads from a decoded message:
  `GtfsRealtime.nyctTripDescriptor(tripUpdate.trip)` gives the train id and
  direction, `nyctStopTimeUpdate` the tracks, and `nyctFeedHeader` the trip
  replacement periods. Each returns a `Result` of an `Option`.
- `GtfsRealtime` decodes with `effect/protobuf`, `GtfsStatic.table` reads
  zips with `effect/encoding/Zip`, and S3's errors are read with
  `effect/encoding/Xml`. Effect tags all three `@stability experimental`.
- The "current" elevator feed includes upcoming outages; filter on
  `isupcomingoutage`.
- `GtfsRealtime.capture` saves raw bytes with a SHA-256 manifest and needs a
  `Digest` layer (`effect/crypto/Digest`), such as `BunCrypto.layerDigest` from
  `@effect/platform-bun` or `Digest.layerWebCrypto`.
- Modules: `/GtfsStatic`, `/GtfsRealtime`, `/ElevatorEscalator`, `/BusTime`,
  `/MtaOpenData`, and the test kit: `/testing/TestMta`, `/testing/Samples`.

## Testing

`/testing/TestMta` answers like the MTA, in memory, so your tests run the real
code with no network:

```ts
import { expect, it } from "@effect/vitest"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as Samples from "@nyc-transit-kit/mta/testing/Samples"
import * as TestMta from "@nyc-transit-kit/mta/testing/TestMta"
import * as Effect from "effect/Effect"

const url = GtfsRealtime.feeds["staten-island-railway"].url

// The MTA, serving a real Staten Island Railway feed.
const mta = TestMta.layer({
  gtfsRealtime: { "staten-island-railway": Samples.statenIslandRailwayFeed }
})

it.effect("reads the Staten Island Railway", () =>
  Effect.gen(function* () {
    const message = yield* GtfsRealtime.fetchMessage(url)
    expect(GtfsRealtime.summarize(message).tripUpdates).toBe(2)
  }).pipe(Effect.provide(mta))
)

it.effect("a feed path the MTA does not serve is FeedNotFound", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(GtfsRealtime.fetchMessage(`${url}-missing`))
    expect(error._tag).toBe("FeedNotFound")
  }).pipe(Effect.provide(mta))
)
```

- `TestMta.layer(options)` serves the feeds it is given at their URLs, by
  name: `gtfsRealtime`, `elevatorEscalator` and `gtfsStatic`. The rest gets
  the MTA's own answers: HTTP 200 with S3's `NoSuchKey` XML for a feed path
  with no feed behind it, 403 for a HEAD at the API gateway, 403 with
  `AccessDenied` XML for a missing zip, and 401 from Bus Time without a key.
  A zip's GET honors `If-None-Match`, and `Range` with `If-Match`, as S3 does.
- `TestMta.conformance()` holds those refusals as rules, for the fake and for
  the live MTA.
- `/testing/Samples` holds the MTA's answers, captured and cut down.
- `TestMta` builds on `@nyc-transit-kit/soda3/testing/TestHttpClient`: read
  what was sent with `TestHttpClient.requests`, and queue faults with
  `TestHttpClient.failNext`.
- The kits are `@stability unstable` and import no test runner. The package
  root does not re-export them. See
  [Testing](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/testing.md).

See the [API reference](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/api-reference.md).
