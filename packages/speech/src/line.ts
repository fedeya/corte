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
}
