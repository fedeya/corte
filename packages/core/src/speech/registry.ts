import * as Kitten from "./kitten.ts"
import * as Kokoro from "./kokoro.ts"
import type * as Models from "./model.ts"
import * as Supertonic from "./supertonic.ts"
import type { Model } from "./speech.ts"

// Each speech model by its name: what `Speech.model` speaks with and `corte install speech` downloads.
export const registry = {
  "supertonic-3": Supertonic.model,
  kokoro: Kokoro.model,
  "kitten-nano": Kitten.model,
} satisfies {
  readonly [M in Model]: Models.Model
}
