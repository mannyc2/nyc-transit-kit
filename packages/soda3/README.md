# @nyc-transit-kit/soda3

Effect client for Socrata on any domain: SODA3 query and CSV export, Discovery
catalog search, and SoQL built as `effect/sql` Statement fragments whose values
are written as SoQL literals. It speaks SODA3 alone; the legacy row endpoints
are not supported.

```sh
bun add effect@~4.1.7 @nyc-transit-kit/soda3
```

```ts
import * as Socrata from "@nyc-transit-kit/soda3/Socrata"
import * as Soda3Client from "@nyc-transit-kit/soda3/Soda3Client"
import * as Soql from "@nyc-transit-kit/soda3/Soql"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"

const rows = Effect.gen(function* () {
  const soda = yield* Soda3Client.Soda3Client
  return yield* soda.query({
    domain: Socrata.SocrataDomain.make("data.ny.gov"),
    datasetId: Socrata.SocrataDatasetId.make("f462-ka72"),
    query: Soql.soql`SELECT dataset_title, status WHERE ${Soql.eq("agency", "New York City Transit")} LIMIT 5`
  })
})

export const program = rows.pipe(
  Effect.provide(
    Soda3Client.layer({ appToken: Redacted.make("your-app-token") }).pipe(
      Layer.provide(FetchHttpClient.layer)
    )
  )
)
```

- SODA3 refuses query and export without an app token, so
  `Soda3Client.layer` requires one. `Discovery.search` needs none.
- Refusals fail with `SocrataError`, which keeps Socrata's own sentence, such
  as "This request must be authenticated or have an application token".
- Nothing retries or times out on its own; compose `HttpClient.retryTransient`
  and `Effect.timeout` where you run it.
- `Dataset.exportRecords` reads a CSV export as records keyed by its header,
  and `Dataset.exportRows` decodes each with your schema, as the export
  arrives. The header holds display names, such as `SPEED`, and cells are text.
- `Discovery.metadata` lookups that run together, as in `Effect.forEach` with
  concurrency, share one search per domain, up to 100 ids.
- Modules: `/Soda3Client`, `/Dataset`, `/Discovery`, `/Soql`, `/Socrata`, and
  the test kit: `/testing/TestHttpClient`, `/testing/TestSoda3`,
  `/testing/Samples`.

## Testing

The kit under `/testing` answers in memory, so your tests run the real client
with no network:

```ts
import { expect, it } from "@effect/vitest"
import * as Discovery from "@nyc-transit-kit/soda3/Discovery"
import * as Socrata from "@nyc-transit-kit/soda3/Socrata"
import * as Samples from "@nyc-transit-kit/soda3/testing/Samples"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as TestSoda3 from "@nyc-transit-kit/soda3/testing/TestSoda3"
import * as Effect from "effect/Effect"

// Discovery in memory, listing a real search result.
const catalog = TestSoda3.layer({ catalog: Samples.catalogSearchResponse.results })

it.effect("searches again after a dropped connection", () =>
  Effect.gen(function* () {
    yield* TestHttpClient.failNext({ _tag: "Disconnect" })
    const domain = Socrata.SocrataDomain.make("data.cityofnewyork.us")
    const found = yield* Discovery.search({ domain }).pipe(Effect.retry({ times: 1 }))
    expect(found.results.map((result) => result.resource.id)).toEqual(["i4gi-tjb9"])
    expect(yield* TestHttpClient.requests).toHaveLength(2)
  }).pipe(Effect.provide(catalog))
)
```

- `/testing/TestHttpClient` is the real `HttpClient` pipeline answered by
  handlers. It records every request (`requests`) and queues faults
  (`failNext`): `Respond`, `Disconnect`, and `Stall` for timeout tests with
  `TestClock`.
- `/testing/TestSoda3` answers like SODA3 and Discovery: `datasets` rows from
  `query.json`, paged as SODA3 pages them, and Socrata's own refusals, such as
  the 403 for a request without a token. It runs no SoQL. Its `conformance`
  rules hold for the fake and for the live API.
- `/testing/Samples` holds Socrata's answers, captured and cut down.
- The kits are `@stability unstable` and import no test runner. The package
  root does not re-export them. See
  [Testing](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/testing.md).

See the [API reference](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/api-reference.md).
