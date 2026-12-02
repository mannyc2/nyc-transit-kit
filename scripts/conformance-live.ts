// Runs every test kit's `conformance` rules against the live providers through the real
// HttpClient, and prints one line per rule. The Socrata rules need an app token in
// SOCRATA_APP_TOKEN; without one they are skipped with a warning. The MTA rules need no key.
// The nightly workflow runs it: `bun run scripts/conformance-live.ts`.
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as Cause from "effect/Cause"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Headers from "effect/http/Headers"
import * as HttpClient from "effect/http/HttpClient"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as TestMta from "../packages/mta/src/testing/TestMta"
import * as TestHttpClient from "../packages/soda3/src/testing/TestHttpClient"
import * as TestSoda3 from "../packages/soda3/src/testing/TestSoda3"

// A public NYC dataset, as in the kit's own tests.
const socrata = { domain: "data.cityofnewyork.us", dataset: "i4gi-tjb9" }
// Each rule sends one small request; past this, the provider counts as not answering.
const patience = "30 seconds"

class LiveConformanceFailed extends Schema.TaggedError<LiveConformanceFailed>()(
  "LiveConformanceFailed",
  { failed: Schema.Int, total: Schema.Int }
) {
  override get message() {
    return `${this.failed} of ${this.total} rules failed against the live providers`
  }
}

const print = (verdict: "pass" | "fail" | "skip", kit: string, rule: string, detail?: string) =>
  Console.log(`${verdict}  ${kit.padEnd(9)}  ${rule}${detail === undefined ? "" : `: ${detail}`}`)

// Why a rule did not hold, in one line. A defect gets its line too, so no rule goes unreported.
const why = (error: unknown) =>
  error instanceof TestHttpClient.ConformanceFailure
    ? `expected ${error.expected}, got ${error.actual}`
    : Cause.isTimeoutError(error)
      ? `no answer in ${patience}`
      : error instanceof Error
        ? error.message
        : String(error)

/** Runs one rule and prints its line; succeeds with whether the rule held. */
const check = (kit: string, name: string, rule: TestSoda3.Rule) =>
  rule.pipe(
    Effect.timeout(patience),
    Effect.matchCauseEffect({
      onFailure: (cause) =>
        print("fail", kit, name, why(Cause.squash(cause))).pipe(Effect.as(false)),
      onSuccess: () => print("pass", kit, name).pipe(Effect.as(true))
    })
  )

const program = Effect.gen(function* () {
  // An absent secret reaches a workflow step as an empty string.
  const appToken = Option.filter(
    yield* Config.option(Config.Redacted("SOCRATA_APP_TOKEN")),
    (token) => Redacted.value(token) !== ""
  )
  const suites = [
    {
      kit: "TestSoda3",
      // Without a token the rules are listed, never sent.
      rules: TestSoda3.conformance({
        ...socrata,
        appToken: Option.getOrElse(appToken, () => Redacted.make(""))
      }),
      skip: Option.isNone(appToken)
    },
    { kit: "TestMta", rules: TestMta.conformance(), skip: false }
  ]

  const held = yield* Effect.forEach(
    suites,
    ({ kit, rules, skip }) => {
      const entries = Object.entries(rules)
      return skip
        ? Console.log(
            `::warning title=Live conformance::SOCRATA_APP_TOKEN is not set, so the ${entries.length} ${kit} rules were skipped`
          ).pipe(
            Effect.andThen(
              Effect.forEach(entries, ([name]) => print("skip", kit, name), { concurrency: 1 })
            ),
            Effect.as([])
          )
        : Effect.forEach(entries, ([name, rule]) => check(kit, name, rule), { concurrency: 1 })
    },
    { concurrency: 1 }
  ).pipe(Effect.map((results) => results.flat()))

  const failed = held.filter((ok) => !ok).length
  if (failed > 0) {
    return yield* new LiveConformanceFailed({ failed, total: held.length })
  }
})

program.pipe(
  // Socrata's token travels in this header; keep it out of anything printed.
  Effect.updateService(Headers.CurrentRedactedNames, (names) => [...names, "x-app-token"]),
  // The providers collect no traces, so requests go without b3 and traceparent headers.
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provide(FetchHttpClient.layer),
  BunRuntime.runMain
)
