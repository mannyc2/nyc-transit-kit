/**
 * The MTA's refusals, with the MTA's own sentence kept, and S3's answer for a
 * feed that is not there.
 */
import * as Effect from "effect/Effect"
import * as Xml from "effect/encoding/Xml"
import * as Headers from "effect/http/Headers"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"

/**
 * The MTA has no feed at this URL. S3 says so in XML: the API gateway passes
 * S3's `NoSuchKey` along with HTTP 200, and the static bucket answers a missing
 * zip with 403 and `AccessDenied`. `code` and `description` are S3's own.
 */
export class FeedNotFound extends Schema.TaggedError<FeedNotFound>()("FeedNotFound", {
  url: Schema.String,
  code: Schema.String,
  description: Schema.String
}) {
  override get message() {
    return `The MTA has no feed at ${this.url}: S3 answered ${this.code}, "${this.description}"`
  }
}

/** S3's `<Error>`: its code and sentence. */
interface S3Error {
  readonly code: string
  readonly description: string
}

const textOf = (element: Xml.Element, name: string) =>
  element.children
    .filter((child): child is Xml.Element => typeof child !== "string" && child.name === name)
    .flatMap((child) => child.children.filter((text) => typeof text === "string"))
    .join("")

/** The `<Error>` S3 answered with, or none when the body is not S3's XML. */
const s3Error = (body: string): Effect.Effect<Option.Option<S3Error>> =>
  Stream.make(body).pipe(
    Stream.pipeThroughChannel(Xml.decodeString()),
    Stream.pipeThroughChannel(Xml.elements(["Error"])),
    Stream.runHead,
    Effect.map(
      Option.flatMap((element) => {
        const code = textOf(element, "Code")
        return code === ""
          ? Option.none()
          : Option.some({ code, description: textOf(element, "Message") })
      })
    ),
    Effect.orElseSucceed(() => Option.none<S3Error>())
  )

/** S3's codes for a key that is not there. The static bucket is not listable, so it says AccessDenied. */
const missingKey = new Set(["NoSuchKey", "AccessDenied"])

const isXml = (response: HttpClientResponse.HttpClientResponse) =>
  Option.exists(Headers.get(response.headers, "content-type"), (type) =>
    type.startsWith("application/xml")
  )

const statusCodeError = (response: HttpClientResponse.HttpClientResponse, description: string) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.StatusCodeError({
      request: response.request,
      response,
      description
    })
  })

/**
 * A failed answer from S3 as an error: `FeedNotFound` for a missing key, and
 * otherwise a `StatusCodeError` that carries S3's code and sentence. A HEAD
 * has no body to read, so it keeps the generic description.
 */
export const s3Refusal = (
  response: HttpClientResponse.HttpClientResponse
): Effect.Effect<never, HttpClientError.HttpClientError | FeedNotFound> =>
  response.text.pipe(
    Effect.orElseSucceed(() => ""),
    Effect.flatMap(s3Error),
    Effect.flatMap((error) =>
      Effect.fail(
        Option.match(error, {
          onNone: (): HttpClientError.HttpClientError | FeedNotFound =>
            statusCodeError(response, "non 2xx status code"),
          onSome: ({ code, description }) =>
            missingKey.has(code)
              ? new FeedNotFound({ url: response.request.url, code, description })
              : statusCodeError(response, `${code}: ${description}`)
        })
      )
    )
  )

/** The HttpClient in context, with a failed answer from S3 read by `s3Refusal`. */
export const s3Client = Effect.map(
  HttpClient.HttpClient,
  HttpClient.transformResponse(
    Effect.flatMap((response) =>
      response.status >= 200 && response.status < 300
        ? Effect.succeed(response)
        : s3Refusal(response)
    )
  )
)

// The API gateway answers `{ message }`; Bus Time answers a SIRI ErrorCondition.
const Refusal = Schema.Union([
  Schema.Struct({ message: Schema.String }),
  Schema.Struct({
    Siri: Schema.Struct({
      ServiceDelivery: Schema.Struct({
        VehicleMonitoringDelivery: Schema.Array(
          Schema.Struct({ ErrorCondition: Schema.Struct({ Description: Schema.String }) })
        )
      })
    })
  })
])

const decodeRefusal = Schema.decodeUnknownOption(Schema.fromJsonString(Refusal))

const sentence = (body: string) =>
  Option.flatMap(decodeRefusal(body), (refusal) =>
    "message" in refusal
      ? Option.some(refusal.message)
      : Option.fromUndefinedOr(
          refusal.Siri.ServiceDelivery.VehicleMonitoringDelivery[0]?.ErrorCondition.Description
        )
  )

// A 2xx in XML is S3's NoSuchKey passed along by the gateway. Anything else in XML goes on as
// it came, rebuilt from the text already read.
const passedAlong = (
  ok: HttpClientResponse.HttpClientResponse
): Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  HttpClientError.HttpClientError | FeedNotFound
> =>
  ok.text.pipe(
    Effect.flatMap((body) =>
      Effect.flatMap(s3Error(body), (error) =>
        Option.isSome(error) && missingKey.has(error.value.code)
          ? Effect.fail(new FeedNotFound({ url: ok.request.url, ...error.value }))
          : Effect.succeed(
              HttpClientResponse.fromWeb(
                ok.request,
                new Response(body, { status: ok.status, headers: ok.headers })
              )
            )
      )
    )
  )

const filterStatusOk = (
  response: HttpClientResponse.HttpClientResponse
): Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError> =>
  HttpClientResponse.matchStatus(response, {
    "2xx": (ok) => Effect.succeed(ok),
    orElse: (failed) =>
      failed.text.pipe(
        Effect.orElseSucceed(() => ""),
        Effect.flatMap((body) =>
          Effect.fail(
            statusCodeError(
              failed,
              Option.getOrElse(sentence(body), () => "non 2xx status code")
            )
          )
        )
      )
  })

/**
 * The HttpClient in context, failing like `HttpClient.filterStatusOk`, but a
 * refusal's description is the MTA's sentence when it sent one, such as
 * "API key required.".
 */
export const okClient = Effect.map(
  HttpClient.HttpClient,
  HttpClient.transformResponse(Effect.flatMap(filterStatusOk))
)

/**
 * `okClient` for the MTA's API gateway, where S3's `NoSuchKey` passed along
 * with a 200 fails with `FeedNotFound`.
 */
export const gatewayClient = Effect.map(
  okClient,
  HttpClient.transformResponse((response) =>
    Effect.filterOrElse(response, (ok) => !isXml(ok), passedAlong)
  )
)
