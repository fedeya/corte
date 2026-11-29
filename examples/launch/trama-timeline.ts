// Trama: one scene, drawn in one look after another. In Spanish a "trama" is a story's plot and
// the pattern of dots a picture is printed in. 30 fps; the music is 120 BPM, a beat every 15 frames.

export const fps = 30

export const video = { width: 1920, height: 1080, fps, durationInFrames: 600 }

export type Look = "color" | "mosaic" | "oneBit" | "handheld" | "four" | "fade" | "end"

export interface Stretch {
  readonly look: Look
  readonly from: number
}

/** Each look and the frame it starts on; it lasts until the next one starts. */
export const looks: readonly [Stretch, ...ReadonlyArray<Stretch>] = [
  { look: "color", from: 0 },
  { look: "mosaic", from: 90 },
  { look: "oneBit", from: 180 },
  { look: "handheld", from: 300 },
  { look: "four", from: 390 },
  { look: "fade", from: 480 },
  { look: "end", from: 540 },
]

/** The look at a frame, and the frame it started on. */
export const lookAt = (frame: number): Stretch => {
  let current = looks[0]
  for (const stretch of looks) if (frame >= stretch.from) current = stretch
  return current
}

/** When a look starts, or the end of the film for one that isn't there. */
export const start = (look: Look) => looks.find((stretch) => stretch.look === look)?.from ?? video.durationInFrames

export const output = "out/launch/trama.mp4"
