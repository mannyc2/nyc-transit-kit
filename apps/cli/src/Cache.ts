/**
 * Discovery metadata kept for an hour in the user's cache directory,
 * `$XDG_CACHE_HOME/ntk` or `~/.cache/ntk`, so an agent that runs `info` before
 * each query asks Discovery once. Only successes are kept. Any cache error is
 * a miss, and with no cache directory, as when HOME is unset, `info` runs
 * uncached: the cache never fails a command. The libraries stay stateless.
 */
import * as Discovery from "@nyc-transit-kit/soda3/Discovery"
import type { DatasetRef } from "@nyc-transit-kit/soda3/Socrata"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as KeyValueStore from "effect/persistence/KeyValueStore"
import * as Persistable from "effect/persistence/Persistable"
import * as Persistence from "effect/persistence/Persistence"
import * as UserDirectories from "effect/persistence/UserDirectories"

/** The cache's directory, under the user's cache directory. */
const appName = "ntk"

/** How long Discovery's answer is kept. */
export const timeToLive = "1 hour"

class MetadataKey extends Persistable.Class<{
  payload: { readonly domain: string; readonly datasetId: string }
}>()("DiscoveryMetadata", {
  primaryKey: (ref) => `${ref.domain}/${ref.datasetId}`,
  success: Discovery.CatalogResult
}) {}

export class Cache extends Context.Service<
  Cache,
  {
    /** `Discovery.metadata`, from the cache unless `refresh`; a fresh answer is kept either way. */
    readonly metadata: (
      ref: DatasetRef,
      options?: { readonly refresh?: boolean }
    ) => ReturnType<typeof Discovery.metadata>
  }
>()("@nyc-transit-kit/cli/Cache") {}

/** No cache: every lookup asks Discovery. */
const layerDisabled = Layer.succeed(Cache, Cache.of({ metadata: Discovery.metadata }))

const directory = Effect.flatMap(UserDirectories.UserDirectories, (dirs) => dirs.cache(appName))

/** Entries in `$XDG_CACHE_HOME/ntk`, or no cache when that cannot be opened. */
export const layer = Layer.effect(
  Cache,
  Effect.gen(function* () {
    const persistence = yield* Persistence.Persistence
    const store = yield* persistence.make({
      storeId: "discovery-metadata",
      timeToLive: () => timeToLive
    })
    return Cache.of({
      metadata: Effect.fnUntraced(function* (ref, options) {
        const key = new MetadataKey({ domain: ref.domain, datasetId: ref.datasetId })
        // An unreadable entry, or one an older ntk wrote, is a miss.
        const hit = options?.refresh
          ? undefined
          : yield* store.get(key).pipe(Effect.orElseSucceed(() => undefined))
        if (hit !== undefined && Exit.isSuccess(hit)) {
          return hit.value
        }
        const result = yield* Discovery.metadata(ref)
        yield* Effect.ignore(store.set(key, Exit.succeed(result)))
        return result
      })
    })
  })
).pipe(
  Layer.provide(Persistence.layerKvs),
  Layer.provide(Layer.unwrap(Effect.map(directory, KeyValueStore.layerFileSystem))),
  Layer.provide(UserDirectories.layer),
  Layer.catch(() => layerDisabled)
)

/** Removes the cache directory. Returns it, or null when no cache directory resolves. */
export const clear = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const resolved = yield* directory.pipe(
    Effect.provide(UserDirectories.layer),
    Effect.orElseSucceed(() => null)
  )
  if (resolved !== null) {
    yield* fs.remove(resolved, { recursive: true, force: true })
  }
  return resolved
}).pipe(Effect.withSpan("Cache.clear"))
