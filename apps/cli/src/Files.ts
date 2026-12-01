/**
 * Downloads that land whole or not at all.
 */
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Sink from "effect/Sink"
import * as Stream from "effect/Stream"

export interface FileOutput<E, R> {
  readonly path: string
  readonly content: Stream.Stream<Uint8Array, E, R>
}

/**
 * Writes each output, and the manifest after them, in two phases.
 *
 * Staging streams every output into a new `.ntk-*` directory beside its
 * destination, one per run and directory, so two runs never share a file and
 * each rename stays on one filesystem. A failure while staging touches no
 * destination. The directories go when `writeFiles` ends, however it ends,
 * though a killed process can leave one behind.
 *
 * Publishing removes the old manifest, renames each output over its
 * destination, keeping the old file's mode, and publishes the manifest last.
 * A failure while publishing can leave some outputs new and no manifest, but
 * never an old manifest beside new data.
 */
export const writeFiles = Effect.fn("Files.writeFiles")(function* <E, R>(
  outputs: ReadonlyArray<FileOutput<E, R>>,
  options: { readonly manifest?: FileOutput<E, R> | undefined } = {}
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const staging = new Map<string, string>()

  const stage = Effect.fnUntraced(function* (output: FileOutput<E, R>, index: number) {
    const directory = path.dirname(output.path)
    const stagingDirectory =
      staging.get(directory) ?? (yield* fs.makeTempDirectoryScoped({ directory, prefix: ".ntk-" }))
    staging.set(directory, stagingDirectory)
    // Named by position, so two outputs with one name cannot collide.
    const staged = path.join(stagingDirectory, String(index))
    yield* Stream.run(output.content, fs.sink(staged))
    const info = yield* fs.stat(staged)
    return { path: output.path, staged, bytes: Number(info.size) }
  })

  const modeOf = (destination: string) =>
    fs.stat(destination).pipe(
      Effect.map((info) => info.mode & 0o7777),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined)
    )

  const publish = Effect.fnUntraced(function* (
    file: { readonly path: string; readonly staged: string },
    mode: number | undefined
  ) {
    if (mode !== undefined) {
      yield* fs.chmod(file.staged, mode)
    }
    yield* fs.rename(file.staged, file.path)
  })

  const data = yield* Effect.forEach(outputs, stage, { concurrency: 1 })
  const manifest =
    options.manifest === undefined ? undefined : yield* stage(options.manifest, outputs.length)

  const manifestMode = manifest === undefined ? undefined : yield* modeOf(manifest.path)
  if (manifest !== undefined) {
    yield* fs.remove(manifest.path, { force: true })
  }
  for (const file of data) {
    yield* publish(file, yield* modeOf(file.path))
  }
  if (manifest !== undefined) {
    yield* publish(manifest, manifestMode)
  }
  const written = manifest === undefined ? data : [...data, manifest]
  return written.map(({ path, bytes }) => ({ path, bytes }))
}, Effect.scoped)

/**
 * `--dry-run`: a FileSystem that writes nothing. Each output still drains its
 * stream, so the request behind it reaches the recording HttpClient.
 */
export const dryRun = FileSystem.layerNoop({
  sink: () => Sink.drain,
  makeTempDirectoryScoped: () => Effect.succeed("")
})

export const textFile = (path: string, text: string): FileOutput<never, never> => ({
  path,
  content: Stream.encodeText(Stream.make(text))
})
