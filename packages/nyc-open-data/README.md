# @nyc-transit-kit/nyc-open-data

NYC Open Data, `data.cityofnewyork.us`, and its curated datasets: NYC DOT's
traffic speeds, traffic volume counts and bus lanes, each with the schema of
its rows. Any other dataset works by id through `@nyc-transit-kit/soda3`.

```sh
bun add effect@~4.1.7 @nyc-transit-kit/soda3 @nyc-transit-kit/nyc-open-data
```

```ts
import * as NycDot from "@nyc-transit-kit/nyc-open-data/NycDot"
import * as NycOpenData from "@nyc-transit-kit/nyc-open-data/NycOpenData"
import * as Dataset from "@nyc-transit-kit/soda3/Dataset"
import * as Discovery from "@nyc-transit-kit/soda3/Discovery"
import * as Soql from "@nyc-transit-kit/soda3/Soql"

// Typed rows; needs a Soda3Client layer.
export const queensSpeeds = Dataset.query(NycDot.datasets["traffic-speeds"], {
  where: Soql.eq("borough", "Queens"),
  limit: 10
})

// Needs only an HttpClient layer; Discovery takes no token.
export const search = Discovery.search({ domain: NycOpenData.domain, query: "subway", limit: 10 })
```

- Modules: `/NycDot` (the DOT datasets and their row schemas),
  `/NycOpenData` (the domain) and `/testing/Samples` (real rows, for tests).

## Testing

`/testing/Samples` holds NYC DOT rows captured from SODA3 and cut down:
`trafficSpeedRows`, `busLaneRows` and `trafficVolumeRows`, two counts and a
CSV export. Each curated row schema decodes its sample. Serve them with
`@nyc-transit-kit/soda3/testing/TestSoda3`, which pages them as SODA3 does and
refuses a request without a token, as Socrata does:

```ts
import { expect, it } from "@effect/vitest"
import * as NycDot from "@nyc-transit-kit/nyc-open-data/NycDot"
import * as Samples from "@nyc-transit-kit/nyc-open-data/testing/Samples"
import * as Dataset from "@nyc-transit-kit/soda3/Dataset"
import * as Soda3Client from "@nyc-transit-kit/soda3/Soda3Client"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as TestSoda3 from "@nyc-transit-kit/soda3/testing/TestSoda3"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Stream from "effect/Stream"

const volumes = NycDot.datasets["traffic-volume-counts"]

// SODA3 in memory, holding real traffic volume rows.
const Soda3Test = Soda3Client.layer({ appToken: Redacted.make("test-token") }).pipe(
  Layer.provideMerge(
    TestSoda3.layer({ datasets: { [volumes.datasetId]: Samples.trafficVolumeRows } })
  )
)

it.effect("streams real rows a page at a time", () =>
  Effect.gen(function* () {
    const rows = yield* Stream.runCollect(Dataset.stream(volumes, {}, 1))
    expect(rows).toHaveLength(Samples.trafficVolumeRows.length)
    // One page per row, then the empty page that ends the stream.
    expect(yield* TestHttpClient.requests).toHaveLength(Samples.trafficVolumeRows.length + 1)
  }).pipe(Effect.provide(Soda3Test))
)
```

The samples are `@stability unstable`, and the package root does not
re-export them. See
[Testing](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/testing.md).

See the [API reference](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/api-reference.md).
