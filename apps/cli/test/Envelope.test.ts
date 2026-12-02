import * as BunServices from "@effect/platform-bun/BunServices"
import { describe, expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as JsonPatch from "effect/JsonPatch"
import * as Schema from "effect/Schema"
import { envelopeJsonSchema, envelopeSchemaPath } from "../scripts/schema"

const readJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))
const asJson = Schema.decodeUnknownEffect(Schema.Json)

describe("Envelope", () => {
  it.effect("ships as JSON Schema in schema/envelope.schema.json", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const committed = yield* readJson(yield* fs.readFileString(envelopeSchemaPath))
      const current = yield* asJson(envelopeJsonSchema())
      // Each operation names a pointer that moved. Regenerate with
      // `bun run apps/cli/scripts/schema.ts`, and bump schemaVersion if the envelope changed.
      expect(JsonPatch.get(committed, current)).toEqual([])
    }).pipe(Effect.provide(BunServices.layer))
  )
})
