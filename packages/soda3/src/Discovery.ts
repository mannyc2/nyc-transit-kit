/**
 * The Socrata Discovery API: catalog search and dataset metadata. It needs no
 * app token.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Request from "effect/Request"
import * as RequestResolver from "effect/RequestResolver"
import * as Schema from "effect/Schema"
import { type DatasetRef, filterStatusOk, SocrataDatasetId, SocrataDomain } from "./Socrata"

export const url = "https://api.us.socrata.com/api/catalog/v1"

const Resource = Schema.Struct({
  id: SocrataDatasetId,
  name: Schema.String,
  description: Schema.String,
  type: Schema.String,
  attribution: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
  createdAt: Schema.String,
  data_updated_at: Schema.String,
  metadata_updated_at: Schema.String,
  columns_name: Schema.Array(Schema.String),
  columns_field_name: Schema.Array(Schema.String),
  columns_datatype: Schema.Array(Schema.String),
  columns_description: Schema.Array(Schema.String)
})

export const CatalogResult = Schema.Struct({
  resource: Resource,
  classification: Schema.Struct({
    categories: Schema.Array(Schema.String),
    tags: Schema.Array(Schema.String),
    domain_category: Schema.optionalKey(Schema.String),
    domain_tags: Schema.Array(Schema.String)
  }),
  metadata: Schema.Struct({ domain: SocrataDomain }),
  permalink: Schema.String,
  link: Schema.String
})
export type CatalogResult = typeof CatalogResult.Type

/** Response of `GET https://api.us.socrata.com/api/catalog/v1`. */
export const SearchResponse = Schema.Struct({
  results: Schema.Array(CatalogResult),
  resultSetSize: Schema.Int
})
export type SearchResponse = typeof SearchResponse.Type

export class DatasetNotFound extends Schema.TaggedError<DatasetNotFound>()("DatasetNotFound", {
  domain: SocrataDomain,
  datasetId: SocrataDatasetId
}) {
  override get message() {
    return `${this.domain} has no public dataset ${this.datasetId}`
  }
}

export interface Search {
  readonly domain: SocrataDomain
  readonly query?: string | undefined
  readonly ids?: ReadonlyArray<SocrataDatasetId> | undefined
  readonly categories?: ReadonlyArray<string> | undefined
  readonly tags?: ReadonlyArray<string> | undefined
  readonly order?: string | undefined
  readonly limit?: number | undefined
  readonly offset?: number | undefined
}

/** Searches the public datasets of one domain. */
export const search = Effect.fn("Discovery.search")(function* (search: Search) {
  yield* Effect.annotateCurrentSpan("socrata.domain", search.domain)
  const client = yield* HttpClient.HttpClient
  const response = yield* client
    .get(url, {
      acceptJson: true,
      urlParams: {
        domains: search.domain,
        search_context: search.domain,
        only: "dataset",
        q: search.query,
        ids: search.ids,
        categories: search.categories,
        tags: search.tags,
        order: search.order,
        limit: search.limit,
        offset: search.offset
      }
    })
    .pipe(Effect.flatMap(filterStatusOk))
  return yield* HttpClientResponse.schemaBodyJson(SearchResponse)(response)
})

// Discovery answered up to 100 results without a `limit` (2026-12-02), so a batch holds 100 ids.
const batchSize = 100

type MetadataError = DatasetNotFound | Effect.Error<ReturnType<typeof search>>

class GetMetadata extends Request.Class<
  Pick<DatasetRef, "domain" | "datasetId">,
  CatalogResult,
  MetadataError,
  HttpClient.HttpClient
> {}

// One search per domain per batch, each id its own `ids` parameter. An id Discovery leaves out is
// DatasetNotFound for that lookup alone; a failed search fails every lookup in its batch. A batch
// runs in the context of its first lookup, so it searches with that lookup's HttpClient; only the
// client is provided again, which keeps the batch's span as the search's parent.
const resolver = RequestResolver.makeGrouped<GetMetadata, SocrataDomain>({
  key: (entry) => entry.request.domain,
  resolver: (entries, domain) =>
    Effect.gen(function* () {
      const ids = Array.from(new Set(entries.map((entry) => entry.request.datasetId)))
      const { results } = yield* search({ domain, ids, limit: ids.length })
      for (const entry of entries) {
        const { datasetId } = entry.request
        const result = results.find((candidate) => candidate.resource.id === datasetId)
        entry.completeUnsafe(
          result === undefined
            ? Exit.fail(new DatasetNotFound({ domain, datasetId }))
            : Exit.succeed(result)
        )
      }
    }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        Context.get(entries[0].context, HttpClient.HttpClient)
      )
    )
}).pipe(
  RequestResolver.batchN(batchSize),
  RequestResolver.withSpan("Discovery.metadata.batch", (entries) => ({
    attributes: { "socrata.domain": entries[0].request.domain }
  }))
)

/**
 * The Discovery entry of one dataset. Lookups that run concurrently share one
 * search per domain, up to 100 ids at a time, so
 * `Effect.forEach(refs, Discovery.metadata, { concurrency: "unbounded" })`
 * sends one request for 100 datasets. A lone lookup waits one `yieldNow` for
 * company. Nothing is cached: how stale an entry may be is the caller's call.
 */
export const metadata = Effect.fn("Discovery.metadata")(function* (ref: DatasetRef) {
  yield* Effect.annotateCurrentSpan({
    "socrata.domain": ref.domain,
    "socrata.dataset_id": ref.datasetId
  })
  return yield* Effect.request(
    new GetMetadata({ domain: ref.domain, datasetId: ref.datasetId }),
    resolver
  )
})

/** Discovery lists columns as four parallel arrays; this zips them. */
export const columns = ({ resource }: CatalogResult) =>
  resource.columns_field_name.map((field, index) => ({
    field,
    name: resource.columns_name[index] ?? field,
    datatype: resource.columns_datatype[index] ?? "",
    description: resource.columns_description[index] ?? ""
  }))
