import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import * as Context from "effect/Context"
import * as CommandSpec from "effect/cli/CommandSpec"
import * as Option from "effect/Option"
import { builtIns, command } from "../../apps/cli/src/Cli"
import { EnvVar } from "../../apps/cli/src/commands/Shared"
import { ErrorCode } from "../../apps/cli/src/Envelope"
import { readManifest, rootPath, workspaces } from "../architecture/helpers"

const read = (path: string) => Bun.file(join(rootPath, path)).text()

const importPath = (packageName: string, exportKey: string) =>
  exportKey === "." ? packageName : `${packageName}/${exportKey.slice(2)}`

/** Every public import path, with the source file it resolves to. */
const publicImports = async () =>
  (
    await Promise.all(
      workspaces.map(async (workspace) => {
        const manifest = await readManifest(workspace.path)
        return Object.entries(manifest.exports ?? {}).map(([key, target]) => ({
          workspace,
          path: importPath(manifest.name, key),
          file: join(workspace.path, target)
        }))
      })
    )
  ).flat()

/** Every TypeScript block in the READMEs and docs/, which must compile against the current code. */
const typeScriptFences = async () => {
  const docs = (await readdir(join(rootPath, "docs"))).filter((name) => name.endsWith(".md"))
  const sources = [
    "README.md",
    ...docs.toSorted().map((name) => `docs/${name}`),
    ...workspaces.map((workspace) => `${workspace.path.slice(rootPath.length)}/README.md`)
  ]
  const fences = await Promise.all(
    sources.map(async (source) =>
      [...(await read(source)).matchAll(/```(?:ts|typescript)\n([\s\S]*?)```/g)].map(
        (match, index) => ({ source, index: index + 1, code: match[1] ?? "" })
      )
    )
  )
  return fences.flat()
}

// Variables Effect reads itself when the CLI calls a function, so no Config call names them.
const hiddenReads: Readonly<Record<string, ReadonlyArray<string>>> = {
  "Otlp.layerFromConfig(": [
    "OTEL_SDK_DISABLED",
    "OTEL_TRACES_EXPORTER",
    "OTEL_METRICS_EXPORTER",
    "OTEL_LOGS_EXPORTER",
    "OTEL_EXPORTER_OTLP_ENDPOINT",
    "OTEL_EXPORTER_OTLP_HEADERS"
  ],
  "UserDirectories.layer": ["XDG_CACHE_HOME", "HOME"]
}

// The CLI reads its environment through effect/Config, as in Config.Redacted("SOCRATA_APP_TOKEN").
const cliEnvironmentVariables = async () => {
  const sources = join(rootPath, "apps", "cli", "src")
  const variables = new Set<string>()
  for (const file of await readdir(sources, { recursive: true })) {
    if (file.endsWith(".ts")) {
      const source = await Bun.file(join(sources, file)).text()
      for (const [, name] of source.matchAll(/\bConfig\.\w+\(\s*"([A-Z][A-Z0-9_]*)"/g)) {
        if (name !== undefined) variables.add(name)
      }
      for (const [call, names] of Object.entries(hiddenReads)) {
        if (source.includes(call)) for (const name of names) variables.add(name)
      }
    }
  }
  return [...variables]
}

/** `ntk` and every command beneath it, as `effect/cli` resolves them for `Cli.run`. */
const commandSpecs = (
  path: ReadonlyArray<string> = [command.name]
): ReadonlyArray<CommandSpec.Spec> =>
  Option.match(CommandSpec.resolve(command, path, { builtIns }), {
    onNone: () => [],
    onSome: (spec) => [
      spec,
      ...spec.subcommands.flatMap((subcommand) => commandSpecs([...path, subcommand.name]))
    ]
  })

/** The first cell of each row of the table under `header`. */
const firstColumn = (text: string, header: string) =>
  (text.slice(text.indexOf(header)).split("\n\n")[0] ?? "")
    .split("\n")
    .slice(2)
    .map((row) => row.split("|")[1] ?? "")

/** Each flag as typed, `--json` or `-h`, and whether it sits in `[...]`, as optional flags do. */
const typedFlags = (text: string) =>
  new Map(
    Array.from(
      text.matchAll(/(\[)?(?<![\w-])(--?[a-z][a-z0-9-]*)/g),
      ([, bracket, flag]) => [flag ?? "", bracket !== undefined] as const
    )
  )

/** The usage lines of the CLI section, keyed by command: `ntk socrata query --domain ...`. */
const usageLines = (reference: string) => {
  const block = reference.slice(reference.indexOf("## CLI")).match(/```text\n([\s\S]*?)```/)
  const lines = (block?.[1] ?? "").split("\n").filter((line) => line.startsWith("ntk "))
  return new Map(
    lines.map((line) => {
      const words = line.split(/\s+/)
      const end = words.findIndex((word) => !/^[a-z][a-z0-9-]*$/.test(word))
      return [(end === -1 ? words : words.slice(0, end)).join(" "), typedFlags(line)] as const
    })
  )
}

/** What each public module must export: the names the docs teach. */
const documentedExports: Readonly<Record<string, ReadonlyArray<string>>> = {
  "@nyc-transit-kit/soda3": ["Dataset", "Discovery", "Socrata", "Soda3Client", "Soql"],
  "@nyc-transit-kit/soda3/Soda3Client": [
    "Soda3Client",
    "layer",
    "streamRows",
    "countRows",
    "viewUrl"
  ],
  "@nyc-transit-kit/soda3/Dataset": [
    "query",
    "stream",
    "exportBytes",
    "exportRecords",
    "exportRows"
  ],
  "@nyc-transit-kit/soda3/Discovery": ["search", "metadata", "columns", "url", "DatasetNotFound"],
  "@nyc-transit-kit/soda3/Socrata": [
    "SocrataDomain",
    "SocrataDatasetId",
    "SocrataError",
    "datasetUrl",
    "filterStatusOk"
  ],
  "@nyc-transit-kit/soda3/Soql": [
    "soql",
    "compile",
    "eq",
    "isIn",
    "isNotNull",
    "and",
    "or",
    "selectAll",
    "monthWindow",
    "monthRange",
    "dateWindow",
    "timestampRange",
    "yearMonthRange",
    "SoqlError"
  ],
  "@nyc-transit-kit/soda3/testing/TestHttpClient": [
    "TestHttpClient",
    "layer",
    "requests",
    "failNext",
    "UnhandledRequest",
    "ConformanceFailure"
  ],
  "@nyc-transit-kit/soda3/testing/TestSoda3": ["handler", "layer", "conformance"],
  "@nyc-transit-kit/soda3/testing/Samples": [
    "authenticationRequired",
    "invalidAppToken",
    "noSuchColumn",
    "exportTypeUnavailable",
    "discardWithPaging",
    "catalogSearchResponse",
    "discoveryDomainNotFound",
    "discoveryNoResults",
    "catalogMultiIdResponse"
  ],
  "@nyc-transit-kit/mta": [
    "BusTime",
    "ElevatorEscalator",
    "GtfsRealtime",
    "GtfsStatic",
    "MtaOpenData"
  ],
  "@nyc-transit-kit/mta/GtfsStatic": [
    "feeds",
    "probe",
    "stream",
    "download",
    "table",
    "TableNotFound",
    "FeedNotFound"
  ],
  "@nyc-transit-kit/mta/GtfsRealtime": [
    "feeds",
    "decode",
    "toJson",
    "summarize",
    "fetchBytes",
    "fetchMessage",
    "capture",
    "CaptureManifest",
    "GtfsRealtimeDecodeError",
    "FeedNotFound",
    "nyctFeedHeader",
    "nyctTripDescriptor",
    "nyctStopTimeUpdate"
  ],
  "@nyc-transit-kit/mta/ElevatorEscalator": [
    "feeds",
    "fetchRows",
    "Outage",
    "Equipment",
    "FeedNotFound"
  ],
  "@nyc-transit-kit/mta/BusTime": ["feeds", "fetchJson"],
  "@nyc-transit-kit/mta/MtaOpenData": ["domain", "datasets", "CatalogRow"],
  "@nyc-transit-kit/mta/testing/TestMta": ["handler", "layer", "conformance"],
  "@nyc-transit-kit/mta/testing/Samples": [
    "mtaOpenDataCatalogRows",
    "elevatorOutageRows",
    "elevatorEquipmentRows",
    "statenIslandRailwayFeed",
    "lirrAlertsFeed",
    "mtaFeedNoSuchKey",
    "mtaGatewayForbidden",
    "gtfsStaticAccessDenied",
    "gtfsStaticHeadHeaders",
    "gtfsStaticZipStart",
    "busTimeKeyRequired",
    "lirrHeadHeaders",
    "lirrZip",
    "gtfsStaticPreconditionFailed",
    "gtfsStaticInvalidRange"
  ],
  "@nyc-transit-kit/nyc-open-data": ["NycDot", "NycOpenData"],
  "@nyc-transit-kit/nyc-open-data/NycDot": [
    "datasets",
    "TrafficSpeedRow",
    "BusLaneRow",
    "TrafficVolumeRow"
  ],
  "@nyc-transit-kit/nyc-open-data/NycOpenData": ["domain", "datasets"],
  "@nyc-transit-kit/nyc-open-data/testing/Samples": [
    "trafficSpeedRows",
    "busLaneRows",
    "trafficVolumeRows",
    "trafficSpeedQueensCount",
    "trafficSpeedCount",
    "trafficSpeedCsv"
  ],
  "@nyc-transit-kit/cli": ["Cli", "Envelope", "ReleaseManifest"],
  "@nyc-transit-kit/cli/Cli": ["run", "command", "builtIns"],
  "@nyc-transit-kit/cli/Envelope": ["Envelope", "ErrorCode", "Issue", "ApiFamily", "schemaVersion"],
  "@nyc-transit-kit/cli/ReleaseManifest": ["ReleaseManifest", "Artifact"]
}

/** Imports each path the way a consumer would, from inside its own package, and lists its names. */
const exportedNames = async (directory: string, paths: ReadonlyArray<string>) => {
  const script = `const names = {}
for (const path of ${JSON.stringify(paths)}) names[path] = Object.keys(await import(path))
console.log(JSON.stringify(names))`
  const proc = Bun.spawn(["bun", "-e", script], { cwd: directory, stderr: "pipe", stdout: "pipe" })
  const stdout = await new Response(proc.stdout).text()
  const stderr = await new Response(proc.stderr).text()
  if ((await proc.exited) !== 0) {
    throw new Error(`importing from ${directory} failed: ${stderr.trim()}`)
  }
  const names: Record<string, ReadonlyArray<string>> = JSON.parse(stdout)
  return names
}

const typecheck = async (fences: ReadonlyArray<{ readonly code: string }>) => {
  const directory = await mkdtemp(join(tmpdir(), "ntk-docs-examples-"))
  try {
    const files = await Promise.all(
      fences.map(async (fence, index) => {
        const path = join(directory, `example-${index}.ts`)
        await Bun.write(path, fence.code)
        return path
      })
    )
    const nodeModules = join(rootPath, "node_modules")
    const platformBun = join(rootPath, "apps", "cli", "node_modules", "@effect", "platform-bun")
    // Examples import packages by their public paths, resolved here to the sources they name.
    const paths: Record<string, ReadonlyArray<string>> = {
      effect: [join(nodeModules, "effect", "dist", "index.d.ts")],
      "effect/*": [join(nodeModules, "effect", "dist", "*.d.ts")],
      "@effect/platform-bun/*": [join(platformBun, "dist", "*.d.ts")],
      "@effect/vitest": [join(nodeModules, "@effect", "vitest", "dist", "index.d.ts")]
    }
    for (const entry of await publicImports()) {
      paths[entry.path] = [entry.file]
    }
    const tsconfig = join(directory, "tsconfig.json")
    await Bun.write(
      tsconfig,
      JSON.stringify({
        extends: join(rootPath, "tsconfig.json"),
        compilerOptions: { paths, typeRoots: [join(nodeModules, "@types")], plugins: [] },
        include: [],
        files
      })
    )
    const proc = Bun.spawn(["bun", "run", "tsc", "--project", tsconfig, "--pretty", "false"], {
      cwd: rootPath,
      stderr: "pipe",
      stdout: "pipe"
    })
    const output =
      (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text())
    return { exitCode: await proc.exited, output, files }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe("API reference", () => {
  it("mentions every public import path", async () => {
    const reference = await read("docs/api-reference.md")
    const missing = (await publicImports())
      .map((entry) => entry.path)
      .filter((path) => !reference.includes(path))
    expect(missing).toEqual([])
  })

  it("teaches names the public modules export", { timeout: 30_000 }, async () => {
    // A .json export, such as the CLI's envelope schema, is data and exports no names.
    const imports = (await publicImports()).filter((entry) => !entry.path.endsWith(".json"))
    expect(Object.keys(documentedExports).toSorted()).toEqual(
      imports.map((entry) => entry.path).toSorted()
    )
    const missing: Array<string> = []
    for (const workspace of workspaces) {
      const paths = imports
        .filter((entry) => entry.workspace === workspace)
        .map((entry) => entry.path)
      const names = await exportedNames(workspace.path, paths)
      for (const path of paths) {
        const exported = new Set(names[path])
        for (const name of documentedExports[path] ?? []) {
          if (!exported.has(name)) missing.push(`${path}: missing ${name}`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it("documents the CLI's environment variables", async () => {
    const variables = await cliEnvironmentVariables()
    expect(variables).toContain("SOCRATA_APP_TOKEN")
    expect(variables).toContain("OTEL_TRACES_EXPORTER")
    const missing: Array<string> = []
    for (const source of ["apps/cli/README.md", "docs/api-reference.md"]) {
      const text = await read(source)
      for (const variable of variables) {
        if (!text.includes(variable)) missing.push(`${source}: ${variable}`)
      }
    }
    expect(missing).toEqual([])
  })

  it("documents every command, flag and environment variable", async () => {
    const reference = await read("docs/api-reference.md")
    const usage = usageLines(reference)
    const globals = typedFlags(firstColumn(reference, "| Global flag | Effect |").join(" "))
    const variables = firstColumn(reference, "| Environment variable | Read by |").join(" ")
    const specs = commandSpecs()
    // One usage line per command that runs, and none for a command ntk does not have.
    expect([...usage.keys()].toSorted()).toEqual(
      specs
        .filter((spec) => spec.subcommands.length === 0)
        .map((spec) => spec.path.join(" "))
        .toSorted()
    )

    const problems = new Set<string>()
    const globalFlags = new Set<string>()
    for (const spec of specs) {
      const name = spec.path.join(" ")
      const line = usage.get(name)
      const local = new Set<string>()
      for (const flag of spec.flags) {
        const long = `--${flag.name}`
        if (flag.scope._tag === "Global") {
          for (const typed of [long, ...flag.aliases.map((alias) => `-${alias}`)]) {
            globalFlags.add(typed)
            if (!globals.has(typed)) problems.add(`the Global flag table lacks ${typed}`)
          }
        } else {
          local.add(long)
          // A flag with a default or an environment variable to fall back on can be left out.
          const optional = !flag.required || flag.fallbacks.length > 0
          const bracketed = line?.get(long)
          if (bracketed === undefined) {
            problems.add(`${name}: its usage line lacks ${long}`)
          } else if (bracketed !== optional) {
            problems.add(`${name}: ${long} is ${optional ? "optional" : "required"}`)
          }
        }
        if (flag.fallbacks.some((fallback) => fallback._tag === "Config")) {
          const variable = Context.getOption(flag.annotations, EnvVar)
          if (Option.isNone(variable)) {
            problems.add(`${name}: ${long} falls back to Config with no EnvVar annotation`)
          } else if (!variables.includes(variable.value)) {
            problems.add(`the Environment variable table lacks ${variable.value}`)
          }
        }
      }
      for (const typed of line?.keys() ?? []) {
        if (!local.has(typed)) problems.add(`${name}: its usage line names ${typed}`)
      }
    }
    for (const typed of globals.keys()) {
      if (!globalFlags.has(typed)) problems.add(`the Global flag table lists ${typed}`)
    }
    expect([...problems]).toEqual([])
  })

  it("lists exactly the error codes the envelope allows", async () => {
    const reference = await read("docs/api-reference.md")
    const documented = firstColumn(reference, "| Error code | Cause |").flatMap((cell) =>
      Array.from(cell.matchAll(/`([a-z-]+)`/g), (match) => match[1] ?? "")
    )
    expect(documented.toSorted()).toEqual(ErrorCode.literals.toSorted())
  })

  it("links the provider coverage policy from public docs", async () => {
    expect(await read("README.md")).toContain("docs/provider-coverage.md")
    expect(await read("docs/api-reference.md")).toContain("provider-coverage.md")
    const coverage = await read("docs/provider-coverage.md")
    expect(coverage).toContain("Generic coverage")
    expect(coverage).toContain("Rejected For v0")
  })
})

describe("examples", () => {
  it("import packages by subpath and never reach SODA2", async () => {
    const offenders: Array<string> = []
    for (const fence of await typeScriptFences()) {
      if (/(?:from\s+|import\(\s*)["']@nyc-transit-kit\/[^/"']+["']/.test(fence.code)) {
        offenders.push(`${fence.source} example ${fence.index}: imports a package root`)
      }
      if (fence.code.includes("/resource/")) {
        offenders.push(`${fence.source} example ${fence.index}: uses a SODA2 URL`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("typecheck against the current code", { timeout: 60_000 }, async () => {
    const fences = await typeScriptFences()
    expect(fences.length).toBeGreaterThan(0)
    const result = await typecheck(fences)
    const located = result.files.reduce((output, file, index) => {
      const fence = fences[index]
      const name = `${fence?.source} example ${fence?.index}`
      // tsc names files relative to where it runs.
      return output.replaceAll(relative(rootPath, file), name).replaceAll(file, name)
    }, result.output)
    expect(located.trim()).toBe("")
    expect(result.exitCode).toBe(0)
  })
})
