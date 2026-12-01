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
  `.oxlintrc.json`). Bump `@effect/tsgo`, `typescript`, `oxlint` and
  `oxlint-tsgolint` together, to versions the `@effect/tsgo` release supports.
- `tools/release` is a standalone package with its own lockfile, so the release
  runner can stay on the Effect beta that `ts-release` 0.0.7 needs. Keep it out
  of the workspace until `ts-release` is upgraded.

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
