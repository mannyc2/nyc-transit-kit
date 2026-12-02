/**
 * What a release publishes, shared by `alchemy.run.ts`, `prepare-npm-release.ts` and
 * `check-release-remote-state.ts`.
 */

export const owner = "mannyc2"
export const repository = "nyc-transit-kit"

/** The name `npm pack` gives a package's tarball: `@nyc-transit-kit/cli` 0.4.0 packs as `nyc-transit-kit-cli-0.4.0.tgz`. */
export const tarballName = (packageName: string, version: string) =>
  `${packageName.replace(/^@/, "").replaceAll("/", "-")}-${version}.tgz`

/**
 * The files each GitHub release carries, as paths from the repository root once
 * `bun run build:cli` and `bun run release:prepare:npm` have run. A release is complete only
 * when it carries every one of them.
 */
export const assetPaths = (packageNames: ReadonlyArray<string>, version: string) => [
  "dist/ntk",
  "dist/ntk-release-manifest.json",
  "apps/cli/schema/envelope.schema.json",
  ...packageNames.map((name) => `.release/artifacts/${tarballName(name, version)}`)
]

/** The release's notes, written by hand in the pull request that bumps the version. */
export const notesPath = (version: string) => `release-notes/v${version}.md`
