/**
 * The built binary, run the way a user runs it. Cli.run tests in process never
 * reach BunRuntime.runMain, so exit codes, stdout flushed before exit and SIGINT
 * are tested only here. Needs `bun run build:cli` first.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import * as BunServices from "@effect/platform-bun/BunServices"
import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Base64Url from "effect/encoding/Base64Url"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as ChildProcess from "effect/process/ChildProcess"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { Envelope } from "../src/Envelope"

const binary = new URL("../../../dist/ntk", import.meta.url).pathname
const built = existsSync(binary)

// The child inherits the environment, but not a token, nor a proxy for the local server.
const options = {
  extendEnv: true,
  env: { SOCRATA_APP_TOKEN: undefined, HTTP_PROXY: undefined, http_proxy: undefined }
}

const text = <E>(bytes: Stream.Stream<Uint8Array, E>) => Stream.mkString(Stream.decodeText(bytes))

/** Runs the binary to its end. Scoped, so a failing test kills the child. */
const ntk = Effect.fn("ntk")(function* (args: ReadonlyArray<string>) {
  const handle = yield* ChildProcess.make(binary, args, options)
  const [stdout, exitCode] = yield* Effect.all([text(handle.stdout), handle.exitCode], {
    concurrency: "unbounded"
  })
  return { stdout, exitCode }
}, Effect.scoped)

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.fromJsonString(Envelope))

/** stdout holds exactly one envelope, on one line. */
const onlyEnvelope = (stdout: string) => {
  const lines = stdout.trimEnd().split("\n")
  expect(lines).toHaveLength(1)
  return decodeEnvelope(lines[0])
}

/** A server that starts a download, with these headers, and never finishes it. */
const stalledDownload = (headers: Readonly<Record<string, string>> = {}) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: () =>
          new Response(
            new ReadableStream({ start: (body) => body.enqueue(new Uint8Array(1024)) }),
            { headers: { "content-type": "application/zip", ...headers } }
          )
      })
    ),
    (server) => Effect.promise(() => server.stop(true))
  )

/** True once a download has staged its first bytes in a `.ntk-*` directory. */
const downloadStarted = (fs: FileSystem.FileSystem, directory: string) =>
  fs.readDirectory(directory, { recursive: true }).pipe(
    Effect.map((entries) => entries.find((entry) => /^\.ntk-[^/]+\/[^/]+$/.test(entry))),
    Effect.flatMap((staged) =>
      staged === undefined
        ? Effect.succeed(false)
        : Effect.map(fs.stat(join(directory, staged)), (info) => Number(info.size) > 0)
    )
  )

describe.skipIf(!built)(built ? "dist/ntk" : "dist/ntk (not built: run bun run build:cli)", () => {
  it.live("a success writes exactly one envelope, then exits 0", () =>
    Effect.gen(function* () {
      for (const args of [
        ["--json", "mta", "gtfs-static", "list"],
        ["--help", "--json"]
      ]) {
        const run = yield* ntk(args)
        expect(run.exitCode).toBe(0)
        expect(yield* onlyEnvelope(run.stdout)).toMatchObject({ ok: true })
      }
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.live("a parse error writes exactly one envelope, then exits 1", () =>
    Effect.gen(function* () {
      const run = yield* ntk(["socrata", "query", "--json", "--bogus"])
      expect(run.exitCode).toBe(1)
      expect(yield* onlyEnvelope(run.stdout)).toMatchObject({
        ok: false,
        error: { code: "unknown-option" }
      })
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.live("a missing token writes exactly one envelope, then exits 1", () =>
    Effect.gen(function* () {
      const run = yield* ntk([
        "socrata",
        "query",
        "--json",
        "--domain",
        "data.cityofnewyork.us",
        "--dataset",
        "i4gi-tjb9",
        "--select",
        "*"
      ])
      expect(run.exitCode).toBe(1)
      expect(yield* onlyEnvelope(run.stdout)).toMatchObject({
        ok: false,
        error: { code: "missing-option" }
      })
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.live("an envelope larger than a pipe's buffer reaches stdout whole", () =>
    Effect.gen(function* () {
      // --help --json is about 1 KB; a dry run echoes its query, so a long one makes a large envelope.
      const where = Array.from({ length: 8000 }, (_, index) => `c${index} = 1`).join(" AND ")
      const run = yield* ntk([
        "--json",
        "--dry-run",
        "socrata",
        "query",
        "--domain",
        "data.cityofnewyork.us",
        "--dataset",
        "i4gi-tjb9",
        "--app-token",
        "dry-run",
        "--select",
        `* WHERE ${where}`
      ])
      expect(run.exitCode).toBe(0)
      expect(run.stdout.length).toBeGreaterThan(64 * 1024)
      expect(yield* onlyEnvelope(run.stdout)).toMatchObject({
        ok: true,
        data: { requests: [{ body: { query: `SELECT * WHERE ${where}` } }] }
      })
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.live(
    "SIGINT during a stalled download exits 130, writes no envelope and leaves no staging directory",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const server = yield* stalledDownload()
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "ntk-bin-" })
        const handle = yield* ChildProcess.make(
          binary,
          [
            "--json",
            "mta",
            "gtfs-static",
            "fetch",
            "--feed",
            "subway-regular",
            "--output",
            join(directory, "subway.zip"),
            "--url",
            `http://127.0.0.1:${server.port}/gtfs.zip`
          ],
          options
        )
        const stdout = yield* Effect.forkScoped(text(handle.stdout))
        yield* downloadStarted(fs, directory).pipe(
          Effect.repeat({ until: (started) => started, schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("5 seconds")
        )
        yield* handle.kill({ killSignal: "SIGINT" })
        expect(yield* handle.exitCode).toBe(130)
        expect(yield* Fiber.join(stdout)).toBe("")
        expect(yield* fs.readDirectory(directory)).toEqual([])
      }).pipe(Effect.provide(BunServices.layer)),
    10_000
  )

  it.live(
    "SIGINT during a download that came with an ETag parks what arrived, to resume",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const server = yield* stalledDownload({ etag: '"abc"' })
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "ntk-bin-" })
        const handle = yield* ChildProcess.make(
          binary,
          [
            "--json",
            "mta",
            "gtfs-static",
            "fetch",
            "--feed",
            "subway-regular",
            "--output",
            join(directory, "subway.zip"),
            "--url",
            `http://127.0.0.1:${server.port}/gtfs.zip`
          ],
          options
        )
        yield* downloadStarted(fs, directory).pipe(
          Effect.repeat({ until: (started) => started, schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("5 seconds")
        )
        yield* handle.kill({ killSignal: "SIGINT" })
        expect(yield* handle.exitCode).toBe(130)
        const parked = `.subway.zip.ntk-partial-${Base64Url.encode('"abc"')}`
        expect(yield* fs.readDirectory(directory)).toEqual([parked])
        expect((yield* fs.stat(join(directory, parked))).size).toBe(1024n)
      }).pipe(Effect.provide(BunServices.layer)),
    10_000
  )
})
