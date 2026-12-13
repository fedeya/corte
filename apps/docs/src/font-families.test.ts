import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { familiesOf } from "./font-families.ts"
import { FontFamily } from "./reference.ts"

const record = Schema.encodeSync(Schema.fromJsonString(FontFamily))
const script = record({
  name: "Molle",
  style: "handwriting",
  designers: ["Elena Albertoni"],
  weights: [],
  italic: [400],
})
const title = record({
  name: "Title",
  style: "display",
  designers: ["Lee, Kim", "Rao"],
  weights: [400, 700],
  italic: [],
})

it.effect("orders metadata by constructor name and preserves designer names and italic-only families", () =>
  Effect.gen(function* () {
    const rows = yield* familiesOf(`${title}\n${script}\n`, ["Molle", "Title"])
    expect(rows[0]).toMatchObject({ name: "Molle", weights: [], italic: [400] })
    expect(rows[1]?.designers).toEqual(["Lee, Kim", "Rao"])
  }),
)

it.effect("rejects stale or duplicate records instead of showing a partial table", () =>
  Effect.gen(function* () {
    for (const source of [title, `${title}\n${title}`, `${script}\n${title}`]) {
      const error = yield* Effect.flip(familiesOf(source, ["Title", "Other"]))
      expect(error).toMatchObject({ _tag: "FontFamilyError" })
    }
  }),
)
