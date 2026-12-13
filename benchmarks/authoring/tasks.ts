import { nearest, noiseRuns, toneRuns } from "../agents/check.ts"
import type { Colour } from "../agents/spec.ts"

export const tasks = ["timing", "layout", "composition", "views", "assets", "sound"] as const
export type Task = (typeof tasks)[number]

export interface Scenario {
  readonly name: string
  readonly flags: ReadonlyArray<string>
  readonly frames: number
  readonly width: number
  readonly pixel: (frame: number, column: number, row: number) => Colour
  readonly replacement?: boolean
}

const standard = { name: "main", width: 160, frames: 6, flags: [] }

/** Expected pixels come from the brief, independently of corte's layout and timing. */
export const scenarios = (task: Task): ReadonlyArray<Scenario> => {
  switch (task) {
    case "timing":
      return [{ ...standard, frames: 8, pixel: (frame) => (frame < 3 ? "red" : "blue") }]
    case "layout":
      return [
        {
          ...standard,
          pixel: (_, x, y) => {
            if (y < 30 || y >= 60) return "black"
            if (x >= 30 && x < 70) return "red"
            return x >= 90 && x < 130 ? "blue" : "black"
          },
        },
      ]
    case "composition": {
      const signal = (frame: number) => (frame < 3 ? "red" : "green")
      return [
        { ...standard, pixel: (frame, x) => (x < 80 ? "blue" : signal(frame)) },
        { ...standard, name: "signal", flags: ["--nest", "signal"], width: 80, pixel: signal },
      ]
    }
    case "views":
      return [true, false].map((red) => ({
        ...standard,
        name: red ? "red" : "blue",
        flags: ["--input", JSON.stringify({ red })],
        pixel: (frame) => (frame >= 3 ? "black" : red ? "red" : "blue"),
      }))
    case "assets":
      return [false, true].map((replacement) => ({
        ...standard,
        name: replacement ? "new badge" : "badge",
        replacement,
        pixel: (_, x, y) => {
          if (x < 40 || x >= 120 || y < 20 || y >= 70) return "black"
          if (x < 80) return replacement ? "blue" : "red"
          return "green"
        },
      }))
    case "sound":
      return [{ ...standard, frames: 10, pixel: (frame) => (frame < 4 ? "red" : "blue") }]
  }
}

export interface Observation {
  readonly width: number
  readonly height: number
  readonly fps: string
  readonly rgb: Uint8Array
  readonly samples: Float32Array
  readonly rate: number
}

/** Keep the first differing pixel and the full audio bounds, so repairs can target a specific frame or cut. */
export const assess = (task: Task, scene: Scenario, measured: Observation) => {
  const { width, height, fps, rgb, samples, rate } = measured
  const failures: Array<string> = []
  if (width !== scene.width || height !== 90 || fps !== "10/1") {
    failures.push(`Expected ${scene.width}x90 at 10 fps, got ${width}x${height} at ${fps}`)
  }
  const stride = scene.width * 90
  const frames = rgb.length / (3 * stride)
  if (frames !== scene.frames) failures.push(`Expected ${scene.frames} frames, got ${frames}`)
  for (let i = 0; i < Math.min(frames, scene.frames) * stride; i++) {
    const frame = Math.floor(i / stride)
    const x = i % scene.width
    const y = Math.floor((i % stride) / scene.width)
    const want = scene.pixel(frame, x, y)
    const got = nearest([rgb[3 * i] ?? 0, rgb[3 * i + 1] ?? 0, rgb[3 * i + 2] ?? 0])
    if (want !== got) {
      failures.push(`Frame ${frame}, pixel (${x}, ${y}) expected ${want}, got ${got}`)
      break
    }
  }
  const expected = task === "sound" ? [{ from: 0, to: 0.6 }] : []
  if (task === "sound") {
    const tones = toneRuns(samples, rate, 440)
    const [tone] = tones
    if (tones.length !== 1 || !tone || tone.from > 0.02 || Math.abs(tone.to - 0.6) > 0.02) {
      failures.push(`Expected 440 Hz from 0 to 0.6 seconds, got ${JSON.stringify(tones)}`)
    }
  }
  const [noise] = noiseRuns(samples, rate, expected, -45, 0.02)
  if (noise) failures.push(`Expected silence at ${noise.from} seconds`)
  return failures
}
