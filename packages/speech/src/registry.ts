import * as Chatterbox from "./chatterbox.ts"
import * as Kitten from "./kitten.ts"
import * as Kokoro from "./kokoro.ts"
import * as Qwen from "./qwen.ts"
import type * as Models from "./model.ts"
import * as Supertonic from "./supertonic.ts"
import type { Cast, Model } from "./speech.ts"

// With a model chosen at run time, a setting is safe only if every possible model accepts it.
export type Shared<M extends Model, P extends keyof Cast[Model], Value = Cast[M][P]> = Value extends unknown
  ? [M] extends [{ [K in M]: Value extends Cast[K][P] ? K : never }[M]]
    ? Value
    : never
  : never

/** Each speech model by its name, acting what its `Cast` entry says it acts. */
export type Registry = { readonly [M in Model]: Models.Model<Shared<M, "acts">> }

// What `Speech.model` speaks with and `corte install speech` downloads. Typed as `Registry`, so a
// model's entry, picked by a name `Speech.model` is generic in, still acts what its `Cast` says.
export const registry: Registry = {
  "supertonic-3": Supertonic.model,
  kokoro: Kokoro.model,
  "kitten-nano": Kitten.model,
  chatterbox: Chatterbox.model,
  "qwen3-tts": Qwen.model,
}
