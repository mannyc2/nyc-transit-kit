import { describe, expect, it } from "@effect/vitest"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import {
  FloatingTimestamp,
  floatingIn,
  NumberText,
  SocrataDatasetId,
  SocrataDomain
} from "../src/Socrata"

describe("NumberText", () => {
  const decode = Schema.decodeUnknownEffect(NumberText)

  it.effect("reads SODA3's numeric text", () =>
    Effect.gen(function* () {
      expect(yield* decode("58.4")).toBe(58.4)
      expect(yield* decode("-0")).toBe(-0)
      expect(yield* decode("1e3")).toBe(1000)
    })
  )

  it.effect("refuses blank and padded cells instead of reading them as numbers", () =>
    Effect.gen(function* () {
      for (const cell of ["", " ", " 5", "5 ", "1e400"]) {
        const error = yield* Effect.flip(decode(cell))
        expect(error._tag).toBe("SchemaError")
      }
    })
  )

  it.effect.prop(
    "writes every finite number as text that reads back as it",
    [Schema.Finite],
    ([n]) =>
      Schema.encodeEffect(NumberText)(n).pipe(
        Effect.flatMap(decode),
        Effect.map((back) => Object.is(back, n))
      )
  )

  it.prop("refuses padded text for every number", [Schema.Finite], ([n]) => {
    expect(Schema.is(Schema.toEncoded(NumberText))(` ${n}`)).toBe(false)
  })
})

describe("SocrataDomain", () => {
  const isDomain = Schema.is(SocrataDomain)

  it("takes domain names", () => {
    for (const domain of [
      "data.cityofnewyork.us",
      "data.ny.gov",
      "localhost",
      `${"a".repeat(63)}.us`
    ]) {
      expect(isDomain(domain)).toBe(true)
    }
  })

  it("refuses IP addresses, empty labels, edge hyphens and labels over 63 characters", () => {
    const refused = [
      "169.254.169.254",
      "data.ny.0x7f",
      "a..b",
      ".data.ny.gov",
      "data.ny.gov.",
      "-data.ny.gov",
      "data-.ny.gov",
      `${"a".repeat(64)}.us`,
      `${"a.".repeat(126)}us`,
      "https://data.ny.gov",
      "data.ny.gov/api"
    ]
    expect(refused.filter(isDomain)).toEqual([])
  })
})

describe("JSON Schema", () => {
  it("carries the pattern of each checked string", () => {
    for (const schema of [SocrataDomain, SocrataDatasetId, FloatingTimestamp]) {
      expect(Schema.toJsonSchemaDocument(schema).schema).toHaveProperty("pattern")
    }
  })
})

describe("floatingIn", () => {
  const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")
  const NewYorkTime = floatingIn(newYork)
  const decode = Schema.decodeUnknownEffect(NewYorkTime)
  const encode = Schema.encodeEffect(NewYorkTime)

  it.effect("reads wall time in the zone", () =>
    Effect.gen(function* () {
      const zoned = yield* decode("2026-10-26T23:02:06.000")
      expect(DateTime.formatIso(zoned)).toBe("2026-10-27T03:02:06.000Z")
      expect(yield* encode(zoned)).toBe("2026-10-26T23:02:06.000")
    })
  )

  it.effect("takes the earlier instant in the hour repeated when clocks go back", () =>
    Effect.gen(function* () {
      const zoned = yield* decode("2026-11-01T01:30:00.000")
      expect(DateTime.formatIso(zoned)).toBe("2026-11-01T05:30:00.000Z")
      // The later 01:30, an hour on, writes the same wall time.
      const later = DateTime.makeZonedUnsafe(Date.UTC(2026, 10, 1, 6, 30), { timeZone: newYork })
      expect(yield* encode(later)).toBe("2026-11-01T01:30:00.000")
    })
  )

  it.effect("moves a time skipped when clocks go forward on by the gap", () =>
    Effect.gen(function* () {
      const zoned = yield* decode("2026-03-08T02:30:00.000")
      expect(DateTime.formatIso(zoned)).toBe("2026-03-08T07:30:00.000Z")
      expect(yield* encode(zoned)).toBe("2026-03-08T03:30:00.000")
    })
  )

  it.effect("refuses a date or hour that does not exist", () =>
    Effect.gen(function* () {
      for (const text of ["2026-02-30T00:00:00.000", "2026-10-26T24:00:00.000"]) {
        const error = yield* Effect.flip(decode(text))
        expect(error.message).toBe("Expected a wall time in America/New_York")
      }
    })
  )

  // 1900 to 2100, around the years of Socrata's data.
  const Instant = Schema.Int.check(
    Schema.isBetween({ minimum: Date.UTC(1900, 0, 1), maximum: Date.UTC(2100, 0, 1) })
  )

  it.effect.prop("writes wall text that reads back to the same wall text", [Instant], ([millis]) =>
    Effect.gen(function* () {
      const text = yield* encode(DateTime.makeZonedUnsafe(millis, { timeZone: newYork }))
      expect(yield* encode(yield* decode(text))).toBe(text)
    })
  )
})
