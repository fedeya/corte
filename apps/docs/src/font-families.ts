import { Data, Effect, Schema } from "effect"
import { FontFamily } from "./reference.ts"

/** The generated family list and the reference must cover the same constructors. */
export class FontFamilyError extends Data.TaggedError("FontFamilyError")<{ readonly message: string }> {}

/** The Google Fonts table reads generated records independently of the prose in the reference. */
export const familiesOf = Effect.fnUntraced(function* (source: string, names: ReadonlyArray<string>) {
  const records = source.trimEnd().split("\n")
  const entries = yield* Schema.decodeEffect(Schema.Array(Schema.fromJsonString(FontFamily)))(records)
  const byName = new Map(entries.map((family) => [family.name, family]))
  if (entries.length !== names.length || byName.size !== entries.length) {
    return yield* new FontFamilyError({
      message: "Google Fonts metadata is out of sync with the API. Run bun run google-fonts and rebuild the reference.",
    })
  }
  return yield* Effect.forEach(names, (name) => {
    const family = byName.get(name)
    return family === undefined
      ? Effect.fail(
          new FontFamilyError({
            message: `Missing metadata for GoogleFonts.${name}. Run bun run google-fonts and rebuild the reference.`,
          }),
        )
      : Effect.succeed(family)
  })
})
