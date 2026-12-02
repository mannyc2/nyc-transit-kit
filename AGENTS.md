# Agent Guide

`nyc-transit-kit` is an Effect-native Bun monorepo for official NYC and MTA
transit data. The standing decisions are in `SPEC.md`; read it first.

## Layout

- `apps/cli` is the `ntk` binary, the one thing that deploys.
- `packages/` are libraries, one per provider: `soda3` (Socrata on any domain),
  `mta` and `nyc-open-data` (NYC DOT included). Each ships its test kit, real
  samples and a fake of its provider, under `src/testing/`.
- A module is a PascalCase file (`Soda3Client.ts`), imported as a namespace.
  Its test mirrors its path: `test/<Module>.test.ts`,
  `test/testing/<Kit>.test.ts`.

## Rules

- Effect is 4.1.7 stable. The installed `node_modules/effect` is the API
  authority: read `node_modules/effect/AGENTS.md` and the declarations before
  using an API. There is no vendored Effect checkout.
- Libraries peer `effect` at `~4.1.7`. The CLI pins `effect` and
  `@effect/platform-bun` through the root catalog.
- Bump `effect`, `@effect/platform-bun` and `@effect/vitest` together, alone
  in their own commit, once the nightly canary has run the checks on the new
  version (`.github/workflows/nightly.yml`). `tests/docs/effect-pins.test.ts`
  then lists every doc that still names the old one.
- Use Bun for installs, scripts, tests and builds.
- Socrata access is SODA3 only: no SODA2 helpers, `/resource/` URLs, fallbacks
  or aliases. Build SoQL with `Soql` fragments; values become SoQL literals.
- Libraries take values. No `process.env`, `Config` or `ConfigProvider` outside
  `apps/cli`, and no retries or timeouts inside a library.
- Each workspace depends only on the packages below it; see
  `allowedInternalDependencies` in `tests/architecture/helpers.ts`.
- Every module of a package is a subpath export. Import sibling packages by
  subpath and Effect by module (`effect/Effect`, never `effect`).
- Test samples are real responses in each package's `testing/Samples`; never
  hand-write one. Fakes refuse what the provider refuses, and list it in their
  `conformance`. Test HTTP with `TestHttpClient.layer`, `TestSoda3` or
  `TestMta`, and time with `TestClock`. Kits never import a test runner, and
  nothing outside `testing/` imports a kit. Mutation-check each fix.
- Record what a live request taught you about a provider in
  `docs/official-api-map.md`, with the date.
- Downstream product logic stays out; see `docs/product-boundary.md`.
- Packed manifests contain no `workspace:`, `catalog:`, `file:` or local paths.
  Internal dependencies are literal release versions.
- `@effect/tsgo` is root-only tooling. `bun install` runs `effect-tsgo patch --oxlint`,
  which patches TypeScript 7 (editor and `tsc`) and Oxlint (the Effect rules in
  `.oxlintrc.json`). `check:lint` runs Oxlint type-aware and fails on warnings;
  `check:consumers` compiles the published sources with TypeScript 5.9, the
  oldest Effect supports. Bump `@effect/tsgo`, `typescript`, `oxlint` and
  `oxlint-tsgolint` together, to versions the `@effect/tsgo` release supports,
  and mirror the pins in `tests/architecture/helpers.ts`.
- Each workspace may import only the unstable Effect modules listed for it in
  `allowedUnstableModules` (`tests/architecture/helpers.ts`); the editor and
  Oxlint read `allowedUnstableApis` in `tsconfig.json`. Add a new one to both,
  listing it only for the workspace that needs it. Experimental modules go in
  a published package only when listed for its workspace in
  `allowedExperimentalModules` and in `allowedExperimentalApis`; today that is
  `effect/protobuf`, `effect/encoding/Zip` and `effect/encoding/Xml` for mta.
- Effect DevTools runs only from the unpublished dev entry,
  `apps/cli/scripts/dev.ts` (`bun run dev:devtools -- <args>`). It and
  `src/bin.ts` both run `src/Main.ts`, the one composition root, and a test
  keeps DevTools out of `dist/ntk` and every published module.
- When the `--json` envelope changes, bump `schemaVersion` and run
  `bun run apps/cli/scripts/schema.ts`. A new command, flag or environment
  variable gets its line in `docs/api-reference.md`; `tests/docs` fails until
  it does.
- Releases are the Alchemy stack in `alchemy.run.ts`, deployed only by
  `release.yml`; `alchemy.repo.ts` holds the repository settings, deployed by
  hand. `alchemy` and `@alchemy.run/github` are betas: pin both exactly, to the
  same version, and upgrade them together. Run Alchemy through the root scripts,
  which turn its telemetry off. A version bump adds `release-notes/v<version>.md`.

## Verify Before Handing Off

```sh
bun install
bun run check
bun run build:cli
./dist/ntk --version --json
```

Use `bun --bun vitest run <path>` for focused loops. Release staging
(`bun run release:prepare:npm`, `bun run check:npm-stage`) may contact npm; run
it for releases, not in the inner loop.
