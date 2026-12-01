import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { describe, expect, it } from "@effect/vitest"
import * as GtfsRealtime from "@nyc-transit-kit/mta/GtfsRealtime"
import * as MtaSamples from "@nyc-transit-kit/mta/testing/Samples"
import * as TestMta from "@nyc-transit-kit/mta/testing/TestMta"
import * as NycOpenDataSamples from "@nyc-transit-kit/nyc-open-data/testing/Samples"
import * as Soda3Samples from "@nyc-transit-kit/soda3/testing/Samples"
import * as TestHttpClient from "@nyc-transit-kit/soda3/testing/TestHttpClient"
import * as TestSoda3 from "@nyc-transit-kit/soda3/testing/TestSoda3"
import * as Cause from "effect/Cause"
import * as ConfigProvider from "effect/ConfigProvider"
import * as DateTime from "effect/DateTime"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Random from "effect/Random"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import * as Sink from "effect/Sink"
import * as Stdio from "effect/Stdio"
import * as TestClock from "effect/testing/TestClock"
import * as TestConsole from "effect/testing/TestConsole"
import * as BuildInfo from "../src/BuildInfo"
import * as Cli from "../src/Cli"
import { Envelope, schemaVersion } from "../src/Envelope"
import * as Output from "../src/Output"
import * as Policy from "../src/Policy"

interface Ran {
  readonly exit: Exit.Exit<unknown, unknown>
  readonly stdout: string
  readonly logs: ReadonlyArray<unknown>
  readonly errors: ReadonlyArray<unknown>
}

const decoder = new TextDecoder()

/**
 * One run of the real CLI. The test owns stdout, the Console, the environment
 * and the network; files and everything else are Bun's.
 */
const ntk = (args: ReadonlyArray<string>, env: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const stdout = yield* Ref.make("")
    const stdio = Stdio.layerTest({
      args: Effect.succeed(args),
      stdout: () =>
        // biome-ignore lint/suspicious/useIterableCallbackReturn: Sink.forEach runs the Effect each chunk returns.
        Sink.forEach((chunk: string | Uint8Array) =>
          Ref.update(
            stdout,
            (text) => text + (typeof chunk === "string" ? chunk : decoder.decode(chunk))
          )
        )
    })
    const exit = yield* Effect.exit(Effect.provide(Cli.run(args), stdio))
    const ran: Ran = {
      exit,
      stdout: yield* Ref.get(stdout),
      logs: yield* TestConsole.logLines,
      errors: yield* TestConsole.errorLines
    }
    return ran
  }).pipe(
    Effect.provide(
      Layer.mergeAll(TestConsole.layer, ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
    )
  )

// Jitter scales each backoff by 0.8 to 1.2. Pinned at the middle, every delay is exact.
const exactJitter = Layer.succeed(Random.Random, {
  nextDoubleUnsafe: () => 0.5,
  nextIntUnsafe: () => 0
})

/** The network a test allows. By default there is none: any request is a defect. */
const world = (network = TestHttpClient.layer()) =>
  Layer.mergeAll(network, BunServices.layer, BunCrypto.layerDigest, exactJitter)

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.fromJsonString(Envelope))
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

/** The run's one envelope. Anything else on stdout fails the test. */
const envelope = (ran: Ran) => {
  const lines = ran.stdout.split("\n").filter((line) => line !== "")
  expect(lines).toHaveLength(1)
  return decodeEnvelope(lines[0])
}

const dataOf = (result: Envelope) => (result.ok ? result.data : undefined)

const token = ["--app-token", "test-token"]
const speeds = ["--domain", "data.cityofnewyork.us", "--dataset", "i4gi-tjb9"]
const select = ["--select", "* LIMIT 2"]
const sir = ["--feed", "staten-island-railway"]
const sirUrl = GtfsRealtime.feeds["staten-island-railway"].url
/** SODA3 with DOT Traffic Speeds, `--dataset i4gi-tjb9`, holding `rows`. */
const speedsWith = (rows: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
  TestSoda3.layer({ datasets: { "i4gi-tjb9": rows } })
/** The MTA, serving the Staten Island Railway feed. */
const sirFeed = TestMta.layer({
  gtfsRealtime: { "staten-island-railway": MtaSamples.statenIslandRailwayFeed }
})

/** Yields until the network has seen `count` requests. */
const requestsReach = Effect.fnUntraced(function* (count: number) {
  for (let turn = 0; turn < 10_000; turn++) {
    if ((yield* TestHttpClient.requests).length >= count) return
    yield* Effect.yieldNow
  }
  return yield* Effect.die(`the CLI never sent request ${count}`)
})

/**
 * One run while the clock moves a second at a time. A body read and a staged
 * file wait on promises and real I/O that TestClock cannot see, so each step
 * also lets a few real milliseconds pass; otherwise, on a slow machine, the
 * clock could run out before the read starts its timer.
 */
const ntkWhileTimePasses = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const run = yield* Effect.forkChild(ntk(args))
  for (let second = 0; second < 600 && run.pollUnsafe() === undefined; second++) {
    yield* TestClock.withLive(Effect.sleep("5 millis"))
    yield* TestClock.adjust("1 second")
  }
  if (run.pollUnsafe() === undefined) {
    return yield* Effect.die("the CLI was still running after ten minutes")
  }
  return yield* Fiber.join(run)
})

const unavailable = (): TestHttpClient.Fault => ({
  _tag: "Respond",
  response: new Response(null, { status: 503 })
})

/** An answer whose body sends `start`, then nothing, and never ends. */
const stallsAfter = (start: string): TestHttpClient.Fault => ({
  _tag: "Respond",
  response: new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(start))
      }
    })
  )
})

describe("version and help", () => {
  it.effect("--version prints the version", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--version"])
      expect(ran.logs).toEqual([`ntk ${BuildInfo.version}`])
      expect(ran.stdout).toBe("")
      expect(Exit.isSuccess(ran.exit)).toBe(true)
    }).pipe(Effect.provide(world()))
  )

  it.effect("--version --json answers with an envelope stamped by the clock", () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe("2026-11-01T12:00:00Z")
      yield* TestClock.setTime(DateTime.toEpochMillis(now))
      const result = yield* envelope(yield* ntk(["--json", "--version"]))
      expect(result).toMatchObject({
        ok: true,
        data: {
          binary: "ntk",
          version: BuildInfo.version,
          schemaVersion,
          commit: "unknown",
          buildTarget: "source"
        },
        meta: { apiFamily: "cli", schemaVersion }
      })
      expect(DateTime.formatIso(result.meta.generatedAt)).toBe("2026-11-01T12:00:00.000Z")
    }).pipe(Effect.provide(world()))
  )

  it.effect("--help prints readable help", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--help"])
      const help = ran.logs.join("\n")
      for (const word of [
        "socrata",
        "catalog",
        "mta",
        "nyc-open-data",
        "nyc-dot",
        "--json",
        "--dry-run"
      ]) {
        expect(help).toContain(word)
      }
      expect(help).not.toContain("--wizard")
      expect(help).not.toContain("--completions")
      expect(ran.stdout).toBe("")
    }).pipe(Effect.provide(world()))
  )

  it.effect("with --json, help arrives inside the envelope", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["mta", "gtfs-rt", "probe", "--help", "--json"])
      expect(yield* envelope(ran)).toMatchObject({
        ok: true,
        data: { help: expect.stringContaining("ntk mta gtfs-rt probe") },
        meta: { apiFamily: "mta" }
      })
      expect(ran.logs).toEqual([])
    }).pipe(Effect.provide(world()))
  )
})

describe("built-in flags", () => {
  it.effect.each([{ flag: ["--wizard"] }, { flag: ["--completions", "bash"] }])(
    "$flag is not a flag of ntk",
    ({ flag }) =>
      Effect.gen(function* () {
        const ran = yield* ntk(["--json", ...flag])
        expect(yield* envelope(ran)).toMatchObject({
          ok: false,
          error: { code: "unknown-option", message: expect.stringContaining(flag[0] ?? "") }
        })
      }).pipe(Effect.provide(world()))
  )

  it.effect("completions --shell prints a script that installs itself the ntk way", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["completions", "--shell", "bash"])
      const script = ran.logs.join("\n")
      expect(script).toContain("ntk completions --shell bash >> ~/.bashrc")
      expect(script).not.toContain("--completions")
      for (const word of ["socrata", "nyc-dot", "range-probe", "--app-token"]) {
        expect(script).toContain(word)
      }
      const json = yield* envelope(yield* ntk(["--json", "completions", "--shell", "fish"]))
      expect(json).toMatchObject({ ok: true, data: expect.stringContaining("complete -c ntk") })
    }).pipe(Effect.provide(world()))
  )

  it.effect("--log-level is still accepted", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "--log-level", "debug", "nyc-dot", "dataset", "list"])
      expect(yield* envelope(ran)).toMatchObject({ ok: true })
    }).pipe(Effect.provide(world()))
  )
})

describe("--json spellings", () => {
  const list = ["nyc-dot", "dataset", "list"]
  // `run` finds JSON mode by looking for a bare `--json` in argv, before effect/cli parses.
  // The parser also reads `--json=true` and `--json false`, and there the two disagree:
  // `--json=true` answers in readable text, and `--json false` with an envelope.
  it.effect.each([
    { args: ["--json", ...list], answer: "envelope" },
    { args: [...list, "--json"], answer: "envelope" },
    { args: ["nyc-dot", "--json", "dataset", "list"], answer: "envelope" },
    { args: ["--json", "false", ...list], answer: "envelope" },
    { args: ["--json=true", ...list], answer: "text" },
    { args: ["--no-json", ...list], answer: "text" },
    { args: ["--json", "--no-json", ...list], answer: "invalid-option" }
  ])("$args answers with $answer", ({ args, answer }) =>
    Effect.gen(function* () {
      const ran = yield* ntk(args)
      if (answer === "text") {
        expect(ran.stdout).toBe("")
        expect(ran.logs.join("\n")).toContain('\n  "datasets": [')
        return
      }
      const result = yield* envelope(ran)
      expect(result).toMatchObject(
        answer === "envelope"
          ? { ok: true, data: { datasets: expect.any(Array) } }
          : { ok: false, error: { code: answer } }
      )
      expect(ran.logs).toEqual([])
    }).pipe(Effect.provide(world()))
  )
})

describe("errors", () => {
  it.effect("a missing token is one missing-option envelope and nothing else", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "socrata", "query", ...speeds, ...select])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: {
          code: "missing-option",
          message: "Missing required flag: --app-token, or set SOCRATA_APP_TOKEN"
        },
        meta: { apiFamily: "socrata" }
      })
      expect(Exit.isFailure(ran.exit)).toBe(true)
      expect([...ran.logs, ...ran.errors]).toEqual([])
    }).pipe(Effect.provide(world()))
  )

  it.effect.each([
    { args: ["definitely-not"], code: "unknown-command", apiFamily: "cli" },
    { args: [], code: "missing-command", apiFamily: "cli" },
    {
      args: ["nyc-dot", "dataset", "query", "--name", "unknown", ...select, ...token],
      code: "invalid-option",
      apiFamily: "nyc-dot"
    },
    {
      args: ["nyc-open-data", "catalog", "search", "--query", "speeds", "--limit", "0"],
      code: "invalid-option",
      apiFamily: "nyc-open-data"
    },
    {
      args: ["socrata", "range-probe", ...speeds, "--range-end=-1", ...token],
      code: "invalid-option",
      apiFamily: "socrata"
    }
  ])("$args fails with $code, before any request", ({ args, code, apiFamily }) =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", ...args])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code },
        meta: { apiFamily }
      })
      expect(Exit.isFailure(ran.exit)).toBe(true)
    }).pipe(Effect.provide(world()))
  )

  it.effect("a query needs --select, since SODA3 would send every row of SELECT *", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "socrata", "query", ...speeds, ...token])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code: "missing-option", message: expect.stringContaining("--select") },
        meta: { apiFamily: "socrata" }
      })
      expect(yield* TestHttpClient.requests).toHaveLength(0)
    }).pipe(Effect.provide(world(speedsWith(NycOpenDataSamples.trafficSpeedRows))))
  )

  it.effect("Socrata's refusal of a token carries Socrata's sentence", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "socrata", "query", ...speeds, ...select, ...token])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code: "socrata-error", message: "Invalid app_token specified" }
      })
      expect([ran.stdout, ...ran.errors].join("\n")).not.toContain("test-token")
    }).pipe(
      Effect.provide(
        world(
          TestHttpClient.layer(TestSoda3.handler(), () =>
            Response.json(Soda3Samples.invalidAppToken, { status: 403 })
          )
        )
      )
    )
  )

  it.effect("an envelope with a code outside the table does not decode", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "definitely-not"])
      const line = ran.stdout.trim()
      expect(yield* envelope(ran)).toMatchObject({ error: { code: "unknown-command" } })
      const renamed = line.replace('"code":"unknown-command"', '"code":"no-such-command"')
      expect(renamed).not.toBe(line)
      const decoded = yield* Effect.exit(decodeEnvelope(renamed))
      expect(Exit.isFailure(decoded)).toBe(true)
    }).pipe(Effect.provide(world()))
  )

  it.effect("a row that breaks its schema is located by a JSON Pointer", () =>
    Effect.gen(function* () {
      const ran = yield* ntk([
        "--json",
        "mta",
        "elevator-escalator",
        "--feed",
        "elevator-escalator-equipment"
      ])
      const result = yield* envelope(ran)
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: "unexpected-response",
          issues: [{ path: "/1/equipmentno", message: "Missing key" }]
        },
        meta: { apiFamily: "mta" }
      })
      // `message` keeps the text it had before `issues` existed.
      expect(result.ok ? undefined : result.error.message).toBe(
        'Missing key\n  at [1]["equipmentno"]'
      )
    }).pipe(
      Effect.provide(
        world(
          // An outage row, second, in the equipment feed.
          TestMta.layer({
            elevatorEscalator: {
              "elevator-escalator-equipment": [
                ...MtaSamples.elevatorEquipmentRows,
                MtaSamples.elevatorOutageRows[0]
              ]
            }
          })
        )
      )
    )
  )

  it.effect("a command that dies still writes one envelope, and its log goes to stderr", () =>
    Effect.gen(function* () {
      // With no network, the request dies with UnhandledRequest: a defect, not a failure.
      const ran = yield* ntk(["--json", "mta", "gtfs-rt", "probe", ...sir])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code: "internal-error", message: `No handler answered GET ${sirUrl}` },
        meta: { apiFamily: "mta" }
      })
      expect(ran.logs).toEqual([])
      expect(ran.errors.join("\n")).toContain("UnhandledRequest")
      // Already reported, so runMain logs nothing after the envelope, and the run exits 1.
      const failure = Exit.isFailure(ran.exit) ? Cause.squash(ran.exit.cause) : undefined
      expect(failure).toBeInstanceOf(Output.Reported)
    }).pipe(Effect.provide(world()))
  )

  it.effect("without --json a failure is one line on stderr", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["socrata", "query", ...speeds, ...select, ...token])
      expect(ran.errors).toEqual([
        `ntk: ${Soda3Samples.authenticationRequired.message} (socrata-error)`
      ])
      expect(ran.logs).toEqual([])
      expect(ran.stdout).toBe("")
      expect(Exit.isFailure(ran.exit)).toBe(true)
    }).pipe(
      Effect.provide(
        world(
          TestHttpClient.layer(() =>
            Response.json(Soda3Samples.authenticationRequired, { status: 403 })
          )
        )
      )
    )
  )
})

describe("queries", () => {
  it.effect("rows come back in the envelope and --select becomes the query", () =>
    Effect.gen(function* () {
      const ran = yield* ntk([
        "--json",
        "nyc-dot",
        "dataset",
        "query",
        "--name",
        "traffic-speeds",
        "--select",
        "speed LIMIT 2",
        ...token
      ])
      expect(yield* envelope(ran)).toMatchObject({
        ok: true,
        data: { rows: NycOpenDataSamples.trafficSpeedRows },
        meta: { apiFamily: "nyc-dot" }
      })
      const [request] = yield* TestHttpClient.requests
      expect(request?.url.href).toBe(
        "https://data.cityofnewyork.us/api/v3/views/i4gi-tjb9/query.json"
      )
      expect(request?.headers["x-app-token"]).toBe("test-token")
      // Socrata collects no traces, so none are propagated.
      expect(request?.headers.traceparent).toBeUndefined()
      expect(request?.body).toEqual({ query: "SELECT speed LIMIT 2" })
    }).pipe(Effect.provide(world(speedsWith(NycOpenDataSamples.trafficSpeedRows))))
  )

  it.effect("the token can come from SOCRATA_APP_TOKEN", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "socrata", "query", ...speeds, ...select], {
        SOCRATA_APP_TOKEN: "env-token"
      })
      expect(yield* envelope(ran)).toMatchObject({ ok: true, data: { rows: [] } })
      const [request] = yield* TestHttpClient.requests
      expect(request?.headers["x-app-token"]).toBe("env-token")
    }).pipe(Effect.provide(world(speedsWith([]))))
  )
})

describe("exports", () => {
  const csv = TestHttpClient.layer(
    TestSoda3.handler(),
    () =>
      new Response(NycOpenDataSamples.trafficSpeedCsv, {
        headers: { "content-type": "text/csv" }
      })
  )

  it.effect("export writes the CSV SODA3 sends, with or without --format csv", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const bytes = new TextEncoder().encode(NycOpenDataSamples.trafficSpeedCsv).byteLength
      // 0.2 scripts pass --format csv; it is also the default.
      for (const format of [[], ["--format", "csv"]]) {
        const output = path.join(directory, `speeds-${format.length}.csv`)
        const ran = yield* ntk([
          "--json",
          "socrata",
          "export",
          ...speeds,
          ...format,
          "--output",
          output,
          ...token
        ])
        expect(yield* envelope(ran)).toMatchObject({ ok: true, data: { path: output, bytes } })
        expect(yield* fs.readFileString(output)).toBe(NycOpenDataSamples.trafficSpeedCsv)
      }
      const requests = yield* TestHttpClient.requests
      expect(requests.map((request) => request.url.pathname)).toEqual([
        "/api/v3/views/i4gi-tjb9/export.csv",
        "/api/v3/views/i4gi-tjb9/export.csv"
      ])
    }).pipe(Effect.provide(world(csv)))
  )

  it.effect.each(["json", "geojson"])(
    "--format %s is refused before anything is sent, since SODA3 answers it with a 406",
    (format) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = yield* fs.makeTempDirectoryScoped()
        const ran = yield* ntk([
          "--json",
          "socrata",
          "export",
          ...speeds,
          "--format",
          format,
          "--output",
          path.join(directory, `speeds.${format}`),
          ...token
        ])
        expect(yield* envelope(ran)).toMatchObject({
          ok: false,
          error: { code: "invalid-option", message: expect.stringContaining("--format") }
        })
        expect(yield* TestHttpClient.requests).toHaveLength(0)
        expect(yield* fs.readDirectory(directory)).toEqual([])
      }).pipe(Effect.provide(world(csv)))
  )
})

describe("--dry-run", () => {
  it.effect("shows the request with the token redacted, and sends nothing", () =>
    Effect.gen(function* () {
      const ran = yield* ntk([
        "--json",
        "--dry-run",
        "socrata",
        "query",
        ...speeds,
        ...select,
        "--app-token",
        "secret-token"
      ])
      expect(yield* TestHttpClient.requests).toHaveLength(0)
      expect(ran.stdout).not.toContain("secret-token")
      expect(yield* envelope(ran)).toMatchObject({
        ok: true,
        data: {
          dryRun: true,
          requests: [
            {
              method: "POST",
              url: "https://data.cityofnewyork.us/api/v3/views/i4gi-tjb9/query.json",
              headers: { "x-app-token": "<redacted>" },
              body: { query: "SELECT * LIMIT 2" }
            }
          ]
        }
      })
    }).pipe(Effect.provide(world()))
  )

  it.effect("touches no file, so even a missing directory shows the request", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const ran = yield* ntk([
        "--json",
        "--dry-run",
        "mta",
        "gtfs-static",
        "fetch",
        "--feed",
        "staten-island-bus",
        "--output",
        path.join(directory, "missing", "si.zip")
      ])
      expect(yield* envelope(ran)).toMatchObject({
        ok: true,
        data: {
          requests: [{ method: "GET", url: "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_si.zip" }]
        }
      })
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }).pipe(Effect.provide(world()))
  )
})

describe("MTA realtime", () => {
  it.effect("probe counts what the feed holds; decode prints the feed itself", () =>
    Effect.gen(function* () {
      const probe = yield* envelope(yield* ntk(["--json", "mta", "gtfs-rt", "probe", ...sir]))
      expect(dataOf(probe)).toMatchObject({
        feed: "staten-island-railway",
        url: sirUrl,
        bytes: MtaSamples.statenIslandRailwayFeed.byteLength,
        entities: 3,
        tripUpdates: 2,
        vehicles: 1,
        alerts: 0
      })
      const decode = yield* envelope(yield* ntk(["--json", "mta", "gtfs-rt", "decode", ...sir]))
      expect(dataOf(decode)).toMatchObject({ message: { header: { gtfsRealtimeVersion: "1.0" } } })
      expect(dataOf(decode)).not.toHaveProperty("entities")
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("--url fetches a mirror instead of the feed's own URL", () =>
    Effect.gen(function* () {
      yield* ntk([
        "--json",
        "mta",
        "gtfs-rt",
        "probe",
        ...sir,
        "--url",
        "https://mirror.example/si"
      ])
      const requests = yield* TestHttpClient.requests
      expect(requests.map((request) => request.url.href)).toEqual(["https://mirror.example/si"])
    }).pipe(
      Effect.provide(
        world(TestHttpClient.layer(() => new Response(MtaSamples.statenIslandRailwayFeed)))
      )
    )
  )

  it.effect("capture writes the bytes and a manifest, and nothing else", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const output = path.join(directory, "sir.pb")
      const manifestOutput = path.join(directory, "sir.json")
      const ran = yield* ntk([
        "--json",
        "mta",
        "gtfs-rt",
        "capture",
        ...sir,
        "--output",
        output,
        "--manifest-output",
        manifestOutput
      ])
      expect(yield* envelope(ran)).toMatchObject({ ok: true, data: { output, manifestOutput } })
      // Bun's FileSystem reads into a Buffer; compare the bytes alone.
      expect(new Uint8Array(yield* fs.readFile(output))).toEqual(MtaSamples.statenIslandRailwayFeed)
      const manifest = yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(GtfsRealtime.CaptureManifest)
      )(yield* fs.readFileString(manifestOutput))
      expect(manifest.sha256).toBe(
        new Bun.CryptoHasher("sha256").update(MtaSamples.statenIslandRailwayFeed).digest("hex")
      )
      expect((yield* fs.readDirectory(directory)).sort()).toEqual(["sir.json", "sir.pb"])
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("a download that breaks midway leaves no file behind", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const ran = yield* ntk([
        "--json",
        "mta",
        "gtfs-static",
        "fetch",
        "--feed",
        "staten-island-bus",
        "--output",
        path.join(directory, "si.zip")
      ])
      expect(yield* envelope(ran)).toMatchObject({ ok: false })
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }).pipe(
      Effect.provide(
        world(
          TestHttpClient.layer(
            () =>
              new Response(
                new ReadableStream({
                  start(controller) {
                    controller.enqueue(MtaSamples.gtfsStaticZipStart)
                    controller.error(new TypeError("connection reset"))
                  }
                })
              )
          )
        )
      )
    )
  )
})

describe("retries", () => {
  it.effect("a transient failure is retried after a backoff", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext({
        _tag: "Respond",
        response: new Response(null, { status: 503 })
      })
      const run = yield* Effect.forkChild(ntk(["--json", "mta", "gtfs-rt", "probe", ...sir]))
      yield* requestsReach(1)
      yield* TestClock.adjust("249 millis")
      expect(yield* TestHttpClient.requests).toHaveLength(1)
      yield* TestClock.adjust("1 millis")
      const ran = yield* Fiber.join(run)
      expect(yield* envelope(ran)).toMatchObject({ ok: true, data: { entities: 3 } })
      expect(yield* TestHttpClient.requests).toHaveLength(2)
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("Retry-After holds the retry back for as long as it asks", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext({
        _tag: "Respond",
        response: new Response(null, { status: 429, headers: { "retry-after": "30" } })
      })
      const run = yield* Effect.forkChild(ntk(["--json", "mta", "gtfs-rt", "probe", ...sir]))
      yield* requestsReach(1)
      yield* TestClock.adjust("29 seconds")
      expect(yield* TestHttpClient.requests).toHaveLength(1)
      yield* TestClock.adjust("1 second")
      const ran = yield* Fiber.join(run)
      expect(yield* envelope(ran)).toMatchObject({ ok: true })
      expect(yield* TestHttpClient.requests).toHaveLength(2)
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("gives up after two retries with the last status", () =>
    Effect.gen(function* () {
      const run = yield* Effect.forkChild(ntk(["--json", "mta", "gtfs-rt", "probe", ...sir]))
      yield* requestsReach(1)
      yield* TestClock.adjust("250 millis")
      yield* requestsReach(2)
      yield* TestClock.adjust("500 millis")
      const ran = yield* Fiber.join(run)
      expect(yield* envelope(ran)).toMatchObject({ ok: false, error: { code: "http-status" } })
      expect(yield* TestHttpClient.requests).toHaveLength(3)
    }).pipe(Effect.provide(world(TestHttpClient.layer(() => new Response(null, { status: 503 })))))
  )

  it.effect("a mix of transient failures sends three requests, and Socrata reads the last", () =>
    Effect.gen(function* () {
      const disconnect: TestHttpClient.Fault = { _tag: "Disconnect" }
      yield* TestHttpClient.failNext(
        unavailable(),
        disconnect,
        unavailable(),
        disconnect,
        unavailable(),
        disconnect
      )
      const run = yield* Effect.forkChild(
        ntk(["--json", "socrata", "query", ...speeds, ...select, ...token])
      )
      yield* requestsReach(1)
      yield* TestClock.adjust("10 seconds")
      expect(yield* envelope(yield* Fiber.join(run))).toMatchObject({
        ok: false,
        error: { code: "socrata-error", message: "Socrata answered HTTP 503" }
      })
      expect(yield* TestHttpClient.requests).toHaveLength(3)
    }).pipe(Effect.provide(world()))
  )

  it.effect("a Retry-After over a minute ends the retries at once", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext({
        _tag: "Respond",
        response: new Response(null, { status: 429, headers: { "retry-after": "61" } })
      })
      // The clock never moves: the run fails without waiting.
      const ran = yield* ntk(["--json", "mta", "gtfs-rt", "probe", ...sir])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code: "http-status", message: expect.stringContaining("429") }
      })
      expect(yield* TestHttpClient.requests).toHaveLength(1)
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("an attempt that gets no answer in 30 seconds is retried", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext({ _tag: "Stall" })
      const run = yield* Effect.forkChild(ntk(["--json", "mta", "gtfs-rt", "probe", ...sir]))
      yield* requestsReach(1)
      yield* TestClock.adjust("29999 millis")
      expect(yield* TestHttpClient.requests).toHaveLength(1)
      // The attempt times out at 30 s and the retry follows the 250 ms backoff.
      yield* TestClock.adjust("251 millis")
      yield* requestsReach(2)
      expect(yield* envelope(yield* Fiber.join(run))).toMatchObject({ ok: true })
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("all attempts share one budget", () =>
    Effect.gen(function* () {
      yield* TestHttpClient.failNext({ _tag: "Stall" }, { _tag: "Stall" })
      const run = yield* Effect.forkChild(
        ntk(["--json", "mta", "gtfs-rt", "probe", ...sir]).pipe(
          Effect.provideService(Policy.Budget, Duration.seconds(45))
        )
      )
      yield* requestsReach(1)
      // Without the budget, the third attempt would answer at 60.75 s.
      yield* TestClock.adjust("2 minutes")
      expect(yield* envelope(yield* Fiber.join(run))).toMatchObject({
        ok: false,
        error: { code: "network-error", message: expect.stringContaining("45s") }
      })
      expect(yield* TestHttpClient.requests).toHaveLength(2)
    }).pipe(Effect.provide(world(sirFeed)))
  )

  it.effect("a missing feed is not retried", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "mta", "gtfs-rt", "probe", ...sir])
      expect(yield* envelope(ran)).toMatchObject({ ok: false, error: { code: "http-status" } })
      expect(yield* TestHttpClient.requests).toHaveLength(1)
    }).pipe(
      Effect.provide(
        world(
          TestHttpClient.layer(() => Response.json(MtaSamples.mtaGatewayForbidden, { status: 403 }))
        )
      )
    )
  )
})

describe("stalled bodies", () => {
  const silence = "the response body sent nothing for 30s"

  it.effect("a query whose body stops sending fails after 30 seconds", () =>
    Effect.gen(function* () {
      const rows = yield* encodeJson(NycOpenDataSamples.trafficSpeedRows)
      yield* TestHttpClient.failNext(stallsAfter(rows.slice(0, rows.length / 2)))
      const ran = yield* ntkWhileTimePasses([
        "--json",
        "socrata",
        "query",
        ...speeds,
        ...select,
        ...token
      ])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code: "network-error", message: expect.stringContaining(silence) }
      })
    }).pipe(Effect.provide(world()))
  )

  it.effect("an export whose body stops sending fails and publishes no file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const csv = NycOpenDataSamples.trafficSpeedCsv
      yield* TestHttpClient.failNext(stallsAfter(csv.slice(0, csv.length / 2)))
      const ran = yield* ntkWhileTimePasses([
        "--json",
        "socrata",
        "export",
        ...speeds,
        "--output",
        path.join(directory, "speeds.csv"),
        ...token
      ])
      expect(yield* envelope(ran)).toMatchObject({
        ok: false,
        error: { code: "network-error", message: expect.stringContaining(silence) }
      })
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }).pipe(Effect.provide(world()))
  )
})

describe("dataset commands", () => {
  // Discovery lists DOT Traffic Speeds, i4gi-tjb9.
  const catalog = TestSoda3.layer({ catalog: Soda3Samples.catalogSearchResponse.results })

  it.effect("list needs no network", () =>
    Effect.gen(function* () {
      expect(yield* envelope(yield* ntk(["--json", "nyc-dot", "dataset", "list"]))).toMatchObject({
        ok: true,
        data: {
          datasets: [
            { name: "bus-lanes-local-streets", id: "ycrg-ses3" },
            { name: "traffic-speeds", id: "i4gi-tjb9", timestampColumn: "data_as_of" },
            { name: "traffic-volume-counts", id: "btm5-ppia", timestampColumn: "date" }
          ]
        }
      })
    }).pipe(Effect.provide(world()))
  )

  it.effect("info shows the columns Discovery lists", () =>
    Effect.gen(function* () {
      const ran = yield* ntk(["--json", "nyc-dot", "dataset", "info", "--name", "traffic-speeds"])
      expect(dataOf(yield* envelope(ran))).toMatchObject({
        id: "i4gi-tjb9",
        name: "DOT Traffic Speeds",
        columns: expect.arrayContaining([expect.objectContaining({ field: "data_as_of" })])
      })
    }).pipe(Effect.provide(world(catalog)))
  )

  it.effect("NYC Open Data catalog search stays on its own domain", () =>
    Effect.gen(function* () {
      yield* ntk(["--json", "nyc-open-data", "catalog", "search", "--query", "speeds"])
      const [request] = yield* TestHttpClient.requests
      expect(request?.url.searchParams.get("domains")).toBe("data.cityofnewyork.us")
      expect(request?.url.searchParams.get("q")).toBe("speeds")
    }).pipe(Effect.provide(world(catalog)))
  )
})
