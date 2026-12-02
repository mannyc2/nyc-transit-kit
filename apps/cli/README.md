# @nyc-transit-kit/cli

`ntk`, a Bun CLI for official NYC and MTA transit data.

```sh
bun add -d @nyc-transit-kit/cli
export SOCRATA_APP_TOKEN=...

bunx ntk nyc-dot dataset query --name traffic-speeds --select "link_name, speed LIMIT 5"
bunx ntk mta gtfs-rt probe --feed subway-ace --json
bunx ntk mta elevator-escalator --feed elevator-escalator-current --json
bunx ntk mta gtfs-static table --feed lirr --table routes --limit 5 --json
```

- `--json` writes exactly one envelope, `{ ok, data | error, meta }`, to stdout,
  `--help` included. Readable output is not a contract. The envelope's JSON
  Schema ships in this package as `@nyc-transit-kit/cli/envelope.schema.json`
  and with each GitHub release as `envelope.schema.json`; its source is
  [`apps/cli/schema/envelope.schema.json`](https://github.com/mannyc2/nyc-transit-kit/blob/main/apps/cli/schema/envelope.schema.json).
- `--dry-run` prints the requests a command would send, with the token
  redacted. It sends nothing and writes nothing.
- `--log-level <all|trace|debug|info|warn|error|fatal|none>` sets the lowest
  level of log line written. Logs go to stderr, so stdout holds only the result.
- `ntk completions --shell <bash|zsh|fish>` prints a shell completion script.
- `SOCRATA_APP_TOKEN` is the default for `--app-token`. SODA3 query and export
  refuse requests without one.
- Downloads are written beside their destination and renamed, so a failed run
  leaves no file at the destination. A GTFS static zip that S3 sent with an
  ETag is the exception: what arrived stays beside it as
  `.<file>.ntk-partial-<ETag>`, and the next `fetch` asks only for the rest.
- `dataset info` keeps Discovery's answer for an hour in `~/.cache/ntk`;
  `--refresh` asks again, and `ntk cache clear` removes the directory.
- `ntk mcp` serves the read commands as MCP tools over stdio, with SODA3 query
  only when an app token is set.

The npm package needs Bun at runtime. GitHub releases also carry a compiled
`ntk` binary that needs nothing installed.

## Environment

| Variable | Effect |
| --- | --- |
| `SOCRATA_APP_TOKEN` | The default for `--app-token`. |
| `XDG_CACHE_HOME`, `HOME` | Where `dataset info` keeps Discovery's answers: `$XDG_CACHE_HOME/ntk`, else `~/.cache/ntk` (`~/Library/Caches/ntk` on macOS). |
| `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` | `otlp` exports that signal, if an endpoint is set too. Unset, nothing is exported. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | The collector's base URL; ntk adds `/v1/traces`, `/v1/metrics` or `/v1/logs`. `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` gives one signal's full URL. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, the default, or `http/json`. Effect has no gRPC exporter. |
| `OTEL_EXPORTER_OTLP_HEADERS` | Headers sent with every export, such as `authorization=Bearer%20...`; `OTEL_EXPORTER_OTLP_<SIGNAL>_HEADERS` for one signal. |
| `OTEL_SDK_DISABLED` | `true` turns every export off. |

Compression, timeouts and batching follow the other standard variables:
`OTEL_EXPORTER_OTLP_COMPRESSION`, `OTEL_EXPORTER_OTLP_TIMEOUT`, their
per-signal forms, `OTEL_BSP_*`, `OTEL_BLRP_*` and `OTEL_METRIC_EXPORT_*`.
Exports use their own client, outside the retries, timeouts and `--dry-run`.
A malformed variable turns export off with a warning on stderr, and the
command runs as usual. Spans name datasets and feeds, never tokens or keys,
and providers never receive trace headers. Metrics count each HTTP attempt
(`ntk_http_requests`) and time it (`ntk_http_request_duration`), by method,
host, and status or error type.

See the [command and error-code reference](https://github.com/mannyc2/nyc-transit-kit/blob/main/docs/api-reference.md#cli).
