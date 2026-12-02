/**
 * The GitHub settings the release depends on, kept in code:
 *
 *   1. the `release` environment that `.github/workflows/release.yml` publishes from accepts runs
 *      from `main` only. It has no reviewers, so a version bump publishes once it merges.
 *   2. a ruleset on the default branch requires CI's `check` job and blocks force pushes and
 *      deletion, so every commit the release workflow sees passed CI.
 *
 * The owner runs it from their own machine, not from CI: a workflow's `GITHUB_TOKEN` cannot change
 * repository settings. Preview with `bun run repo:plan`, apply with `bun run repo:deploy`, each
 * with `GITHUB_TOKEN` set to a token with admin rights on the repository
 * (`GITHUB_TOKEN=$(gh auth token)`). State lives in the git-ignored `.alchemy/` folder, and a
 * fresh checkout adopts the existing settings. Secrets stay out of it: Alchemy's local state would
 * hold their values in plain text, so set them with `gh secret set`.
 */
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as RemovalPolicy from "alchemy/RemovalPolicy"
import * as Effect from "effect/Effect"
import { owner, repository } from "./scripts/release"

/** The check run that CI's `check` job reports, from `.github/workflows/ci.yml`. */
const ciCheck = "check"

/** GitHub Actions' app id, so only a check run from Actions satisfies the rule. */
const githubActionsAppId = 15368

export default Alchemy.Stack(
  "Repository",
  {
    providers: GitHub.providers(),
    state: Alchemy.localState()
  },
  Effect.gen(function* () {
    const ruleset = yield* GitHub.Ruleset("default-branch", {
      owner,
      repository,
      name: "Protect the default branch",
      target: "branch",
      conditions: { include: ["~DEFAULT_BRANCH"] },
      requiredStatusChecks: {
        checks: [{ context: ciCheck, integrationId: githubActionsAppId }]
      },
      nonFastForward: true,
      deletion: true
    })

    const release = yield* GitHub.Environment("release", {
      owner,
      repository,
      name: "release",
      deploymentBranchPolicy: { customBranchPolicies: ["main"] }
    }).pipe(RemovalPolicy.retain())

    return { ruleset: ruleset.name, environment: release.htmlUrl }
  })
)
