import * as Schema from "effect/Schema"

/**
 * A voice made from a description in words, as a casting director describes the actor a role
 * needs: `Speech.designed("an old pirate captain, deep and gravelly, slightly drunk")`. It is a
 * `voice` for the models that can say it: Qwen3-TTS makes it anew for each line, so each line can
 * take a `direction`; Chatterbox copies it from a recording Qwen3-TTS makes of it once, so every
 * line is the same voice, acted only by its `intensity`. Write the description in English, the
 * language Qwen3-TTS was taught to read one in, whatever language the lines are in. Another
 * `audition` of the same description is another voice for it: 1 unless set.
 *
 * @category voices
 */
export class Designed extends Schema.TaggedClass<Designed, { readonly brand: unique symbol }>()("Designed", {
  /** Who it is, in words: age, timbre, accent, manner. */
  description: Schema.String,
  /** Which of the voices the description could be: 1 unless set, a whole number from 1. */
  audition: Schema.Finite,
}) {}

/**
 * A voice made from a description in words, for `Speech.model`'s `voice`: Qwen3-TTS says each line
 * in it, Chatterbox copies it. `audition` picks another voice for the same description, as a casting
 * call hears several actors: change it to hear another, and keep the one you like.
 *
 * ```ts
 * import { Speech } from "corte-video"
 *
 * class Pirate extends Speech.Voice<Pirate>()("film/Pirate", { speaker: "PIRATE", acts: ["direction"] }) {}
 *
 * export const cast = Pirate.toLayer(
 *   Speech.model("qwen3-tts", {
 *     voice: Speech.designed("An old pirate captain with a deep, gravelly, raspy voice, slightly drunk.", {
 *       audition: 2,
 *     }),
 *     language: "es",
 *   }),
 * )
 * ```
 *
 * @category voices
 */
export const designed = (description: string, options?: { readonly audition?: number | undefined }): Designed =>
  new Designed({ description, audition: options?.audition ?? 1 }, { disableChecks: true })
