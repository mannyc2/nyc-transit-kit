/**
 * What `ntk --json` writes to stdout: exactly one envelope per run, `--help`
 * included. Decode it with `Envelope`.
 */
import * as Schema from "effect/Schema"

/** Changes whenever the envelope or an error code changes; the package version moves on its own. */
export const schemaVersion = "0.4.0"

export const ApiFamily = Schema.Literals(["socrata", "mta", "nyc-open-data", "nyc-dot", "cli"])
export type ApiFamily = typeof ApiFamily.Type

export const Meta = Schema.Struct({
  apiFamily: ApiFamily,
  generatedAt: Schema.DateTimeUtcFromString,
  schemaVersion: Schema.Literal(schemaVersion)
})
export type Meta = typeof Meta.Type

/** Every error code `ntk --json` writes. A code outside this table fails to decode. */
export const ErrorCode = Schema.Literals([
  "socrata-error",
  "dataset-not-found",
  "feed-not-found",
  "table-not-found",
  "http-status",
  "network-error",
  "invalid-url",
  "request-encode-error",
  "response-decode-error",
  "empty-response",
  "unexpected-response",
  "not-gtfs-realtime",
  "file-error",
  "missing-option",
  "missing-argument",
  "invalid-option",
  "unknown-option",
  "duplicate-option",
  "unexpected-argument",
  "unknown-command",
  "missing-command",
  "command-failed",
  "internal-error"
])
export type ErrorCode = typeof ErrorCode.Type

/** One reason a response failed its schema; `path` is a JSON Pointer into the response, such as `/1/equipmentno`. */
export const Issue = Schema.Struct({
  path: Schema.String,
  message: Schema.String
})
export type Issue = typeof Issue.Type

export const ErrorDetail = Schema.Struct({
  code: ErrorCode,
  message: Schema.String,
  /** Only on `unexpected-response`: where the response broke its schema. */
  issues: Schema.optionalKey(Schema.Array(Issue))
})
export type ErrorDetail = typeof ErrorDetail.Type

export const Envelope = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), data: Schema.Unknown, meta: Meta }),
  Schema.Struct({ ok: Schema.Literal(false), error: ErrorDetail, meta: Meta })
])
export type Envelope = typeof Envelope.Type
