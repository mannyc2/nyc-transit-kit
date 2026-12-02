/**
 * An `HttpClient` for tests: the real client pipeline, answered by handlers
 * instead of a network. It records every request and keeps a queue of faults
 * the test asks for, so a test runs the real client code against real samples.
 *
 * @stability unstable
 * @since 0.4.0
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Headers from "effect/http/Headers"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import type * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"

/** A request as the client sent it. `body` is parsed JSON, or text, or undefined without one. */
export interface SentRequest {
  readonly method: HttpClientRequest.HttpClientRequest["method"]
  readonly url: URL
  readonly headers: Headers.Headers
  readonly body: unknown
}

/**
 * Answers a request with a web `Response`, or an Effect of one. A handler
 * returns `undefined` to leave the request to the next handler.
 */
export type Handler = (
  request: SentRequest
) => Response | undefined | Effect.Effect<Response | undefined>

/**
 * What the next request gets in place of a handler's answer:
 *
 * - `Respond` answers with `response`, such as a 503, or a 429 with Retry-After.
 * - `Disconnect` fails with a `TransportError`, as a dropped connection does.
 * - `Stall` never answers, so the caller's own time limit fires once the
 *   TestClock passes it.
 */
export type Fault =
  | { readonly _tag: "Respond"; readonly response: Response }
  | { readonly _tag: "Disconnect" }
  | { readonly _tag: "Stall" }

/** No handler answered. That is a bug in the test, so the request dies and is never retried. */
export class UnhandledRequest extends Schema.TaggedError<UnhandledRequest>()("UnhandledRequest", {
  method: Schema.String,
  url: Schema.String
}) {
  override get message() {
    return `No handler answered ${this.method} ${this.url}`
  }
}

/** A fake, or the live provider, broke a rule of a kit's `conformance` suite. */
export class ConformanceFailure extends Schema.TaggedError<ConformanceFailure>()(
  "ConformanceFailure",
  { rule: Schema.String, expected: Schema.String, actual: Schema.String }
) {
  override get message() {
    return `${this.rule}: expected ${this.expected}, got ${this.actual}`
  }
}

/** The requests sent so far, oldest first, and the faults queued for the next ones. */
export class TestHttpClient extends Context.Service<
  TestHttpClient,
  {
    readonly requests: Ref.Ref<ReadonlyArray<SentRequest>>
    readonly faults: Ref.Ref<ReadonlyArray<Fault>>
  }
>()("@nyc-transit-kit/soda3/testing/TestHttpClient") {}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const bodyOf = (request: HttpClientRequest.HttpClientRequest): unknown => {
  if (request.body._tag !== "Uint8Array") {
    return undefined
  }
  const text = new TextDecoder().decode(request.body.body)
  return Option.getOrElse(decodeJson(text), () => text)
}

const answer = Effect.fnUntraced(function* (
  handlers: ReadonlyArray<Handler>,
  request: SentRequest
) {
  for (const handler of handlers) {
    const answered = handler(request)
    const response = Effect.isEffect(answered) ? yield* answered : answered
    if (response !== undefined) {
      return response
    }
  }
  return yield* Effect.die(new UnhandledRequest({ method: request.method, url: request.url.href }))
})

/**
 * An `HttpClient` answered by `handlers`, where the first to answer wins, and
 * the `TestHttpClient` that records it. With no handlers, any request dies.
 */
export const layer = (
  ...handlers: ReadonlyArray<Handler>
): Layer.Layer<HttpClient.HttpClient | TestHttpClient> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const state = TestHttpClient.of({
        requests: yield* Ref.make<ReadonlyArray<SentRequest>>([]),
        faults: yield* Ref.make<ReadonlyArray<Fault>>([])
      })
      const client = HttpClient.make(
        Effect.fnUntraced(function* (request, url) {
          const sent: SentRequest = {
            method: request.method,
            url,
            headers: request.headers,
            body: bodyOf(request)
          }
          yield* Ref.update(state.requests, (requests) => [...requests, sent])
          const fault = yield* Ref.modify(state.faults, ([next, ...rest]) => [next, rest])
          switch (fault?._tag) {
            case "Respond":
              return HttpClientResponse.fromWeb(request, fault.response)
            case "Disconnect":
              return yield* new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  request,
                  description: "TestHttpClient: a Disconnect fault"
                })
              })
            case "Stall":
              return yield* Effect.never
            case undefined:
              return HttpClientResponse.fromWeb(request, yield* answer(handlers, sent))
          }
        })
      )
      return Context.make(TestHttpClient, state).pipe(Context.add(HttpClient.HttpClient, client))
    })
  )

/** The requests sent so far, oldest first. */
export const requests: Effect.Effect<
  ReadonlyArray<SentRequest>,
  never,
  TestHttpClient
> = TestHttpClient.use((client) => Ref.get(client.requests))

/** Queues faults for the next requests, one fault per request, in order. */
export const failNext = Effect.fn("TestHttpClient.failNext")(function* (
  ...faults: ReadonlyArray<Fault>
) {
  const client = yield* TestHttpClient
  yield* Ref.update(client.faults, (queued) => [...queued, ...faults])
})
