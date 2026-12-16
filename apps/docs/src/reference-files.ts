import { Data, Effect, FileSystem, Result, Schema } from "effect"
import type * as Markdown from "effect/ui/html/Markdown"
import { MarkdownParser } from "effect/ui/html"
import { Group, Kind, type Module } from "./reference.ts"

// The API reference as a version of corte ships it: `docs.json`, which scripts/api.ts writes from
// the TSDoc and `corte docs` reads. The site reads the same file, from this checkout for the next
// version and from the released package for the released one, so each shows its own API.

/** A `docs.json` the site can't read, or TSDoc in it that isn't Markdown. */
export class ReferenceFileError extends Data.TaggedError("ReferenceFileError")<{
  readonly file: string
  readonly message: string
  readonly cause?: unknown
}> {}

/** The part of `docs.json` the site shows; the rest, what goes inside each export, is `corte docs`'. */
const Shipped = Schema.Struct({
  /** The version of corte it describes. */
  corte: Schema.String,
  modules: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      group: Group,
      summary: Schema.String,
      categories: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          entries: Schema.Array(
            Schema.Struct({ name: Schema.String, kind: Kind, signature: Schema.String, doc: Schema.String }),
          ),
        }),
      ),
    }),
  ),
})

/** A version's API reference, by its `docs.json`: the version it describes, and its modules as the pages show them. */
export const readReference = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  const shipped = yield* Schema.decodeEffect(Schema.fromJsonString(Shipped))(yield* fs.readFileString(file)).pipe(
    Effect.mapError(
      (cause) =>
        new ReferenceFileError({
          file,
          message: `${file} isn't the docs.json the site reads: ${cause.message}`,
          cause,
        }),
    ),
  )
  const parse = (text: string, owner: string): Effect.Effect<Markdown.Document, ReferenceFileError> =>
    Result.match(Result.try({ try: () => MarkdownParser.parseMarkdown(text), catch: (cause) => cause }), {
      onSuccess: Effect.succeed,
      onFailure: (cause) =>
        Effect.fail(
          new ReferenceFileError({
            file,
            message: `${file}: ${owner}'s TSDoc isn't Markdown: ${String(cause)}`,
            cause,
          }),
        ),
    })
  const modules = yield* Effect.forEach(shipped.modules, (module) =>
    Effect.gen(function* () {
      const categories = yield* Effect.forEach(module.categories, (category) =>
        Effect.map(
          Effect.forEach(category.entries, (entry) =>
            Effect.map(parse(entry.doc, `${module.name}.${entry.name}`), (doc) => ({ ...entry, doc })),
          ),
          (entries) => ({ name: category.name, entries }),
        ),
      )
      const reference: Module = {
        slug: module.name.toLowerCase(),
        name: module.name,
        group: module.group,
        summary: yield* parse(module.summary, module.name),
        categories,
      }
      return reference
    }),
  )
  return { version: shipped.corte, modules }
})
