import { describe, expect, it } from "@effect/vitest"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as TestClock from "effect/testing/TestClock"
import * as Samples from "../../src/testing/Samples"
import * as TestHttpClient from "../../src/testing/TestHttpClient"

const send = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClient.HttpClient.use((client) => client.execute(request))

const textOf = (url: string) => Effect.flatMap(HttpClient.get(url), (response) => response.text)

describe("layer", () => {
  it.effect("answers with the handler and records what was sent", () =>
    Effect.gen(function* () {
      const response = yield* send(
        HttpClientRequest.post("https://example.test/rows?limit=2").pipe(
          HttpClientRequest.setHeader("x-app-token", "token"),
          HttpClientRequest.bodyJsonUnsafe({ query: "SELECT *" })
        )
      )
      expect(yield* response.json).toEqual(Samples.catalogSearchResponse)
      yield* send(HttpClientRequest.get("https://example.test/feed"))
      const [post, get] = yield* TestHttpClient.requests
      expect(post).toMatchObject({ method: "POST", body: { query: "SELECT *" } })
      expect(post?.url.searchParams.get("limit")).toBe("2")
      expect(post?.headers["x-app-token"]).toBe("token")
      expect(get).toMatchObject({ method: "GET", body: undefined })
    }).pipe(
      Effect.provide(TestHttpClient.layer(() => Response.json(Samples.catalogSearchResponse)))
    )
  )

  it.effect("keeps a body that is not JSON as text", () =>
    Effect.gen(function* () {
      yield* send(
        HttpClientRequest.post("https://example.test/").pipe(HttpClientRequest.bodyText("not json"))
      )
      const [request] = yield* TestHttpClient.requests
      expect(request?.body).toBe("not json")
    }).pipe(Effect.provide(TestHttpClient.layer(() => new Response(null))))
  )

  it.effect("a handler may answer with an Effect", () =>
    Effect.gen(function* () {
      const response = yield* send(HttpClientRequest.get("https://example.test/"))
      expect(response.status).toBe(204)
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(() => Effect.succeed(new Response(null, { status: 204 })))
      )
    )
  )

  it.effect("the first handler to answer wins; one that returns undefined passes", () =>
    Effect.gen(function* () {
      expect(yield* textOf("https://example.test/first")).toBe("first")
      expect(yield* textOf("https://example.test/second")).toBe("second")
    }).pipe(
      Effect.provide(
        TestHttpClient.layer(
          (request) => (request.url.pathname === "/first" ? new Response("first") : undefined),
          () => Effect.undefined,
          () => new Response("second"),
          () => new Response("never reached")
        )
      )
    )
  )

  it.effect("a request no handler answers dies with UnhandledRequest, so it is not retried", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        HttpClient.get("https://example.test/unknown").pipe(Effect.retry({ times: 2 }))
      )
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
      const defect = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
      expect(defect).toBeInstanceOf(TestHttpClient.UnhandledRequest)
      expect(defect).toMatchObject({ method: "GET", url: "https://example.test/unknown" })
      expect(yield* TestHttpClient.requests).toHaveLength(1)
    }).pipe(Effect.provide(TestHttpClient.layer(() => undefined)))
  )
})

describe("failNext", () => {
  const ok = TestHttpClient.layer(() => new Response("ok"))

  it.effect("faults answer the next requests in order, then the handlers answer again", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext(
        { _tag: "Respond", response: new Response(null, { status: 503 }) },
        { _tag: "Disconnect" }
      )
      expect((yield* HttpClient.get("https://example.test/")).status).toBe(503)
      const error = yield* Effect.flip(HttpClient.get("https://example.test/"))
      expect(error.reason._tag).toBe("TransportError")
      expect(yield* textOf("https://example.test/")).toBe("ok")
      // Every request is recorded, faulted or not.
      expect(yield* TestHttpClient.requests).toHaveLength(3)
    }).pipe(Effect.provide(ok))
  )

  it.effect("Stall never answers, so a timeout fires once the TestClock passes it", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext({ _tag: "Stall" })
      const fiber = yield* Effect.forkChild(
        HttpClient.get("https://example.test/").pipe(Effect.timeout("1 second"))
      )
      yield* TestClock.adjust("999 millis")
      expect(fiber.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 millis")
      const error = yield* Effect.flip(Fiber.join(fiber))
      expect(Cause.isTimeoutError(error)).toBe(true)
      expect(yield* TestHttpClient.requests).toHaveLength(1)
    }).pipe(Effect.provide(ok))
  )
})
