// Writes schema/envelope.schema.json, the JSON Schema of what `ntk --json` prints, from
// `Envelope`. Run it after changing the envelope: `bun run apps/cli/scripts/schema.ts`.
// apps/cli/test/Envelope.test.ts fails until the file matches.
import { fileURLToPath } from "node:url"
import * as Schema from "effect/Schema"
import { Envelope } from "../src/Envelope"

export const envelopeSchemaPath = fileURLToPath(
  new URL("../schema/envelope.schema.json", import.meta.url)
)

/** The envelope as printed, a draft 2020-12 document that stands alone. */
export const envelopeJsonSchema = () =>
  Schema.toStandardJSONSchemaV1(Envelope)["~standard"].jsonSchema.input({
    target: "draft-2020-12"
  })

if (import.meta.main) {
  await Bun.write(envelopeSchemaPath, JSON.stringify(envelopeJsonSchema()))
  // Formatted as `check:style` expects. Bun.$ throws when Biome fails.
  await Bun.$`${process.execPath} x biome format --write ${envelopeSchemaPath}`.quiet()
  console.log(`Wrote ${envelopeSchemaPath}`)
}
