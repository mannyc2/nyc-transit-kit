import { dirname, join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import {
  allowedExperimentalModules,
  allowedUnstableModules,
  codeFiles,
  display,
  rootPath,
  type Workspace,
  workspaces
} from "./helpers"

/** What a file imports from a package: `from "x"`, `import "x"` and `import("x")`. */
const packageImportsOf = async (file: string) =>
  [...(await Bun.file(file).text()).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"'.][^"']*)["']/g)]
    .map(([, specifier]) => specifier ?? "")
    .filter((specifier) => /^(?:effect|@effect|@nyc-transit-kit)\//.test(specifier))

/**
 * The `@stability` tag of the module a specifier names, from its module doc in the source of
 * the copy the workspace resolves: `effect/http/HttpClient` is `src/http/HttpClient.ts`, and a
 * family such as `effect/http` is its `index.ts`. Our own modules are stable unless tagged.
 */
const stabilityOf = async (workspace: Workspace, specifier: string) => {
  const [, name = "", path = ""] = /^((?:@[^/]+\/)?[^/]+)\/(.+)$/.exec(specifier) ?? []
  const own = name.startsWith("@nyc-transit-kit/")
  const src = own
    ? join(rootPath, "packages", name.slice("@nyc-transit-kit/".length), "src")
    : join(dirname(Bun.resolveSync(`${name}/package.json`, workspace.path)), "src")
  for (const candidate of [`${path}.ts`, `${path}/index.ts`]) {
    const file = Bun.file(join(src, candidate))
    if (await file.exists()) {
      const doc = (await file.text())
        .replace(/^(?:\/\/\/[^\n]*\n|\s)*/, "")
        .match(/^\/\*\*[\s\S]*?\*\//)
      return doc?.[0].match(/^ \* @stability (\w+)$/m)?.[1] ?? (own ? "stable" : "untagged")
    }
  }
  return "unresolved"
}

const covers = (entry: string, specifier: string) =>
  specifier === entry || specifier.startsWith(`${entry}/`)

/** The list that admits each tag besides stable, by the name the failures give. */
const lists = {
  unstable: { name: "allowedUnstableModules", modules: allowedUnstableModules },
  experimental: { name: "allowedExperimentalModules", modules: allowedExperimentalModules }
} as const

const isListed = (stability: string): stability is keyof typeof lists => stability in lists

describe("Effect stability", () => {
  it("holds each workspace to its own lists of unstable and experimental modules", async () => {
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const used = new Set<string>()
      for (const { name, modules } of Object.values(lists)) {
        if (modules[workspace.name] === undefined) {
          offenders.push(`${workspace.name}: no list in ${name}`)
        }
      }
      for (const file of await codeFiles(workspace, ["src"])) {
        for (const specifier of await packageImportsOf(file)) {
          const stability = await stabilityOf(workspace, specifier)
          if (stability === "stable") continue
          if (!isListed(stability)) {
            offenders.push(
              `${display(file)}: imports ${specifier}, @stability ${stability}; published code takes only stable and listed modules`
            )
            continue
          }
          const { name, modules } = lists[stability]
          const entry = modules[workspace.name]?.find((candidate) => covers(candidate, specifier))
          if (entry === undefined) {
            offenders.push(
              `${display(file)}: imports ${specifier}, @stability ${stability}; add it to ${workspace.name} in ${name}`
            )
          } else {
            used.add(`${stability} ${entry}`)
          }
        }
      }
      for (const [stability, { name, modules }] of Object.entries(lists)) {
        for (const entry of modules[workspace.name] ?? []) {
          if (!used.has(`${stability} ${entry}`)) {
            offenders.push(`${workspace.name}: ${name} lists ${entry}, which nothing imports`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
