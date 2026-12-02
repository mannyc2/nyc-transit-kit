/**
 * `alchemy.run.ts` deployed for real against fakes: a GitHub API served here, and `npm` and `gh`
 * scripts first on the PATH. Each run starts with empty state, as on CI, from a directory laid out
 * as `build:cli` and `release:prepare:npm` leave the checkout.
 */
import { appendFileSync } from "node:fs"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "@effect/vitest"
import { assetPaths, notesPath, owner, repository, tarballName } from "../../scripts/release"
import { readManifest, rootPath } from "../architecture/helpers"

const { version } = await readManifest(rootPath)
const tag = `v${version}`
const commit = "0123456789abcdef0123456789abcdef01234567"

/** The staged packages and their `@nyc-transit-kit/*` dependencies, as the workspace has them. */
const staged: Record<string, ReadonlyArray<string>> = {
  cli: ["mta", "nyc-open-data", "soda3"],
  mta: ["soda3"],
  "nyc-open-data": ["soda3"],
  soda3: []
}
const packageName = (directory: string) => `@nyc-transit-kit/${directory}`
const tarball = (directory: string) => tarballName(packageName(directory), version)

const fakeNpm = `#!/bin/sh
# view answers from $FAKE/published; publish fails as $FAKE/refuse or $FAKE/fail say.
case "$1" in
  view)
    if grep -qxF "$2" "$FAKE/published" 2>/dev/null; then echo "${version}"; exit 0; fi
    echo "npm error code E404" >&2; exit 1;;
  publish)
    name=$(basename "$2")
    echo "npm publish $name $3 $4 $5" >> "$FAKE/log"
    if grep -qxF "$name" "$FAKE/refuse" 2>/dev/null; then
      echo "npm error 403 403 Forbidden - PUT https://registry.npmjs.org/x - You cannot publish over the previously published versions: ${version}." >&2
      exit 1
    fi
    if grep -qxF "$name" "$FAKE/fail" 2>/dev/null; then echo "npm error code E500" >&2; exit 1; fi
    exit 0;;
esac
exit 2
`

const fakeGh = `#!/bin/sh
# gh release upload <tag> <files>... --clobber --repo <owner/repo>
tag=$3; shift 3
line="gh upload $tag"
for file in "$@"; do
  case "$file" in --*) break;; esac
  line="$line $(basename "$file")"
done
echo "$line" >> "$FAKE/log"
`

interface Release {
  id: number
  tag_name: string
  name: string
  body: string
  draft: boolean
  prerelease: boolean
  target_commitish: string
}

/** A GitHub REST API holding at most one release, logging each write to `log`. */
const fakeGitHub = (log: string, existing?: Partial<Release>) => {
  let release: Release | undefined =
    existing === undefined
      ? undefined
      : {
          id: 7,
          tag_name: tag,
          name: tag,
          body: "",
          draft: false,
          prerelease: false,
          target_commitish: commit,
          ...existing
        }
  const json = (current: Release) => ({
    ...current,
    url: `https://api.github.com/repos/${owner}/${repository}/releases/${current.id}`,
    html_url: `https://github.com/${owner}/${repository}/releases/tag/${current.tag_name}`,
    assets_url: `https://api.github.com/repos/${owner}/${repository}/releases/${current.id}/assets`,
    upload_url: `https://uploads.github.com/repos/${owner}/${repository}/releases/${current.id}/assets{?name,label}`,
    tarball_url: null,
    zipball_url: null,
    node_id: "RE_fake",
    created_at: "2026-12-02T00:00:00Z",
    published_at: current.draft ? null : "2026-12-02T00:00:00Z",
    author: null,
    assets: []
  })
  const notFound = () => Response.json({ message: "Not Found", status: "404" }, { status: 404 })
  const releases = `/fake/repos/${owner}/${repository}/releases`
  return Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url)
      if (request.method === "GET" && pathname === `${releases}/tags/${tag}`) {
        return release === undefined || release.draft ? notFound() : Response.json(json(release))
      }
      if (request.method === "GET" && pathname === releases) {
        return Response.json(release === undefined ? [] : [json(release)])
      }
      if (request.method === "POST" && pathname === releases) {
        const body = (await request.json()) as Partial<Release>
        release = {
          id: 8,
          tag_name: body.tag_name ?? "",
          name: body.name ?? "",
          body: body.body ?? "",
          draft: body.draft === true,
          prerelease: body.prerelease === true,
          target_commitish: body.target_commitish ?? ""
        }
        appendFileSync(
          log,
          `github create ${release.tag_name} at ${release.target_commitish} draft=${release.draft}\n`
        )
        return Response.json(json(release), { status: 201 })
      }
      if (request.method === "PATCH" && release !== undefined) {
        const body = (await request.json()) as Partial<Release>
        release = { ...release, draft: body.draft === true, body: body.body ?? "" }
        appendFileSync(log, `github update ${release.tag_name} draft=${release.draft}\n`)
        return Response.json(json(release))
      }
      return notFound()
    }
  })
}

const directories: Array<string> = []
afterAll(() => Promise.all(directories.map((path) => rm(path, { recursive: true, force: true }))))

/** A checkout as the release workflow leaves it before deploying, and the fake npm's answers. */
const checkout = async (npm: {
  readonly published?: ReadonlyArray<string>
  readonly refuse?: ReadonlyArray<string>
  readonly fail?: ReadonlyArray<string>
}) => {
  const directory = await mkdtemp(join(tmpdir(), "ntk-release-stack-"))
  directories.push(directory)
  const write = async (path: string, contents: string) => {
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await writeFile(join(directory, path), contents)
  }
  for (const [name, dependencies] of Object.entries(staged)) {
    await write(
      `.release/npm/${name}/package.json`,
      JSON.stringify({
        name: packageName(name),
        version,
        dependencies: Object.fromEntries(dependencies.map((dep) => [packageName(dep), version]))
      })
    )
  }
  for (const asset of assetPaths(Object.keys(staged).map(packageName), version)) {
    await write(asset, asset)
  }
  await write(
    "dist/ntk-release-manifest.json",
    JSON.stringify({
      manifestVersion: 1,
      packageName: "@nyc-transit-kit/cli",
      version,
      schemaVersion: "0.0.0",
      schemaCommit: commit,
      generatedSourceCommit: commit,
      builtAt: "2026-12-02T00:00:00.000Z",
      artifacts: []
    })
  )
  await write(notesPath(version), "What changed.\n")
  await write("fake/npm", fakeNpm)
  await write("fake/gh", fakeGh)
  await chmod(join(directory, "fake/npm"), 0o755)
  await chmod(join(directory, "fake/gh"), 0o755)
  await write(
    "fake/published",
    (npm.published ?? []).map((name) => `${packageName(name)}@${version}\n`).join("")
  )
  await write("fake/refuse", (npm.refuse ?? []).map((name) => `${tarball(name)}\n`).join(""))
  await write("fake/fail", (npm.fail ?? []).map((name) => `${tarball(name)}\n`).join(""))
  await write("fake/log", "")
  return directory
}

/** Runs `alchemy deploy` on the release stack from `directory`, and returns its exit code and the log. */
const deploy = async (directory: string, existing?: Partial<Release>) => {
  const log = join(directory, "fake/log")
  const github = fakeGitHub(log, existing)
  try {
    const { GH_HOST: _host, GITHUB_BASE_URL: _base, GH_TOKEN: _gh, ...environment } = process.env
    const proc = Bun.spawn(
      [
        process.execPath,
        join(rootPath, "node_modules/alchemy/bin/cli.js"),
        "deploy",
        join(rootPath, "alchemy.run.ts"),
        "--stage",
        "test",
        "--yes",
        "--no-input"
      ],
      {
        cwd: directory,
        env: {
          ...environment,
          PATH: `${join(directory, "fake")}:${process.env.PATH ?? ""}`,
          FAKE: join(directory, "fake"),
          HOME: directory,
          GITHUB_TOKEN: "fake-token",
          GITHUB_API_URL: `http://127.0.0.1:${github.port}/fake`,
          GITHUB_SHA: commit,
          ALCHEMY_TELEMETRY_DISABLED: "1"
        },
        stdout: "pipe",
        stderr: "pipe"
      }
    )
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text()
    ])
    const lines = (await readFile(log, "utf8")).split("\n").filter((line) => line.length > 0)
    return { exitCode, lines, output: `${stdout}\n${stderr}` }
  } finally {
    await github.stop(true)
  }
}

const publishOf = (name: string) => `npm publish ${tarball(name)} --access public --provenance`
const upload = `gh upload ${tag} ntk ntk-release-manifest.json envelope.schema.json ${["cli", "mta", "nyc-open-data", "soda3"].map(tarball).join(" ")}`
const before = (lines: ReadonlyArray<string>, first: string, second: string) =>
  lines.indexOf(first) !== -1 && lines.indexOf(first) < lines.indexOf(second)

describe("the release stack", () => {
  it("publishes each package after its dependencies, then makes the GitHub release and uploads its assets", async () => {
    const { exitCode, lines, output } = await deploy(await checkout({}))
    expect(exitCode, output).toBe(0)
    expect(lines.toSorted()).toEqual(
      [
        ...["cli", "mta", "nyc-open-data", "soda3"].map(publishOf),
        `github create ${tag} at ${commit} draft=false`,
        upload
      ].toSorted()
    )
    for (const [name, dependencies] of Object.entries(staged)) {
      for (const dependency of dependencies) {
        expect(
          before(lines, publishOf(dependency), publishOf(name)),
          `${dependency} before ${name}`
        ).toBe(true)
      }
      expect(before(lines, publishOf(name), `github create ${tag} at ${commit} draft=false`)).toBe(
        true
      )
    }
    expect(lines.at(-1)).toBe(upload)
  }, 60_000)

  it("finishes a release that stopped partway, publishing nothing twice", async () => {
    // soda3 and mta are on npm; npm does not show nyc-open-data yet, and refuses to publish it again.
    const directory = await checkout({ published: ["soda3", "mta"], refuse: ["nyc-open-data"] })
    const { exitCode, lines, output } = await deploy(directory, { draft: true })
    expect(exitCode, output).toBe(0)
    expect(lines).toEqual([
      publishOf("nyc-open-data"),
      publishOf("cli"),
      `github update ${tag} draft=false`,
      upload
    ])
    expect(output).toContain(`@nyc-transit-kit/soda3@${version} is already on npm, skipped`)
    expect(output).toContain(`@nyc-transit-kit/nyc-open-data@${version} is already on npm, skipped`)
  }, 60_000)

  it("stops at a failed publish, before its dependents and the GitHub release", async () => {
    const { exitCode, lines } = await deploy(await checkout({ fail: ["mta"] }))
    expect(exitCode).not.toBe(0)
    expect(lines).toContain(publishOf("mta"))
    expect(lines).not.toContain(publishOf("cli"))
    expect(lines.filter((line) => line.startsWith("github") || line.startsWith("gh"))).toEqual([])
  }, 60_000)
})
