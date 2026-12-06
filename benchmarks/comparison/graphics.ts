export const video = { width: 1920, height: 1080, fps: 30, frames: 360 }

const ink = "#10242B"
const slate = "#203944"
const paper = "#F2E5CB"
const coral = "#EF8354"
const mint = "#4CE0B3"
const grid = "#365460"

const ease = (frames: number, span: number) => {
  const progress = Math.min(1, Math.max(0, frames / span))
  return 1 - (1 - progress) ** 3
}

type Rectangle = readonly [x: number, y: number, width: number, height: number, fill: string]

/** The vector workload. Each renderer still lays out, draws and encodes the scene itself. */
export const rectangles = (frame: number, accent = coral): ReadonlyArray<Rectangle> => {
  if (frame < 120) {
    const offset = Math.round(160 * ease(frame, 30))
    return [
      [0, 0, video.width, video.height, ink],
      [140 + offset, 250, 1020, 46, paper],
      [140, 420, Math.round(560 * ease(frame - 10, 24)), 24, mint],
      [1450, 240, 176, 176, accent],
      [1486, 276, 104, 104, ink],
      [140, 840, Math.round(1640 * (frame / 119)), 3, grid],
    ]
  }
  if (frame < 240) {
    const lines: ReadonlyArray<Rectangle> = Array.from({ length: 9 }, (_, index) => [
      240,
      240 + 77 * index,
      1440,
      2,
      grid,
    ])
    const bars: ReadonlyArray<Rectangle> = [164, 332, 460].map((peak, index) => {
      const height = Math.round(peak * ease(frame - 120 - 8 * index, 40))
      return [432 + 390 * index, 856 - height, 220, height, [paper, mint, accent][index] ?? paper]
    })
    return [[0, 0, video.width, video.height, slate], ...lines, ...bars]
  }
  const wipe = Math.round(video.width * ease(frame - 240, 20))
  return [
    [0, 0, video.width, video.height, ink],
    [0, 0, wipe, video.height, paper],
    [240, 425, frame >= 260 ? 1440 : 0, 125, ink],
    [240, 580, frame >= 260 ? 520 : 0, 32, accent],
  ]
}
