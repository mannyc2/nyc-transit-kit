# Release

Versions 0.1.0 through 0.5.0 are published to npm under
`@nyc-transit-kit/*`. A version publishes when its version bump merges to
`main`; the `release` environment has no approval gate. The package release
version is separate from the CLI envelope version exposed as `schemaVersion`.

0.3.0 moved to Effect 4.0.6 stable with `effect` as a peer dependency, moved
the CLI to `apps/cli`, and raised `schemaVersion` to `0.2.0`. It published
five packages: `soda3`, `mta`, `nyc-open-data`, `fixtures` and `cli`.
`@nyc-transit-kit/compat`, `@nyc-transit-kit/contracts` and
`@nyc-transit-kit/nyc-dot` left the workspace; their 0.2.0 versions stay
installable on npm until someone decides to deprecate them. Migration notes are
in `docs/getting-started.md`.

0.4.0 moved to Effect 4.1.7, peered at `~4.1.7`, and raised `schemaVersion`
to `0.3.0`. It published four packages: `soda3`, `mta`, `nyc-open-data` and
`cli`. A fresh install of the 0.3.0 CLI crashed: its `@effect/platform-bun`
(4.0.6 in 0.3.0) ranges `@effect/platform-node-shared`, while 4.1.7 pins it
exactly. `check:npm-stage` now installs every staged package fresh.

`@nyc-transit-kit/fixtures` is retired too: its samples and test client moved
to the `testing/` subpaths of `soda3`, `mta` and `nyc-open-data`, which 0.4.0
ships. Its 0.3.0 and earlier versions stay on npm. Once 0.4.0 is on npm,
deprecate it there, logged in as an owner:

```sh
npm deprecate @nyc-transit-kit/fixtures \
  "Retired: use the testing/ subpaths of @nyc-transit-kit/soda3, mta and nyc-open-data"
```

0.5.0 decodes GTFS-realtime with `effect/protobuf` in place of
`gtfs-realtime-bindings`, which changes the published `FeedMessage` type, and
raised `schemaVersion` to `0.4.0`. It publishes the same four packages, and is
the first release made by the Alchemy stack.

Releases run through `.github/workflows/release.yml`, which deploys the
Alchemy stack in `alchemy.run.ts`, with npm trusted publishing. Publication must
still be preceded by local checks and GitHub CI, which plans the release.

Before any release:

- `bun install`
- `bun run release:version:check`
- `bun run check`
- `bun run build:cli`
- `./dist/ntk --version --json`
- `bun run release:prepare:npm`
- `bun run check:npm-stage`
- write the release's notes in `release-notes/v<version>.md`
- `GITHUB_TOKEN=$(gh auth token) bun run release:plan`
- add the new version's row to the compatibility table in
  `docs/getting-started.md`

Package archive checks must prove that archives do not contain workspace-private
dependencies, `file:` dependencies, `node_modules`, `.env`, private absolute
paths, source maps with local paths, or unrelated repository artifacts. Source
manifests may use Bun `catalog:` references for approved third-party
dependencies, but `bun pm pack` output must prove packed `package.json`
dependency specs have been resolved to normal version strings and contain no
`workspace:`, `catalog:`, `file:`, local path specs, or private absolute paths.

`apps/cli/src/ReleaseManifest.ts` owns the release manifest schema. The
local binary build writes `dist/ntk-release-manifest.json`, and the release
stack decodes it before anything publishes: it must name the release version
and, on CI, the commit being released.

## Version Sync

The root package version is the release version source of truth. Run:

```sh
bun run release:version
bun install
```

when changing release versions. The sync script updates package manifest
versions, internal `@nyc-transit-kit/*` dependency specs, and the CLI's
`version` in `apps/cli/src/BuildInfo.ts`. `bun run release:version:check` must pass before
release staging or publication. The same pull request adds
`release-notes/v<version>.md`, the GitHub release's notes; CI's release plan
fails without it.

## NPM Staging

Workspace package manifests stay Bun-first and source-first for development.
Release automation publishes staged packages, not raw workspace package
directories.

```sh
bun run release:prepare:npm
bun run check:npm-stage
```

`release:prepare:npm` creates npm-ready package directories under
`.release/npm/<package>` (`.release/npm/cli`, `.release/npm/soda3` and so on) and
package tarballs under `.release/artifacts`.
Staged manifests use literal release versions and normal semver dependency
specs; they must not contain `workspace:`, `catalog:`, `file:`, local absolute
paths, `.env` files, or private artifacts.

The CLI npm package runs on Bun: its `ntk` and `nyc-transit` bins are
`src/bin.ts`, which starts with a Bun shebang. The compiled `dist/ntk` binary is
the no-runtime executable artifact for GitHub Releases. Each release also
carries `ntk-release-manifest.json`, the package tarballs, and
`envelope.schema.json`, the `--json` envelope as JSON Schema; the CLI package
exports the same file as `@nyc-transit-kit/cli/envelope.schema.json`.

## The Release Stack

`alchemy.run.ts` declares the release as Alchemy resources, for the version in
the root `package.json`:

1. one `Command.Exec` per staged package runs `npm publish` on its tarball from
   `.release/artifacts`, after the packages it depends on: `soda3`, then `mta`
   and `nyc-open-data`, then `cli`. It skips a version `npm view` already shows,
   and counts npm's refusal to publish over a version as published, since npm
   takes minutes to show a fresh publish.
2. a `GitHub.Release` makes the `v<version>` release once every publish has
   succeeded, at the commit `dist/ntk` was built from, with
   `release-notes/v<version>.md` as its notes. `RemovalPolicy.retain()` keeps
   Alchemy from ever deleting it.
3. a last `Command.Exec` uploads the seven assets with
   `gh release upload --clobber`; `GitHub.Release` cannot upload files.

Before declaring anything, the stack checks the checkout: every package staged
at the release version, every asset built, the release manifest, and the notes.
State is local (`.alchemy/`, git-ignored) and starts empty on every CI run.
That is safe because each step can repeat: the release resource finds an
existing release by its tag and updates it. So running the stack again finishes
a release that stopped partway. `tests/release/release-stack.test.ts` deploys it
against a fake GitHub API and fake `npm` and `gh` commands.

```sh
GITHUB_TOKEN=$(gh auth token) bun run release:plan   # what a deploy would do
bun run release:deploy                                # CI only
```

`release:deploy` runs only in the `release.yml` execute job. Its publishes pass
`--provenance`, which needs the job's OIDC token, so a deploy from a laptop
fails at the first publish. `release:plan` lists the resources; with empty
state it shows each as a create, so it is a preview, not a diff.

`alchemy` and `@alchemy.run/github` are betas, pinned exactly at the root, and
upgraded together after reading their changelog: betas 84 to 86 carried 27
breaking changes between them. The scripts set
`ALCHEMY_TELEMETRY_DISABLED=1`; otherwise the CLI sends anonymous usage
telemetry to Alchemy.

## Repository Settings

`alchemy.repo.ts` keeps the GitHub settings the release depends on: the
`release` environment accepts runs from `main` only, and a ruleset on the
default branch requires CI's `check` job and blocks force pushes and deletion.
The environment has no reviewers, so a version bump publishes once it merges;
add `reviewers` to make publishing wait for an approval.

A workflow's `GITHUB_TOKEN` cannot change repository settings, so the owner
runs it by hand with an admin token:

```sh
GITHUB_TOKEN=$(gh auth token) bun run repo:plan
GITHUB_TOKEN=$(gh auth token) bun run repo:deploy
```

Secrets stay out of it, since Alchemy's local state would hold their values in
plain text. Set them with `gh secret set`; `SOCRATA_APP_TOKEN` is the only one
CI needs.

## NPM Publish Auth

The first `0.1.0` publication was a bootstrap publish, because npm trusted
publishing can only be configured for packages that already exist. A new
package still needs its first version published by hand, with an npm account
session or a granular access token with 2FA bypass, from its staged directory:

```sh
npm publish .release/npm/<package> --access public
```

The `nyc-transit-kit` npm organization must exist first; npm uses it as the
package scope, and `npm publish --access public` fails with
`E404 Scope not found` until the publishing account can write to it.

Once a package exists, configure its trusted publisher through npmjs.com or
`npm trust`. It must match:

- owner: `mannyc2`
- repository: `nyc-transit-kit`
- workflow filename: `release.yml`
- allowed action: `npm publish`

With npm 11.15.0 or newer, the CLI form is:

```sh
for package in cli mta nyc-open-data soda3; do
  npm trust github "@nyc-transit-kit/${package}" \
    --file release.yml \
    --repository mannyc2/nyc-transit-kit \
    --allow-publish \
    --yes
done
```

`npm trust` requires package write access, account-level 2FA, and an auth method
accepted by npm trust endpoints. Granular access tokens with the bypass-2FA
option can publish packages but cannot manage trusted-publisher relationships.

Trusted publishing runs on a GitHub-hosted runner with Node 22.14.0 or newer,
npm 11.5.1 or newer, and `id-token: write`. The execute job installs npm
11.17.0 and grants `id-token: write` for npm and `contents: write` for the
GitHub release. `npm whoami` does not validate OIDC auth, because npm performs
the token exchange during `npm publish`. No npm token is used, so the
repository's old `NPM_TOKEN` secret can be deleted.

## GitHub Runbook

1. Run the local checks above.
2. When curated provider scopes changed, collect local provider snapshots under
   `./tmp/provider-snapshots`, run
   `bun run check:provider-coverage -- --manifest ./tmp/provider-snapshots/manifest.json --out .release/evidence/provider-coverage.json`,
   and review `.release/evidence/provider-coverage.json` before release plan
   review. The snapshots are local evidence inputs and are not committed source
   of truth.
3. Open a PR with the version bump and `release-notes/v<version>.md`, and wait
   for CI, which stages the packages and plans the release.
4. Merge. The `Release` workflow's plan job checks what npm and GitHub hold and
   skips a version already released; otherwise the execute job checks, builds
   and stages again, deploys the stack in the `release` environment, then waits
   up to fifteen minutes for npm and GitHub to show every package and asset. Its
   `release-execution-evidence` artifact holds `.release/artifacts` and `dist`.
   `Release` can also be run by hand on `main`.
5. Download the GitHub binary artifact and run `ntk --version --json`; it should
   report the release version, schema version, source commit, and build target.

## Partial Release Recovery

npm takes minutes to show a fresh publish. On 2026-11-02 the 0.3.0 run went
red although all five publishes had succeeded: the release tool checked for
`@nyc-transit-kit/cli@0.3.0` seconds after publishing it, and the workflow's
recheck gave up after about three minutes, while `mta` took about eight and a
half to appear. The execute job now waits up to fifteen minutes.

A release that stopped partway, with some packages on npm, a draft release, or
assets missing, is finished by running the `Release` workflow again: re-run the
failed jobs, or run it by hand on `main`. The plan job reports what is missing,
and the stack skips what npm already has and adopts the existing GitHub
release. Check the state at any time with:

```sh
bun run release:remote-state
```

If the workflow cannot run, upload the missing GitHub side by hand from the
release commit, after `bun run build:cli` and `bun run release:prepare:npm`:

```sh
gh release create v0.4.0 \
  --repo mannyc2/nyc-transit-kit \
  --title "v0.4.0" \
  --notes-file release-notes/v0.4.0.md \
  --target "$(git rev-parse HEAD)" \
  dist/ntk \
  dist/ntk-release-manifest.json \
  apps/cli/schema/envelope.schema.json \
  .release/artifacts/*.tgz
```
