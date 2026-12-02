/**
 * ntk's read commands as MCP tools: one contract, two surfaces. Parameters
 * use the brands and literals the CLI's flags check, a success is the
 * command's `--json` data, and a failure is its `ErrorDetail`, from the same
 * closed table of codes. Rows are capped by `limit`. Handlers close over the
 * services in context when their layer builds, so `Layer.provide` meets them.
 */
import * as ElevatorEscalator from "@nyc-transit-kit/mta/ElevatorEscalator"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as GtfsStatic from "@nyc-transit-kit/mta/GtfsStatic"
import * as Discovery from "@nyc-transit-kit/soda3/Discovery"
import { SocrataDatasetId, SocrataDomain } from "@nyc-transit-kit/soda3/Socrata"
import * as Soda3Client from "@nyc-transit-kit/soda3/Soda3Client"
import * as Tool from "effect/ai/Tool"
import * as Toolkit from "effect/ai/Toolkit"
import * as Effect from "effect/Effect"
import type * as HttpClient from "effect/http/HttpClient"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { describeMetadata, soqlFromSelect } from "./commands/Shared"
import { ErrorDetail } from "./Envelope"
import { Summary } from "./FeedRpcs"
import { type CommandError, errorDetail } from "./Output"

const Limit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))

const readOnly = <T extends Tool.Any>(tool: T): T =>
  tool
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.Strict, true) as T

/** The data of `ntk socrata dataset info --json`. */
const DatasetInfo = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  name: Schema.String,
  description: Schema.String,
  attribution: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
  dataUpdatedAt: Schema.String,
  permalink: Schema.String,
  columns: Schema.Array(
    Schema.Struct({
      field: Schema.String,
      name: Schema.String,
      datatype: Schema.String,
      description: Schema.String
    })
  )
})

/** Tools that need no token: Discovery, and the MTA's open feeds. */
export const OpenTools = Toolkit.make(
  readOnly(
    Tool.make("catalog_search", {
      description:
        "Search one Socrata domain's public datasets, such as data.cityofnewyork.us or data.ny.gov.",
      parameters: Schema.Struct({
        domain: SocrataDomain,
        query: Schema.String,
        limit: Schema.optionalKey(Limit)
      }),
      success: Discovery.SearchResponse,
      failure: ErrorDetail
    })
  ),
  readOnly(
    Tool.make("dataset_info", {
      description: "A Socrata dataset's name, freshness and columns, from the Discovery API.",
      parameters: Schema.Struct({ domain: SocrataDomain, datasetId: SocrataDatasetId }),
      success: DatasetInfo,
      failure: ErrorDetail
    })
  ),
  readOnly(
    Tool.make("mta_gtfs_rt_probe", {
      description:
        "Fetch one MTA GTFS-realtime feed and count its trip updates, vehicles and alerts.",
      parameters: Schema.Struct({
        feed: Schema.Literals(Record.keys(GtfsRealtime.feeds))
      }),
      success: Schema.Struct({
        feed: Schema.String,
        url: Schema.String,
        bytes: Schema.Int,
        ...Summary.fields
      }),
      failure: ErrorDetail
    })
  ),
  readOnly(
    Tool.make("mta_gtfs_static_table", {
      description:
        "Read the first `limit` rows of one table, such as routes or stops, of an MTA GTFS static zip.",
      parameters: Schema.Struct({
        feed: Schema.Literals(Record.keys(GtfsStatic.feeds)),
        table: Schema.String,
        limit: Limit
      }),
      success: Schema.Struct({
        feed: Schema.String,
        url: Schema.String,
        table: Schema.String,
        rows: Schema.Array(Schema.Record(Schema.String, Schema.String))
      }),
      failure: ErrorDetail
    })
  ),
  readOnly(
    Tool.make("mta_elevator_escalator", {
      description:
        "NYCT elevator and escalator outages, current (upcoming included) or upcoming, or the equipment list.",
      parameters: Schema.Struct({
        feed: Schema.Literals(Record.keys(ElevatorEscalator.feeds))
      }),
      success: Schema.Struct({
        feed: Schema.String,
        rows: Schema.Union([
          Schema.Array(ElevatorEscalator.Outage),
          Schema.Array(ElevatorEscalator.Equipment)
        ])
      }),
      failure: ErrorDetail
    })
  )
)

/** Tools that need a Socrata app token. */
export const QueryTools = Toolkit.make(
  readOnly(
    Tool.make("soda3_query", {
      description:
        "Run SoQL on one Socrata dataset over SODA3, such as `speed, link_id WHERE borough = 'Queens'`. Returns at most `limit` rows.",
      parameters: Schema.Struct({
        domain: SocrataDomain,
        datasetId: SocrataDatasetId,
        select: Schema.String,
        limit: Limit
      }),
      success: Schema.Struct({ rows: Soda3Client.QueryResponse }),
      failure: ErrorDetail
    })
  )
)

export const OpenToolsLive = OpenTools.toLayer(
  Effect.map(Effect.context<HttpClient.HttpClient>(), (http) => {
    const run = <A, E extends CommandError>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
      effect.pipe(Effect.provide(http), Effect.mapError(errorDetail))
    return OpenTools.of({
      catalog_search: (search) => run(Discovery.search(search)),
      dataset_info: (ref) => run(Effect.map(Discovery.metadata(ref), describeMetadata)),
      mta_gtfs_rt_probe: ({ feed }) =>
        run(
          Effect.gen(function* () {
            const { url } = GtfsRealtime.feeds[feed]
            const bytes = yield* GtfsRealtime.fetchBytes(url)
            const message = yield* GtfsRealtime.decode(bytes)
            return { feed, url, bytes: bytes.byteLength, ...GtfsRealtime.summarize(message) }
          })
        ),
      mta_gtfs_static_table: ({ feed, table, limit }) => {
        const { url } = GtfsStatic.feeds[feed]
        return run(
          Stream.runCollect(Stream.take(GtfsStatic.table(url, table), limit)).pipe(
            Effect.map((rows) => ({ feed, url, table, rows }))
          )
        )
      },
      mta_elevator_escalator: ({ feed }) =>
        run(
          Effect.gen(function* () {
            if (feed === "elevator-escalator-equipment") {
              return {
                feed,
                rows: yield* ElevatorEscalator.fetchRows(ElevatorEscalator.feeds[feed])
              }
            }
            return { feed, rows: yield* ElevatorEscalator.fetchRows(ElevatorEscalator.feeds[feed]) }
          })
        )
    })
  })
)

export const QueryToolsLive = QueryTools.toLayer(
  Effect.map(Soda3Client.Soda3Client, (soda) =>
    QueryTools.of({
      soda3_query: ({ select, limit, ...ref }) =>
        soda
          .query({
            ...ref,
            query: soqlFromSelect(select),
            page: { pageNumber: 1, pageSize: limit }
          })
          .pipe(
            Effect.map((rows) => ({ rows })),
            Effect.mapError(errorDetail)
          )
    })
  )
)
