/**
 * How patient the CLI is with providers. `Http.live` reads each setting once,
 * when it is built; a test provides other values.
 */
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"

/** How long one request may wait for response headers before it counts as a network failure. */
export const AttemptTimeout = Context.Reference<Duration.Duration>(
  "@nyc-transit-kit/cli/Policy/AttemptTimeout",
  { defaultValue: () => Duration.seconds(30) }
)

/** Requests after the first, for any mix of network failures and 408, 429 or 5xx answers. */
export const Retries = Context.Reference<number>("@nyc-transit-kit/cli/Policy/Retries", {
  defaultValue: () => 2
})

/** The longest `Retry-After` the CLI waits for. A longer one ends the retries at once. */
export const RetryAfterCeiling = Context.Reference<Duration.Duration>(
  "@nyc-transit-kit/cli/Policy/RetryAfterCeiling",
  { defaultValue: () => Duration.seconds(60) }
)

/** How long all of a call's attempts, and the waits between them, may take together. */
export const Budget = Context.Reference<Duration.Duration>("@nyc-transit-kit/cli/Policy/Budget", {
  defaultValue: () => Duration.minutes(2)
})

/** How long a response body may send nothing before the run fails. */
export const BodyIdleTimeout = Context.Reference<Duration.Duration>(
  "@nyc-transit-kit/cli/Policy/BodyIdleTimeout",
  { defaultValue: () => Duration.seconds(30) }
)
