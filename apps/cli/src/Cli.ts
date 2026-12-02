/**
 * The `ntk` command tree and one run of it.
 */
import * as Cause from "effect/Cause"
import * as CliConfig from "effect/cli/CliConfig"
import * as CliError from "effect/cli/CliError"
import * as CliOutput from "effect/cli/CliOutput"
import * as Command from "effect/cli/Command"
import * as Completions from "effect/cli/Completions"
import * as Flag from "effect/cli/Flag"
import * as GlobalFlag from "effect/cli/GlobalFlag"
import * as Effect from "effect/Effect"
import * as Headers from "effect/http/Headers"
import * as Layer from "effect/Layer"
import * as Ref from "effect/Ref"
import * as References from "effect/References"
import * as BuildInfo from "./BuildInfo"
import * as Cache from "./Cache"
import { mtaCommand } from "./commands/Mta"
import { nycDotCommand, nycOpenDataCommand } from "./commands/NycOpenData"
import { catalogCommand, socrataCommand } from "./commands/Socrata"
import { type ApiFamily, schemaVersion } from "./Envelope"
import * as Files from "./Files"
import * as Http from "./Http"
import { mcpCommand } from "./Mcp"
import * as Output from "./Output"

// `run` reads these from argv because they also decide how parse errors are
// reported. Declaring them here documents them in --help and lets any command accept them.
const jsonFlag = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDescription("Write exactly one JSON envelope to stdout instead of readable output."),
    Flag.withDefault(false)
  )
})

const dryRunFlag = GlobalFlag.Setting("dry-run")({
  flag: Flag.Boolean("dry-run").pipe(
    Flag.withDescription("Print the HTTP requests a command would send, and send none."),
    Flag.withDefault(false)
  )
})

/**
 * The built-in global flags `run` accepts: `--help`, `--version` and
 * `--log-level`, without effect/cli's `--wizard` and `--completions`, which ntk
 * never documented. Pass them to `CommandSpec.resolve` along with `command`.
 */
export const builtIns = [GlobalFlag.Help, GlobalFlag.Version, GlobalFlag.LogLevel]

const cacheCommand = Command.make("cache").pipe(
  Command.withShortDescription("ntk's cache of Discovery answers."),
  Command.withSubcommands([
    Command.make("clear", {}, () =>
      Cache.clear.pipe(Effect.flatMap((directory) => Output.success("cli", { cleared: directory })))
    ).pipe(Command.withShortDescription("Remove the cache directory."))
  ])
)

const completionsCommand = Command.make(
  "completions",
  {
    shell: Flag.Literals("shell", ["bash", "zsh", "fish"]).pipe(
      Flag.withDescription("Shell to print the completion script for.")
    )
  },
  // Typed, because the script is generated from the tree this command belongs to. Its
  // install comment names effect/cli's --completions flag, which ntk does not have.
  ({ shell }): Effect.Effect<void, never, Output.Output> =>
    Output.success(
      "cli",
      Completions.generate("ntk", shell, Completions.fromCommand(command)).replaceAll(
        `ntk --completions ${shell}`,
        `ntk completions --shell ${shell}`
      )
    )
).pipe(Command.withShortDescription("Print a shell completion script."))

export const command = Command.make("ntk").pipe(
  Command.withDescription(
    "Official NYC and MTA transit data: Socrata SODA3, MTA GTFS feeds and NYC DOT datasets."
  ),
  Command.withGlobalFlags([jsonFlag, dryRunFlag]),
  Command.withSubcommands([
    socrataCommand,
    catalogCommand,
    mtaCommand,
    nycOpenDataCommand,
    nycDotCommand,
    mcpCommand,
    cacheCommand,
    completionsCommand
  ])
)

const families = {
  socrata: "socrata",
  catalog: "socrata",
  mta: "mta",
  "nyc-open-data": "nyc-open-data",
  "nyc-dot": "nyc-dot"
} satisfies Record<string, ApiFamily>

const familyOf = (args: ReadonlyArray<string>): ApiFamily => {
  const name = args.find((arg): arg is keyof typeof families => Object.hasOwn(families, arg))
  return name === undefined ? "cli" : families[name]
}

const helpText = CliOutput.defaultFormatter({ colors: false })

// effect/cli answers --help, --version and a missing subcommand through the presenter.
// Readable mode prints what effect/cli prints, except the version, which stays `ntk 0.3.0`
// rather than `ntk v0.3.0`.
const presenter = (json: boolean) =>
  Layer.effect(
    CliOutput.Presenter,
    Effect.map(Output.Output, (output) => ({
      present: (event: CliOutput.Presenter.Event) => {
        if (event._tag === "Version") {
          return output.success(
            "cli",
            json
              ? {
                  binary: "ntk",
                  version: event.version,
                  schemaVersion,
                  commit: BuildInfo.commit,
                  buildTarget: BuildInfo.buildTarget
                }
              : `ntk ${event.version}`
          )
        }
        if (!json) return CliOutput.defaultPresenter.present(event)
        // Help shown for a missing subcommand comes with a ShowHelp failure, which `run`
        // answers with an error envelope.
        return event._tag === "Help" && event.reason === "Requested"
          ? output.success(familyOf(event.commandPath), {
              help: helpText.formatHelpDoc(event.helpDoc)
            })
          : Effect.void
      }
    }))
  )

/**
 * One CLI run against the `HttpClient` and platform services in context.
 * `--json` and `--dry-run` are read from argv first because they decide how
 * everything after them is reported, parse errors included. A command answers
 * with one result even when it dies, and logs go to stderr, so stdout holds
 * nothing but that result.
 */
export const run = Effect.fn("Cli.run")(function* (args: ReadonlyArray<string>) {
  const json = args.includes("--json")
  const dryRun = args.includes("--dry-run")
  const apiFamily = familyOf(args)
  const output = json ? Output.layerJson : Output.layerHuman

  const recorded = yield* Ref.make<ReadonlyArray<Http.RecordedRequest>>([])
  const io = dryRun
    ? Layer.mergeAll(
        Http.dryRun.pipe(Layer.provide(Layer.succeed(Http.DryRun, recorded))),
        Files.dryRun
      )
    : Http.live
  const parsed = Command.runWith(command, { version: BuildInfo.version, renderErrors: !json })(
    args
  ).pipe(Effect.provide(Layer.merge(CliConfig.layer({ builtIns }), presenter(json))))

  return yield* parsed.pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        const requests = yield* Ref.get(recorded)
        if (requests.length > 0) {
          return yield* Output.success(apiFamily, { dryRun: true, requests })
        }
        if (!json && CliError.isCliError(error) && error._tag === "ShowHelp") {
          // effect/cli has already printed the help and the parse errors.
          return yield* error
        }
        yield* Output.failure(apiFamily, Output.errorDetail(error))
        return yield* new Output.Reported()
      })
    ),
    // Effect.catch skips defects, so without this a dying command would print no envelope.
    Effect.catchCauseFilter(Cause.findDefect, (defect, cause) =>
      Effect.logError(cause).pipe(
        Effect.andThen(Output.failure(apiFamily, Output.defectDetail(defect))),
        Effect.andThen(Effect.fail(new Output.Reported()))
      )
    ),
    Effect.provide(Layer.mergeAll(output, io)),
    Effect.provideService(References.LogToStderr, true),
    // Printed headers redact the names listed here, and a custom list replaces the defaults.
    Effect.updateService(Headers.CurrentRedactedNames, (names) => [...names, "x-app-token"])
  )
})
