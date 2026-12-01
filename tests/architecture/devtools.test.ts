import { join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import { readManifest, rootPath, workspaces } from "./helpers"

/** Every module a bundle of `entrypoints` pulls in, from the bundler's own metafile. */
const moduleGraph = async (entrypoints: ReadonlyArray<string>) => {
  const result = await Bun.build({ entrypoints: [...entrypoints], target: "bun", metafile: true })
  if (!result.success || result.metafile === undefined) {
    throw new Error(`bundling failed: ${result.logs.map((log) => log.message).join("\n")}`)
  }
  return Object.keys(result.metafile.inputs)
}

const isDevTools = (path: string) => /\beffect\/(?:dist|src)\/devtools\//.test(path)

describe("DevTools", () => {
  it("stays out of the compiled ntk and of every published module", {
    timeout: 30_000
  }, async () => {
    // What ships: every export and bin of every workspace. build:cli compiles dist/ntk from
    // apps/cli/src/bin.ts, so its module graph is the binary's.
    const targets = await Promise.all(
      workspaces.map(async (workspace) => {
        const manifest = await readManifest(workspace.path)
        return [...Object.values(manifest.exports ?? {}), ...Object.values(manifest.bin ?? {})].map(
          (target) => join(workspace.path, target)
        )
      })
    )
    const entrypoints = [...new Set(targets.flat())]
    expect(entrypoints).toContain(join(rootPath, "apps", "cli", "src", "bin.ts"))
    expect((await moduleGraph(entrypoints)).filter(isDevTools)).toEqual([])
  })

  it("is in the graph of the dev entry, so the check above can see it", async () => {
    const graph = await moduleGraph([join(rootPath, "apps", "cli", "scripts", "dev.ts")])
    expect(graph.filter(isDevTools)).not.toEqual([])
  })
})
