// Generates packages/mta/src/internal/GtfsRealtimeDescriptor.ts from the vendored .proto files in
// packages/mta/proto: the FileDescriptorProto literals effect/protobuf decodes with, and a type for
// each message. Run from the repository root after changing a .proto file:
//
//   bun run scripts/generate-gtfs-realtime-descriptor.ts
//
// protobufjs, a root devDependency, parses the .proto text; nothing published imports it.
import { join } from "node:path"
import * as ProtobufDescriptor from "effect/protobuf/ProtobufDescriptor"
import type * as ProtobufDescriptorProto from "effect/protobuf/ProtobufDescriptorProto"
import * as Result from "effect/Result"
import protobuf from "protobufjs"

const rootPath = new URL("../", import.meta.url).pathname
const protoPath = join(rootPath, "packages/mta/proto")
const outputPath = join(rootPath, "packages/mta/src/internal/GtfsRealtimeDescriptor.ts")

/** Each vendored file, the export that holds its descriptor, and where it came from. */
const files = [
  {
    file: "gtfs-realtime.proto",
    exportName: "gtfsRealtime",
    dependency: [],
    source: "https://github.com/google/transit/blob/master/gtfs-realtime/proto/gtfs-realtime.proto",
    notice: "Copyright 2015 The GTFS Specifications Authors, under the Apache License 2.0."
  },
  {
    file: "nyct-subway.proto",
    exportName: "nyctSubway",
    dependency: ["gtfs-realtime.proto"],
    source: "https://api.mta.info/nyct-subway.proto.txt",
    notice: "Published by MTA New York City Transit."
  }
] as const

const root = new protobuf.Root()
// Every import names a vendored file by its base name.
root.resolvePath = (_origin, target) => join(protoPath, target.split("/").pop() ?? target)
root.loadSync(
  files.map(({ file }) => file),
  { keepCase: true }
)
root.resolveAll()

const scalarTypes: Readonly<Record<string, number>> = {
  double: 1,
  float: 2,
  int64: 3,
  uint64: 4,
  int32: 5,
  fixed64: 6,
  fixed32: 7,
  bool: 8,
  string: 9,
  bytes: 12,
  uint32: 13,
  sfixed32: 15,
  sfixed64: 16,
  sint32: 17,
  sint64: 18
}
const TYPE_MESSAGE = 11
const TYPE_ENUM = 14

// protoc's ToJsonName: drop each underscore and capitalize the letter after it.
const jsonName = (name: string) => name.replace(/_(.)/g, (_, next: string) => next.toUpperCase())

const fileOf = (object: protobuf.ReflectionObject) => (object.filename ?? "").split("/").pop()

// protobufjs gives a field declared by an extension a sister field in its extendee; skip those.
// In field-number order, which toJson keeps for its keys, as protobuf.js wrote them.
const ownFields = (type: protobuf.Type) =>
  type.fieldsArray
    .filter((field) => field.declaringField === null && !field.name.startsWith("."))
    .toSorted((a, b) => a.id - b.id)

const fieldProto = (field: protobuf.Field) => {
  const resolved = field.resolvedType
  const proto: Record<string, unknown> = {
    name: field.name,
    number: field.id,
    label: field.rule === "repeated" ? 3 : field.rule === "required" ? 2 : 1,
    type:
      resolved instanceof protobuf.Type
        ? TYPE_MESSAGE
        : resolved instanceof protobuf.Enum
          ? TYPE_ENUM
          : scalarTypes[field.type]
  }
  if (proto.type === undefined) throw new Error(`No descriptor type for ${field.fullName}`)
  if (resolved !== null) proto.type_name = resolved.fullName
  if (field.extend !== undefined) proto.extendee = `.${field.extend.replace(/^\./, "")}`
  const fallback = field.options?.default
  if (fallback !== undefined) proto.default_value = String(fallback)
  proto.json_name = jsonName(field.name)
  return proto
}

const enumProto = (enumeration: protobuf.Enum) => ({
  name: enumeration.name,
  value: Object.entries(enumeration.values).map(([name, number]) => ({ name, number }))
})

const messageProto = (type: protobuf.Type): Record<string, unknown> => {
  const nested = type.nestedArray
  const message: Record<string, unknown> = {
    name: type.name,
    field: ownFields(type).map(fieldProto)
  }
  const messages = nested.filter((child) => child instanceof protobuf.Type)
  const enums = nested.filter((child) => child instanceof protobuf.Enum)
  if (messages.length > 0) message.nested_type = messages.map(messageProto)
  if (enums.length > 0) message.enum_type = enums.map(enumProto)
  // protobufjs keeps `extensions 1000 to 1999` inclusive; a descriptor's end is exclusive.
  const ranges = type.extensions ?? []
  if (ranges.length > 0) {
    message.extension_range = ranges.map(([start, end]) => ({ start, end: Number(end) + 1 }))
  }
  return message
}

/** The top-level definitions one file declares, wherever they sit in the merged root. */
const declaredIn = (file: string) => {
  const found: Array<protobuf.ReflectionObject> = []
  const visit = (namespace: protobuf.NamespaceBase) => {
    for (const child of namespace.nestedArray) {
      if (
        child instanceof protobuf.Type ||
        child instanceof protobuf.Enum ||
        child instanceof protobuf.Field
      ) {
        if (fileOf(child) === file) found.push(child)
      } else if (child instanceof protobuf.Namespace) {
        visit(child)
      }
    }
  }
  visit(root)
  return found
}

const fileProto = ({
  file,
  dependency
}: (typeof files)[number]): ProtobufDescriptorProto.FileDescriptorProto => {
  const declared = declaredIn(file)
  const packages = new Set(declared.map((object) => object.parent?.fullName.replace(/^\./, "")))
  const [packageName = ""] = packages
  if (packages.size > 1)
    throw new Error(`${file} declares definitions in ${[...packages].join(", ")}`)
  const proto: Record<string, unknown> = {
    name: file,
    ...(packageName === "" ? {} : { package: packageName }),
    ...(dependency.length === 0 ? {} : { dependency }),
    message_type: declared.filter((object) => object instanceof protobuf.Type).map(messageProto),
    syntax: "proto2"
  }
  const enums = declared.filter((object) => object instanceof protobuf.Enum)
  if (enums.length > 0) proto.enum_type = enums.map(enumProto)
  const extensions = declared.filter((object) => object instanceof protobuf.Field)
  if (extensions.length > 0) proto.extension = extensions.map(fieldProto)
  return proto as ProtobufDescriptorProto.FileDescriptorProto
}

const protos = files.map(fileProto)
// The descriptors must resolve, or the module fails at import.
const registry = Result.getOrThrow(ProtobufDescriptor.make(protos))

// --- types --------------------------------------------------------------------------------------

const typeName = (descriptor: { readonly typeName: string }) =>
  descriptor.typeName
    .replace(/^transit_realtime\./, "")
    .split(".")
    .join("_")

const valueType = (type: ProtobufDescriptor.ValueType): string => {
  switch (type.kind) {
    case "message":
      return typeName(type.message)
    case "enum":
      return type.enum.values.map((value) => String(value.number)).join(" | ")
    case "scalar":
      switch (type.scalar) {
        case "bool":
          return "boolean"
        case "string":
          return "string"
        case "bytes":
          return "Uint8Array"
        case "int64":
        case "uint64":
        case "sint64":
        case "fixed64":
        case "sfixed64":
          return type.jsType
        default:
          return "number"
      }
  }
}

const messageType = (message: ProtobufDescriptor.MessageDescriptor) => {
  const lines = message.fields.map((field) => {
    if (field.kind === "map") throw new Error(`Maps are not generated: ${field.name}`)
    if (field.kind === "list")
      return `  readonly ${field.name}: ReadonlyArray<${valueType(field.type)}>`
    const optional = field.presence === "required" ? "" : "?"
    return `  readonly ${field.name}${optional}: ${valueType(field.type)}`
  })
  return `/** \`${message.typeName}\`. */\nexport type ${typeName(message)} = {\n${lines.join("\n")}\n}`
}

const allMessages = (messages: ReadonlyArray<ProtobufDescriptor.MessageDescriptor>) =>
  messages.flatMap(
    (message): Array<ProtobufDescriptor.MessageDescriptor> => [
      message,
      ...allMessages(message.messages)
    ]
  )

const types = registry.files.flatMap((file) => allMessages(file.messages).map(messageType))

const literal = (value: unknown) => JSON.stringify(value)

const output = `/**
 * GTFS-realtime and its NYCT subway extension as effect/protobuf descriptors, with a type for each
 * message: 64-bit integers are bigints, enums their numbers. Generated by
 * scripts/generate-gtfs-realtime-descriptor.ts from packages/mta/proto; do not edit.
 *
${files.map(({ file, notice, source }) => ` * - ${file}: ${source}\n *   ${notice}`).join("\n")}
 *
 * @internal
 */
import type * as ProtobufDescriptorProto from "effect/protobuf/ProtobufDescriptorProto"

${files.map(({ exportName }, index) => `export const ${exportName}: ProtobufDescriptorProto.FileDescriptorProto = ${literal(protos[index])}`).join("\n\n")}

${types.join("\n\n")}
`

await Bun.write(outputPath, output)
const biome = Bun.spawnSync(["bun", "x", "biome", "format", "--write", outputPath], {
  cwd: rootPath,
  stderr: "inherit"
})
if (!biome.success) process.exit(1)
console.log(`Wrote ${outputPath}`)
