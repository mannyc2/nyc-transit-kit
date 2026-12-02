/**
 * The MTA's refusals, with the MTA's own sentence kept.
 */
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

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

const filterStatusOk = (response: HttpClientResponse.HttpClientResponse) =>
  HttpClientResponse.matchStatus(response, {
    "2xx": (ok) => Effect.succeed(ok),
    orElse: (failed) =>
      failed.text.pipe(
        Effect.orElseSucceed(() => ""),
        Effect.flatMap((body) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.StatusCodeError({
                request: failed.request,
                response: failed,
                description: Option.getOrElse(sentence(body), () => "non 2xx status code")
              })
            })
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
