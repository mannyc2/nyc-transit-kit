import { readdir } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import {
  classifyReleaseState,
  type GitHubReleaseState,
  type NpmReleasePackageState
} from "../../scripts/check-release-remote-state"
import { assetPaths } from "../../scripts/release"
import {
  codeFiles,
  dependencyGroups,
  expectedEffectPeerRange,
  expectedEffectToolingVersions,
  expectedEffectVersion,
  expectedRootToolingCatalogVersions,
  isEffectRuntimePackage,
  isEffectToolingPackage,
  readManifest,
  rootPath,
  workspaces
} from "./helpers"

describe("release policy", () => {
  const publishedPackageStates = workspaces.map((workspace) => ({
    packageName: `@nyc-transit-kit/${workspace.name}`,
    state: "published" as const
  }))

  it("runs the Effect language service over the whole workspace", async () => {
    const { scripts } = await readManifest(rootPath)
    // tsconfig.json has comments; TypeScript 7 has no JS API, so Bun reads it as JSONC.
    const tsconfig = Bun.JSONC.parse(await Bun.file(join(rootPath, "tsconfig.json")).text()) as {
      readonly compilerOptions?: { readonly plugins?: ReadonlyArray<{ readonly name?: string }> }
    }
    const plugins = tsconfig.compilerOptions?.plugins ?? []
    const offenders: Array<string> = []

    // The installed effect package, with its AGENTS.md and source, is the API reference.
    if (!scripts?.prepare?.includes("effect-tsgo patch --oxlint")) {
      offenders.push(
        "root prepare script must patch TypeScript and Oxlint with the Effect integration"
      )
    }
    if (!scripts?.check?.includes("bun run check:lint")) {
      offenders.push("root check script must run the Effect Oxlint rules")
    }
    if (!scripts?.["check:lint"]?.includes("effect-tsgo oxlint --type-aware")) {
      offenders.push("check:lint must run type-aware Oxlint with the Effect rules")
    }
    if (!plugins.some((plugin) => plugin.name === "@effect/language-service")) {
      offenders.push("tsconfig.json must enable @effect/language-service")
    }
    expect(offenders).toEqual([])
  })

  it("keeps every workspace and internal dependency on the release version", async () => {
    const { version } = await readManifest(rootPath)
    const offenders: Array<string> = []
    for (const workspace of workspaces) {
      const manifest = await readManifest(workspace.path)
      if (manifest.version !== version) {
        offenders.push(`${workspace.name} version ${manifest.version} must equal ${version}`)
      }
      for (const group of dependencyGroups) {
        for (const [name, range] of Object.entries(manifest[group] ?? {})) {
          if (name.startsWith("@nyc-transit-kit/") && range !== version) {
            offenders.push(`${workspace.name} ${group} ${name}@${range} must equal ${version}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("releases until npm has every package and GitHub every asset", () => {
    const missing = publishedPackageStates.map((entry) => ({ ...entry, state: "missing" as const }))
    const mixed = publishedPackageStates.map((entry, index) => ({
      ...entry,
      state: index === 0 ? ("published" as const) : ("missing" as const)
    }))
    const expectedAssets = assetPaths(
      publishedPackageStates.map((entry) => entry.packageName),
      "1.2.3"
    ).map((path) => basename(path))
    const published = { state: "published" as const, assets: expectedAssets }
    const state = (github: GitHubReleaseState, npmStates: ReadonlyArray<NpmReleasePackageState>) =>
      classifyReleaseState({ github, npmStates, tag: "v1.2.3", expectedAssets })

    expect(state({ state: "missing", assets: [] }, missing)).toMatchObject({
      shouldRelease: true,
      status: "ready"
    })
    expect(state(published, publishedPackageStates)).toMatchObject({
      shouldRelease: false,
      status: "complete"
    })
    // A release that stopped partway is run again, which finishes it.
    expect(state({ ...published, state: "draft" }, publishedPackageStates)).toMatchObject({
      shouldRelease: true,
      status: "partial"
    })
    expect(state({ state: "missing", assets: [] }, mixed)).toMatchObject({
      shouldRelease: true,
      status: "partial"
    })
    expect(
      state({ ...published, assets: expectedAssets.slice(1) }, publishedPackageStates)
    ).toMatchObject({
      shouldRelease: true,
      status: "partial",
      reason: expect.stringContaining("ntk")
    })
  })

  it("releases through the Alchemy stack, between two checks of what npm and GitHub hold", async () => {
    const workflow = await Bun.file(join(rootPath, ".github/workflows/release.yml")).text()
    const { scripts } = await readManifest(rootPath)
    const offenders: Array<string> = []
    const deploy = workflow.indexOf("bun run release:deploy")
    if (!/run: bun run release:remote-state\n/.test(workflow)) {
      offenders.push("the plan job must check what is already released")
    }
    if (deploy === -1 || !workflow.includes("environment: release")) {
      offenders.push("the execute job must deploy the release stack in the release environment")
    }
    if (workflow.indexOf("bun run release:remote-state --require-complete") < deploy) {
      offenders.push("the execute job must wait for npm and GitHub to show the release")
    }
    if (!scripts?.["release:deploy"]?.includes("alchemy deploy alchemy.run.ts")) {
      offenders.push("release:deploy must deploy alchemy.run.ts")
    }
    for (const name of ["release:plan", "release:deploy", "repo:plan", "repo:deploy"]) {
      if (!scripts?.[name]?.startsWith("ALCHEMY_TELEMETRY_DISABLED=1 ")) {
        offenders.push(`${name} must turn off Alchemy's telemetry`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("pins Alchemy exactly: it is a beta, and a release may break the stacks", async () => {
    const { devDependencies = {} } = await readManifest(rootPath)
    const versions = ["alchemy", "@alchemy.run/github"].map((name) => devDependencies[name])
    expect(versions[0]).toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/)
    expect(versions[1]).toBe(versions[0])
  })

  it("pins every workflow action to a commit, with its tag in a comment", async () => {
    // A tag can be moved to other code after review; a commit cannot. A local action has no ref.
    const pinned = /^(?:\.\/\S+|[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v?\d+(?:\.\d+)*)$/
    const directory = join(rootPath, ".github/workflows")
    const uses: Array<{ readonly workflow: string; readonly action: string }> = []
    for (const workflow of await readdir(directory)) {
      const text = await Bun.file(join(directory, workflow)).text()
      for (const [, action = ""] of text.matchAll(/^\s*(?:-\s+)?uses:\s*(.*?)\s*$/gm)) {
        uses.push({ workflow, action })
      }
    }
    expect(uses.length).toBeGreaterThan(0)
    expect(
      uses
        .filter(({ action }) => !pinned.test(action))
        .map(({ workflow, action }) => `${workflow}: uses ${action}`)
    ).toEqual([])
  })

  it("runs every kit's conformance rules against the live providers each night", async () => {
    const workflow = await Bun.file(join(rootPath, ".github/workflows/nightly.yml")).text()
    const script = await Bun.file(join(rootPath, "scripts/conformance-live.ts")).text()
    const kits: Array<string> = []
    for (const workspace of workspaces) {
      for (const file of await codeFiles(workspace, ["src/testing"])) {
        if (/^export const conformance\b/m.test(await Bun.file(file).text())) {
          kits.push(basename(file, ".ts"))
        }
      }
    }
    expect(kits.length).toBeGreaterThan(0)
    expect(kits.filter((kit) => !script.includes(`${kit}.conformance(`))).toEqual([])
    expect(workflow).toContain("bun run scripts/conformance-live.ts")
  })

  it("keeps the lockfile in the format the CI's Bun reads", async () => {
    // Bun 1.4 writes a new lockfile in format 2, which Bun 1.3.14 rejects as "Unknown lockfile version".
    const workflow = await Bun.file(join(rootPath, ".github/workflows/ci.yml")).text()
    expect(workflow).toContain("bun-version: 1.3.14")
    const text = await Bun.file(join(rootPath, "bun.lock")).text()
    expect(/"lockfileVersion": (\d+)/.exec(text)?.[1]).toBe("1")
  })

  it("keeps Effect on 4.1.7: libraries take it as a peer, the app pins it, tooling stays at the root", async () => {
    const root = await readManifest(rootPath)
    const catalog = root.workspaces?.catalog ?? {}
    const catalogs = root.workspaces?.catalogs ?? {}
    const tooling = catalogs.tooling ?? {}
    const rootDevDependencies = root.devDependencies ?? {}
    const offenders: Array<string> = []

    for (const name of ["effect", "@effect/platform-bun", "@effect/vitest"]) {
      if (catalog[name] !== expectedEffectVersion) {
        offenders.push(`root catalog ${name}@${catalog[name]}`)
      }
    }
    for (const [name, version] of Object.entries(catalog)) {
      if (isEffectToolingPackage(name)) {
        offenders.push(`root catalog ${name} belongs in devDependencies`)
      } else if (isEffectRuntimePackage(name) && version !== expectedEffectVersion) {
        offenders.push(`root catalog ${name}@${version}`)
      }
    }
    for (const [name, version] of Object.entries(expectedRootToolingCatalogVersions)) {
      if (tooling[name] !== version) {
        offenders.push(`root tooling catalog ${name}@${tooling[name]}`)
      }
    }
    for (const [catalogName, entries] of Object.entries(catalogs)) {
      for (const name of Object.keys(entries)) {
        if (isEffectToolingPackage(name)) {
          offenders.push(`${name} must not be moved into catalog:${catalogName}`)
        }
      }
    }
    for (const [name, version] of Object.entries(expectedEffectToolingVersions)) {
      if (rootDevDependencies[name] !== version) {
        offenders.push(`root devDependencies ${name}@${rootDevDependencies[name]}`)
      }
    }
    for (const [name, version] of Object.entries(rootDevDependencies)) {
      if (isEffectRuntimePackage(name) && version !== "catalog:") {
        offenders.push(`root devDependencies ${name}@${version} belongs in the workspace catalog`)
      }
      if (expectedRootToolingCatalogVersions[name] !== undefined && version !== "catalog:tooling") {
        offenders.push(`root devDependencies ${name}@${version} must use catalog:tooling`)
      }
    }

    for (const workspace of workspaces) {
      const manifest = await readManifest(workspace.path)
      if (workspace.kind === "package") {
        if (manifest.peerDependencies?.effect !== expectedEffectPeerRange) {
          offenders.push(
            `${workspace.name} peerDependencies effect must be ${expectedEffectPeerRange}`
          )
        }
        for (const group of ["dependencies", "optionalDependencies"] as const) {
          for (const name of Object.keys(manifest[group] ?? {})) {
            if (isEffectRuntimePackage(name)) {
              offenders.push(`${workspace.name} ${group} ${name}: a library takes Effect as a peer`)
            }
          }
        }
      } else if (manifest.dependencies?.effect !== "catalog:") {
        offenders.push(`${workspace.name} pins effect through the catalog`)
      }
      for (const group of dependencyGroups) {
        for (const [name, version] of Object.entries(manifest[group] ?? {})) {
          if (isEffectToolingPackage(name)) {
            offenders.push(`${workspace.name} ${group} ${name} must stay root-only`)
          } else if (version === "catalog:tooling") {
            offenders.push(`${workspace.name} ${group} ${name} must not use catalog:tooling`)
          } else if (
            isEffectRuntimePackage(name) &&
            group !== "peerDependencies" &&
            version !== "catalog:"
          ) {
            offenders.push(`${workspace.name} ${group} ${name}@${version}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("pins every Effect package in the CLI's dependency tree exactly", async () => {
    // A fresh install of the 0.3.0 CLI crashed: @effect/platform-bun 4.0.6 asked for
    // @effect/platform-node-shared ^4.0.6, which took a build for Effect 4.1, and the
    // workspace lockfile hid it. A range is safe only when the CLI pins the same package
    // through the catalog, at a version the range allows. (From PR #9.)
    const exact = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/
    const catalog = (await readManifest(rootPath)).workspaces?.catalog ?? {}
    const cliPath = join(rootPath, "apps/cli")
    const cli = await readManifest(cliPath)
    const pinnedByCli = (name: string, range: string) => {
      const version = cli.dependencies?.[name] === "catalog:" ? catalog[name] : undefined
      return version !== undefined && exact.test(version) && Bun.semver.satisfies(version, range)
    }
    const internal = new Map(
      workspaces.map((workspace) => [`@nyc-transit-kit/${workspace.name}`, workspace.path])
    )
    const offenders: Array<string> = []
    const seen = new Set<string>()
    const walk = async (directory: string): Promise<void> => {
      // Read as plain JSON: Effect's own manifests nest their exports.
      const manifest: {
        readonly name: string
        readonly version: string
        readonly dependencies?: Readonly<Record<string, string>>
      } = await Bun.file(join(directory, "package.json")).json()
      const id = `${manifest.name}@${manifest.version}`
      if (seen.has(id)) {
        return
      }
      seen.add(id)
      for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
        const range = spec === "catalog:" ? (catalog[name] ?? spec) : spec
        if (isEffectRuntimePackage(name) && !exact.test(range) && !pinnedByCli(name, range)) {
          offenders.push(`${id} depends on ${name} ${spec}`)
        }
        await walk(
          internal.get(name) ?? dirname(Bun.resolveSync(`${name}/package.json`, directory))
        )
      }
    }
    await walk(cliPath)
    expect(offenders).toEqual([])
  })
})
