import { join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import { readManifest, rootPath, workspaces } from "../architecture/helpers"

// release.config.json is not read: its notes describe a release already published.
const documents = ["*.md", "docs/**/*.md", "{apps,packages}/*/README.md"]

const version = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?`
// A version that follows `effect`, as in `effect@~4.1.7`, or "Effect" in the same clause, as in
// "Effect is 4.1.7" or "`effect` as a peer (`~4.1.7`)". The clause ends at a full stop, a table
// cell or another `name`, so "Effect beta that `ts-release` 0.0.7" names no Effect version.
// @effect/tsgo is tooling, versioned apart.
const mention = new RegExp(
  String.raw`(?:@effect\/(?:platform-bun|platform-node-shared|vitest)|(?<![@/\w-])[Ee]ffect(?![/\w-]))(?:(?!\x60[\w@/-]+\x60)[^.|]){0,60}?(?<![\w.])([~^]?${version})`,
  "g"
)

describe("documented Effect versions", () => {
  it("match the root catalog and the libraries' peer range", async () => {
    const root = await readManifest(rootPath)
    const pinned = root.workspaces?.catalog?.effect ?? "missing"
    const ranges = new Set<string>()
    for (const workspace of workspaces.filter((candidate) => candidate.kind === "package")) {
      ranges.add((await readManifest(workspace.path)).peerDependencies?.effect ?? "missing")
    }
    expect(ranges.size).toBe(1)
    const [range] = ranges
    // tools/release runs on an Effect beta; docs/release.md says which, and why.
    const tooling = (await Bun.file(join(rootPath, "tools/release/bun.lock")).text()).matchAll(
      /"effect@([^"]+)"/g
    )
    const known = new Set([pinned, ...Array.from(tooling, ([, found]) => found)])
    // A line that names one of our own releases, such as a row of the compatibility table, records
    // the Effect that release shipped with.
    const release = new RegExp(String.raw`(?<![\w.@])v?${root.version.split(".")[0]}\.\d+\.\d+\b`)

    const checked: Array<string> = []
    const stale: Array<string> = []
    for (const pattern of documents) {
      for await (const file of new Bun.Glob(pattern).scan(rootPath)) {
        const text = await Bun.file(join(rootPath, file)).text()
        const lines = text.split("\n")
        for (const match of text.matchAll(mention)) {
          const found = match[1] ?? ""
          const index = (match.index ?? 0) + match[0].length - found.length
          const line = text.slice(0, index).split("\n").length
          if (release.test(lines[line - 1] ?? "")) {
            continue
          }
          checked.push(`${file}:${line}`)
          if (/^[~^]/.test(found) ? found !== range : !known.has(found)) {
            stale.push(`${file}:${line}: effect ${found}, not ${pinned} or the peer range ${range}`)
          }
        }
      }
    }
    expect(checked.length).toBeGreaterThan(0)
    expect(stale).toEqual([])
  })
})
