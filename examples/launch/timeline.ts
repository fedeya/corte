import type { Spec } from "corte/Composition"

export const framesPerBeat = 12
export const cut = {
  command: 4 * framesPerBeat,
  enter: 8 * framesPerBeat,
  overflow: 14 * framesPerBeat,
  flight: 16 * framesPerBeat,
  release: 24 * framesPerBeat,
  end: 32 * framesPerBeat,
}

export const video = {
  width: 1080,
  height: 1080,
  fps: 30,
  durationInFrames: cut.end,
} satisfies Spec

export const seconds = (frame: number) => frame / video.fps

export const voices = [
  { file: "typescript.flac", frame: 3, gain: 1.5 },
  { file: "enter.flac", frame: cut.command + 3, gain: 1.65 },
  { file: "escape.flac", frame: cut.enter + 7, gain: 1.45 },
  { file: "peli.flac", frame: cut.release + 22, gain: 1.5 },
]
