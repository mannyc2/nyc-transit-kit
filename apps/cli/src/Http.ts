/**
 * The HttpClient every command runs with: the caller's client under the CLI's
 * `Policy`, or, with `--dry-run`, one that records requests and sends none.
 */
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Headers from "effect/http/Headers"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as UrlParams from "effect/http/UrlParams"
import * as Layer from "effect/Layer"
import * as Metric from "effect/Metric"
import * as Option from "effect/Option"
import * as Ref from "effect/Ref"
import * as Result from "effect/Result"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Policy from "./Policy"

// Socrata and the MTA collect no traces, so requests go without b3 and traceparent headers.
const untraced = Layer.succeed(HttpClient.TracerPropagationEnabled, false)

// retryTransient retries transient answers and transient errors in two nested loops, each with
// its own count. As errors, transient answers share one loop and one count with the rest.
const failTransientResponses = HttpClient.transformResponse(
  Effect.flatMap((response: HttpClientResponse.HttpClientResponse) =>
    HttpClientResponse.filterStatus(response, () => !HttpClient.isTransientResponse(response))
  )
)

// The client underneath fails on no status, so a StatusCodeError here is a transient answer the
// retries gave up on. It goes back to the library, which reads the provider's body as before.
const restoreTransientResponses = HttpClient.transformResponse(
  (effect: Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>) =>
    effect.pipe(
      Effect.catchReason("HttpClientError", "StatusCodeError", (reason) =>
        Effect.succeed(reason.response)
      )
    )
)

const retryAfter = (error: HttpClientError.HttpClientError, now: number) => {
  const header = error.response?.headers["retry-after"]
  const parsed = header === undefined ? undefined : Headers.parseRetryAfter(header)
  return parsed !== undefined && Result.isSuccess(parsed)
    ? Headers.retryAfterDelay(parsed.success, now)
    : undefined
}

// retryTransient waits at least as long as Retry-After asks. A Retry-After past the ceiling ends
// the retries instead, so the run fails at once with the provider's answer.
const backoff = (ceiling: Duration.Duration) =>
  Schedule.exponential("250 millis").pipe(
    Schedule.jittered,
    Schedule.setInputType<HttpClientError.HttpClientError>(),
    Schedule.while(({ input, now }) => {
      const delay = retryAfter(input, now)
      return delay === undefined || Duration.isLessThanOrEqualTo(delay, ceiling)
    })
  )

// HttpClient.timeout stops at the response headers, and the libraries read bodies themselves.
// So each body is rebuilt around a stream that fails, never just ends, after `idle` of silence.
const withIdleBody = (idle: Duration.Duration) =>
  HttpClient.transformResponse(
    Effect.flatMap((response: HttpClientResponse.HttpClientResponse) => {
      const web = Option.getOrUndefined(HttpClientResponse.toWeb(response))
      if (web === undefined || web.body === null) {
        return Effect.succeed(response)
      }
      const body = response.stream.pipe(
        Stream.timeoutOrElse({
          duration: idle,
          orElse: () =>
            Stream.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  request: response.request,
                  description: `the response body sent nothing for ${Duration.format(idle)}`
                })
              })
            )
        })
      )
      return Effect.map(Stream.toReadableStreamEffect(body), (stream) =>
        HttpClientResponse.fromWeb(
          response.request,
          new Response(stream, {
            status: web.status,
            statusText: web.statusText,
            headers: web.headers
          })
        )
      )
    })
  )

/** Requests ntk sent, each attempt once, by method, host, and status or error type. */
const requestCount = Metric.counter("ntk_http_requests", {
  description: "HTTP requests ntk sent, retries included",
  incremental: true
})

/** Time from sending a request to its response headers, or to its failure, by method and host. */
const requestDuration = Metric.timer("ntk_http_request_duration", {
  description: "Time to an HTTP response's headers"
})

// OpenTelemetry's names for the attributes.
const withMetrics = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
  HttpClient.transform(client, (effect, request) => {
    const target = {
      "http.request.method": request.method,
      "server.address": Option.match(HttpClientRequest.toUrl(request), {
        onNone: () => "unknown",
        onSome: (url) => url.host
      })
    }
    return effect.pipe(
      Effect.trackDuration(Metric.withAttributes(requestDuration, target)),
      Effect.onExit((exit) =>
        Metric.update(
          Metric.withAttributes(requestCount, {
            ...target,
            ...(Exit.isSuccess(exit)
              ? { "http.response.status_code": String(exit.value.status) }
              : {
                  "error.type": Option.match(Exit.findErrorOption(exit), {
                    onNone: () => "interrupted",
                    onSome: (error) => error.reason._tag
                  })
                })
          }),
          1
        )
      )
    )
  })

/**
 * The provided HttpClient under the CLI's `Policy`. Each attempt gets 30 s to
 * answer. Transient failures (network, 408, 429, 5xx) are retried twice, so at
 * most three requests go out, after a jittered exponential backoff from 250 ms
 * that waits as long as a `Retry-After` of up to 60 s asks. All of it fits in
 * 2 minutes, and a body that sends nothing for 30 s fails. Each attempt
 * updates `requestCount` and `requestDuration`, which go out over OTLP when
 * `OTEL_METRICS_EXPORTER` asks for them. The libraries never retry, time out
 * or record metrics on their own.
 */
export const live = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    const attempt = yield* Policy.AttemptTimeout
    const retries = yield* Policy.Retries
    const ceiling = yield* Policy.RetryAfterCeiling
    const budget = yield* Policy.Budget
    const idle = yield* Policy.BodyIdleTimeout
    return client.pipe(
      HttpClient.timeout(attempt),
      withMetrics,
      failTransientResponses,
      HttpClient.retryTransient({
        retryOn: "errors-only",
        schedule: backoff(ceiling),
        times: retries
      }),
      restoreTransientResponses,
      HttpClient.timeout(budget),
      withIdleBody(idle)
    )
  })
).pipe(Layer.merge(untraced))

export interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, unknown>>
  readonly body?: unknown
}

export class DryRun extends Context.Service<DryRun, Ref.Ref<ReadonlyArray<RecordedRequest>>>()(
  "@nyc-transit-kit/cli/Http/DryRun"
) {}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

// The URL arrives with its query parameters unwrapped. Those the request holds as Redacted, such
// as Bus Time's key, are redacted along with the names UrlParams.CurrentRedactedNames lists. The
// headers redact themselves when printed, by the printing fiber's Headers.CurrentRedactedNames.
const record = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  redactedNames: ReadonlyArray<string | RegExp>
): RecordedRequest => {
  const secrets = request.urlParams.params
    .filter(([, value]) => typeof value !== "string")
    .map(([name]) => name)
  const recorded = {
    method: request.method,
    url: UrlParams.redactUrl(url.href, [...redactedNames, ...secrets]),
    headers: request.headers
  }
  if (request.body._tag !== "Uint8Array") {
    return recorded
  }
  const text = new TextDecoder().decode(request.body.body)
  return { ...recorded, body: Option.getOrElse(decodeJson(text), () => text) }
}

/** `--dry-run`: records each request into `DryRun` and fails it, so nothing is sent. */
export const dryRun = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(DryRun, (recorded) =>
    HttpClient.make(
      Effect.fnUntraced(function* (request, url) {
        const redactedNames = yield* UrlParams.CurrentRedactedNames
        yield* Ref.update(recorded, (requests) => [
          ...requests,
          record(request, url, redactedNames)
        ])
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description: "--dry-run" })
        })
      })
    )
  )
).pipe(Layer.merge(untraced))
