/**
 * Curated datasets: a Socrata dataset together with the schema of one full row,
 * queried and decoded as typed rows.
 */
import * as Effect from "effect/Effect"
import * as Csv from "effect/encoding/Csv"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import type { DatasetRef } from "./Socrata"
import * as Soda3Client from "./Soda3Client"
import * as Soql from "./Soql"

/** A Socrata dataset and the schema of one full row. */
export interface Dataset<
  Row extends Schema.Codec<unknown, unknown> = Schema.Codec<unknown, unknown>
> extends DatasetRef {
  readonly title: string
  readonly description: string
  readonly row: Row
  /** The column that orders rows in time, when there is one. `stream` pages in its order. */
  readonly timestampColumn?: string
}

/**
 * Typed rows. A row schema describes whole rows, so typed queries always
 * `SELECT *`; use `Soda3Client` for projections and aggregates.
 */
export const query = Effect.fn("Dataset.query")(function* <
  Row extends Schema.Codec<unknown, unknown>
>(dataset: Dataset<Row>, clauses: Soql.Clauses = {}) {
  const soda = yield* Soda3Client.Soda3Client
  const rows = yield* soda.query({
    domain: dataset.domain,
    datasetId: dataset.datasetId,
    query: Soql.selectAll(clauses)
  })
  return yield* Schema.decodeEffect(Schema.Array(dataset.row))(rows)
})

const oldestFirst = (dataset: Pick<Dataset, "timestampColumn">): Soql.OrderBy | undefined =>
  dataset.timestampColumn === undefined ? undefined : { column: dataset.timestampColumn }

/**
 * Every matching row, one page per request, decoded as it arrives. Unless
 * `clauses` give an `orderBy`, rows come oldest first by the dataset's
 * `timestampColumn`, when it has one, so rows added while you page land after
 * the pages already read. Unordered, SODA3 served Traffic Speeds newest first
 * and page 2 repeated page 1; see `Soda3Client.streamRows`.
 */
export const stream = <Row extends Schema.Codec<unknown, unknown>>(
  dataset: Dataset<Row>,
  clauses: Omit<Soql.Clauses, "limit"> = {},
  pageSize?: number
) =>
  Soda3Client.streamRows(
    {
      domain: dataset.domain,
      datasetId: dataset.datasetId,
      query: Soql.selectAll({ ...clauses, orderBy: clauses.orderBy ?? oldestFirst(dataset) })
    },
    pageSize
  ).pipe(
    Stream.mapEffect((row) => Schema.decodeEffect(dataset.row)(row)),
    Stream.withSpan("Dataset.stream")
  )

/** The dataset's SODA3 export as CSV bytes, narrowed by `body.query` when given. */
export const exportBytes = (
  dataset: DatasetRef,
  body: Omit<Soda3Client.ExportRequest, "domain" | "datasetId"> = {}
) =>
  Stream.service(Soda3Client.Soda3Client).pipe(
    Stream.flatMap((soda) =>
      soda.export({ ...body, domain: dataset.domain, datasetId: dataset.datasetId })
    ),
    Stream.withSpan("Dataset.exportBytes")
  )

/**
 * What an export read as records takes: SODA3's own CSV, whole, narrowed by
 * `query` when given. A byte range or another separator would break the records.
 */
export type ExportRecordsBody = Omit<
  Soda3Client.ExportRequest,
  "domain" | "datasetId" | "range" | "serializationOptions"
>

/**
 * The dataset's SODA3 export as records, one per CSV row, read as the bytes
 * arrive. Keys come from the export's header, which holds column display
 * names such as `SPEED`, not field names such as `speed`. Every cell is text,
 * an empty cell is `""`, and SODA3 writes timestamps for people:
 * `2026 Oct 26 10:48:03 PM`. Quoted commas, line breaks and doubled quotes
 * read as RFC 4180 has them; a malformed file fails with `CsvError`.
 */
export const exportRecords = (dataset: DatasetRef, body: ExportRecordsBody = {}) =>
  exportBytes(dataset, body).pipe(
    Stream.pipeThroughChannel(Csv.decode({ headers: true })),
    Stream.withSpan("Dataset.exportRecords")
  )

/**
 * The export's records decoded with `schema`. Its encoded side is keyed by the
 * header, as `Schema.encodeKeys` writes it, and cells are parsed from text, so
 * `Schema.Number` reads `"58.4"` as 58.4. A record that breaks the schema fails
 * with a `SchemaError`.
 */
export const exportRows = <S extends Schema.Constraint>(
  dataset: DatasetRef,
  schema: S,
  body: ExportRecordsBody = {}
) =>
  exportBytes(dataset, body).pipe(
    Stream.pipeThroughChannel(Csv.decodeSchema(schema)({ headers: true })),
    Stream.withSpan("Dataset.exportRows")
  )
