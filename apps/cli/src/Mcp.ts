/**
 * `ntk mcp`: ntk's read commands as tools for MCP clients, over stdio, in the
 * one CLI binary. Stdout carries only JSON-RPC, so logs go to stderr. The tool
 * list is built from the layers provided: the SODA3 query tool is offered only
 * with an app token. When stdin ends, the server answers what it has read and
 * interrupts the run with exit code 0 (`Runtime.InterruptExitCode`), so no
 * envelope follows the JSON-RPC.
 */
import * as Soda3Client from "@nyc-transit-kit/soda3/Soda3Client"
import * as McpProtocol from "effect/ai/McpProtocol"
import * as McpServer from "effect/ai/McpServer"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import type * as Redacted from "effect/Redacted"
import * as BuildInfo from "./BuildInfo"
import { appTokenFlag } from "./commands/Shared"
import * as Tools from "./McpTools"

/** The MCP revisions served, newest first. */
export const protocols = [
  McpProtocol.v2026_07_28,
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_06_18
] as const

/** The tools to serve: the open ones always, and SODA3 query only with an app token. */
export const registrations = (appToken: Option.Option<Redacted.Redacted>) =>
  Layer.mergeAll(
    McpServer.toolkit(Tools.OpenTools).pipe(Layer.provide(Tools.OpenToolsLive)),
    Option.match(appToken, {
      onNone: () => Layer.empty,
      onSome: (token) =>
        McpServer.toolkit(Tools.QueryTools).pipe(
          Layer.provide(Tools.QueryToolsLive),
          Layer.provide(Soda3Client.layer({ appToken: token }))
        )
    })
  )

const instructions =
  "Read-only NYC and MTA open data. Find a dataset with catalog_search, read its columns with dataset_info, then query it with soda3_query, which needs SOCRATA_APP_TOKEN. Rows are capped at `limit`."

export const mcpCommand = Command.make(
  "mcp",
  { appToken: appTokenFlag.pipe(Flag.optional) },
  ({ appToken }) =>
    Layer.launch(
      McpServer.layerStdio({
        name: "ntk",
        version: BuildInfo.version,
        protocols,
        instructions,
        registrations: registrations(appToken)
      })
    ).pipe(Effect.orDie)
).pipe(Command.withShortDescription("Serve ntk's read commands to MCP clients over stdio."))
