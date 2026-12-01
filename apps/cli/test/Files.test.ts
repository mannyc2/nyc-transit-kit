import * as BunServices from "@effect/platform-bun/BunServices"
import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as PlatformError from "effect/PlatformError"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { textFile, writeFiles } from "../src/Files"

class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}

/** A scoped temporary directory on the real Bun FileSystem, and a path in it. */
const directory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()
  return { fs, root, at: (name: string) => path.join(root, name) }
})

/** Bun's FileSystem, except that a rename onto `target` fails. */
const renameFailsOnto = (target: string) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(
      FileSystem.FileSystem,
      (fs): FileSystem.FileSystem => ({
        ...fs,
        rename: (from, to) =>
          to === target
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "rename",
                  pathOrDescriptor: to
                })
              )
            : fs.rename(from, to)
      })
    )
  )

describe("writeFiles", () => {
  it.effect("writes each output, then the manifest, and leaves nothing else", () =>
    Effect.gen(function* () {
      const { fs, root, at } = yield* directory
      const written = yield* writeFiles([textFile(at("rows.csv"), "a,b\n")], {
        manifest: textFile(at("rows.json"), "{}\n")
      })
      expect(written).toEqual([
        { path: at("rows.csv"), bytes: 4 },
        { path: at("rows.json"), bytes: 3 }
      ])
      expect(yield* fs.readFileString(at("rows.csv"))).toBe("a,b\n")
      expect((yield* fs.readDirectory(root)).sort()).toEqual(["rows.csv", "rows.json"])
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("a replaced file keeps its mode", () =>
    Effect.gen(function* () {
      const { fs, at } = yield* directory
      yield* fs.writeFileString(at("rows.csv"), "old\n")
      yield* fs.chmod(at("rows.csv"), 0o600)
      yield* writeFiles([textFile(at("rows.csv"), "new\n")])
      expect(yield* fs.readFileString(at("rows.csv"))).toBe("new\n")
      expect((yield* fs.stat(at("rows.csv"))).mode & 0o777).toBe(0o600)
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("a stream that fails leaves every old file, even ones staged before it", () =>
    Effect.gen(function* () {
      const { fs, root, at } = yield* directory
      yield* fs.writeFileString(at("first.csv"), "old first\n")
      yield* fs.writeFileString(at("second.csv"), "old second\n")
      const error = yield* Effect.flip(
        writeFiles([
          textFile(at("first.csv"), "new first\n"),
          { path: at("second.csv"), content: Stream.fail(new Broken()) }
        ])
      )
      expect(error).toBeInstanceOf(Broken)
      expect(yield* fs.readFileString(at("first.csv"))).toBe("old first\n")
      expect(yield* fs.readFileString(at("second.csv"))).toBe("old second\n")
      expect((yield* fs.readDirectory(root)).sort()).toEqual(["first.csv", "second.csv"])
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("a manifest that fails to publish leaves no manifest, never the old one", () =>
    Effect.gen(function* () {
      const { fs, root, at } = yield* directory
      yield* fs.writeFileString(at("sir.pb"), "old feed")
      yield* fs.writeFileString(at("sir.json"), "old manifest\n")
      yield* Effect.flip(
        writeFiles([textFile(at("sir.pb"), "new feed")], {
          manifest: textFile(at("sir.json"), "new manifest\n")
        }).pipe(Effect.provide(renameFailsOnto(at("sir.json"))))
      )
      // The new feed is published; the old manifest, which describes the old feed, is gone.
      expect(yield* fs.readFileString(at("sir.pb"))).toBe("new feed")
      expect(yield* fs.readDirectory(root)).toEqual(["sir.pb"])
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("two runs writing one file at once each land whole", () =>
    Effect.gen(function* () {
      const { fs, root, at } = yield* directory
      const encoder = new TextEncoder()
      const run = (letter: string) =>
        writeFiles([
          {
            path: at("rows.csv"),
            content: Stream.fromIterable(
              Array.from({ length: 4 }, () => encoder.encode(letter.repeat(4096)))
            )
          }
        ])
      yield* Effect.all([run("a"), run("b")], { concurrency: "unbounded" })
      expect(["a".repeat(16384), "b".repeat(16384)]).toContain(
        yield* fs.readFileString(at("rows.csv"))
      )
      expect(yield* fs.readDirectory(root)).toEqual(["rows.csv"])
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("a destination that is a directory fails and leaves no staging behind", () =>
    Effect.gen(function* () {
      const { fs, root, at } = yield* directory
      yield* fs.makeDirectory(at("rows.csv"))
      const error = yield* Effect.flip(writeFiles([textFile(at("rows.csv"), "a,b\n")]))
      expect(error._tag).toBe("PlatformError")
      expect(yield* fs.readDirectory(root)).toEqual(["rows.csv"])
      expect(yield* fs.readDirectory(at("rows.csv"))).toEqual([])
    }).pipe(Effect.provide(BunServices.layer))
  )
})
