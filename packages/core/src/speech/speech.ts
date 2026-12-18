export { Voice } from "./voice.ts"
export { Lexicon, lexicon, Pronunciation, Word, word, type Words } from "./pronunciation.ts"

/**
 * A sound to write down: one channel of samples, and its language when it's known.
 *
 * @category hearing
 */
export interface Sound {
  readonly samples: Float32Array
  readonly sampleRate: number
  /** An ISO 639-1 code, such as `en` or `es`; without one, the model tells. */
  readonly language?: string | undefined
}
