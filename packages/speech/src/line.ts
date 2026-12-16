import type { Word } from "@corte/core/Speech"

/**
 * A line as a voice says it. Every voice is asked for its text, its pace and how it's acted, which
 * is `Speech.Voice.Line`; a model's voice adds the model, voice and language it's cast with.
 */
export interface Line {
  readonly text: string
  readonly model?: string
  readonly voice?: string
  readonly language?: string
  readonly speed?: number
  readonly intensity?: number
  readonly direction?: string
  /** For a model that makes its voice from a description: who says it, and which audition. */
  readonly description?: string
  readonly audition?: number
  /** The line in parts, when a word in it is pronounced. */
  readonly parts?: ReadonlyArray<string | Word>
}
