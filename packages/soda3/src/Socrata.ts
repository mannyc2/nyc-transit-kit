/**
 * What every Socrata API shares: domains, dataset ids, the floating timestamps
 * in rows, and the error Socrata answers with.
 */
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"

// A DNS label: 1 to 63 characters, no hyphen at either end.
const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"

// At most 253 characters of labels joined by dots. A URL reads a host whose
// last label is a number, such as 169.254.169.254 or 0x7f, as an IPv4 address.
const domainName = new RegExp(
  `^(?=.{1,253}$)(?:${label}\\.)*(?!(?:\\d+|0x[0-9a-f]*)$)${label}$`,
  "u"
)

/**
 * A Socrata domain without protocol or path, such as `data.cityofnewyork.us`.
 * IP addresses are refused.
 */
export const SocrataDomain = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(domainName, {
      message: "Expected a Socrata domain name without a protocol, path or IP address"
    })
  ),
  Schema.brand("SocrataDomain")
)
export type SocrataDomain = typeof SocrataDomain.Type

/** The eight-character id of a dataset, such as `i4gi-tjb9`. */
export const SocrataDatasetId = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[a-z0-9]{4}-[a-z0-9]{4}$/u, {
      message: "Expected an eight-character Socrata dataset id such as abcd-1234"
    })
  ),
  Schema.brand("SocrataDatasetId")
)
export type SocrataDatasetId = typeof SocrataDatasetId.Type

/** One dataset on one domain. */
export interface DatasetRef {
  readonly domain: SocrataDomain
  readonly datasetId: SocrataDatasetId
}

/** The dataset's page, `https://{domain}/d/{id}`. */
export const datasetUrl = (ref: DatasetRef) => `https://${ref.domain}/d/${ref.datasetId}`

/** Days in each month of a common year. */
const monthLengths: ReadonlyArray<number> = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const isLeapYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

const isCalendarDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match === null) {
    return false
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const monthLength = monthLengths[month - 1]
  if (monthLength === undefined) {
    return false
  }
  return day >= 1 && day <= (month === 2 && isLeapYear(year) ? 29 : monthLength)
}

/** A calendar date, `YYYY-MM-DD`. */
export const IsoDate = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter<string>(
      (value) => isCalendarDate(value) || "Expected an ISO calendar date in YYYY-MM-DD format"
    )
  ),
  Schema.brand("IsoDate")
)
export type IsoDate = typeof IsoDate.Type

/** Floating timestamps carry no zone: `2026-10-26T23:02:06.000` is New York local time. */
export const FloatingTimestamp = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/u, {
    message: "Expected a Socrata floating timestamp such as 2026-10-26T23:02:06.000"
  })
)

// A JavaScript date rolls 02-30 over to March, so the date and hour are checked first.
const wallTime = (text: string, zone: DateTime.TimeZone) =>
  isCalendarDate(text.slice(0, 10)) && text.slice(11, 13) < "24"
    ? DateTime.makeZoned(text, {
        timeZone: zone,
        adjustForTimeZone: true,
        disambiguation: "compatible"
      })
    : Option.none()

/**
 * A floating timestamp read as wall time in `zone`, such as
 * `floatingIn(DateTime.zoneMakeNamedUnsafe("America/New_York"))`. In the hour
 * repeated when clocks go back, the earlier instant wins; a time skipped when
 * clocks go forward moves forward by the gap. Encoding writes the wall time in
 * `zone`.
 */
export const floatingIn = (zone: DateTime.TimeZone) =>
  FloatingTimestamp.pipe(
    Schema.decodeTo(
      Schema.DateTimeZoned,
      SchemaTransformation.transformEffect({
        decode: (text: string, options) =>
          Effect.fromOption(wallTime(text, zone)).pipe(
            Effect.mapError(
              () =>
                new SchemaIssue.InvalidValue(
                  { message: `Expected a wall time in ${DateTime.zoneToString(zone)}` },
                  text,
                  options
                )
            )
          ),
        encode: (zoned: DateTime.Zoned) =>
          Effect.succeed(DateTime.formatIsoOffset(DateTime.setZone(zoned, zone)).slice(0, 23))
      })
    )
  )

/**
 * SODA3 numeric text, such as `"58.4"`. Unlike `Schema.FiniteFromString`,
 * which reads `""` and `" 5"` with `Number`, blank and padded text fail.
 */
export const NumberText = Schema.String.check(Schema.isStringFinite()).pipe(
  Schema.decodeTo(Schema.Finite, SchemaTransformation.numberFromString)
)

export const MultiLineString = Schema.Struct({
  type: Schema.Literal("MultiLineString"),
  coordinates: Schema.Array(Schema.Array(Schema.Array(Schema.Finite)))
})

/** Socrata answered with a non-2xx status. `message` is Socrata's own sentence when it sent one. */
export class SocrataError extends Schema.TaggedError<SocrataError>()("SocrataError", {
  status: Schema.Int,
  code: Schema.optional(Schema.String),
  message: Schema.String
}) {}

/** Non-2xx bodies: SODA3 sends `{ code, error: true, message }`, Discovery sends `{ error }`. */
export const SocrataErrorBody = Schema.Union([
  Schema.Struct({ code: Schema.optionalKey(Schema.String), message: Schema.String }),
  Schema.Struct({ error: Schema.String })
])

const decodeErrorBody = Schema.decodeUnknownOption(Schema.fromJsonString(SocrataErrorBody))

const socrataError = (status: number, text: string) =>
  Option.match(decodeErrorBody(text), {
    onNone: () => new SocrataError({ status, message: `Socrata answered HTTP ${status}` }),
    onSome: (body) =>
      "message" in body
        ? new SocrataError({ status, code: body.code, message: body.message })
        : new SocrataError({ status, message: body.error })
  })

/**
 * Passes 2xx responses through and fails the rest with a `SocrataError`. Unlike
 * `HttpClient.filterStatusOk` it reads the body, which holds the only useful
 * sentence, such as "This request must be authenticated or have an application token".
 */
export const filterStatusOk = (
  response: HttpClientResponse.HttpClientResponse
): Effect.Effect<HttpClientResponse.HttpClientResponse, SocrataError> =>
  HttpClientResponse.matchStatus(response, {
    "2xx": (ok) => Effect.succeed(ok),
    orElse: (failed) =>
      failed.text.pipe(
        Effect.orElseSucceed(() => ""),
        Effect.flatMap((text) => Effect.fail(socrataError(failed.status, text)))
      )
  })
