import { Effect } from "effect"
import type { TimelineInput } from "corte/Audio"

export const voiceClip = ({
  file,
  frame,
  gain,
  caption,
}: {
  readonly file: string
  readonly frame: number
  readonly gain: number
  readonly caption?: string
}): TimelineInput["clips"][number] => ({
  source: { kind: "file", path: new URL(`./assets/${file}`, import.meta.url) },
  role: "voice",
  startFrame: frame,
  ...(caption === undefined || caption === "" ? {} : { caption }),
  // Compensate for FFmpeg's mono-to-stereo pan law on these bundled takes.
  gain: gain * Math.SQRT2,
})

export const soundtrack = ({
  score,
  voices,
}: {
  readonly score: () => Uint8Array
  readonly voices: ReadonlyArray<{ readonly file: string; readonly frame: number; readonly gain: number }>
}) =>
  Effect.sync((): TimelineInput => ({
    duckMusic: true,
    clips: [
      // Synthesized when the audio is first needed, not when the composition loads.
      { source: { kind: "wav", bytes: score() }, role: "music", gain: 0.96 },
      ...voices.map(voiceClip),
    ],
  }))
