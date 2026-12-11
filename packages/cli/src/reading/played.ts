import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { MediaError } from "./media.ts"
import * as Rhythm from "./rhythm.ts"

// A render as `corte rhythm` reads it, through FFmpeg: every frame in gray at a small size, each
// measured against the one before as it streams by, and the sound it carries, at the mix's rate.

/** The longest side the picture is read at: enough to see what moves, small enough to read fast. */
const side = 160

/** Levels of gray, of 255, a pixel changes by before it counts as moved: over an encoder's noise. */
export const moving = 10

/** The size a render of `width` by `height` is read at, its shape kept, in even pixels. */
export const sizeOf = (width: number, height: number) => {
  const scale = side / Math.max(width, height)
  const even = (value: number) => Math.max(2, 2 * Math.round((value * scale) / 2))
  return { width: even(width), height: even(height) }
}

/**
 * What the picture shows, frame by frame, and its motiongram: for each frame, how much each row of
 * it changed from the frame before, a byte a row, so a picture of the film's motion over time can
 * be drawn from it.
 */
export interface Read {
  readonly frames: number
  readonly picture: Rhythm.Picture
  readonly motiongram: Uint8Array
  readonly rows: number
}

const run = (file: string, args: ReadonlyArray<string>, take: (chunk: Uint8Array) => void) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const child = yield* spawner
      .spawn(
        ChildProcess.make("ffmpeg", ["-hide_banner", "-nostdin", "-v", "error", "-i", file, ...args, "-"], {
          stdin: "ignore",
        }),
      )
      .pipe(Effect.mapError(() => new MediaError({ file, reason: "ffmpeg didn't run. Install FFmpeg" })))
    const [, log] = yield* Effect.all(
      [
        Stream.runForEach(child.stdout, (chunk) => Effect.sync(() => take(chunk))),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
      ],
      { concurrency: 2 },
    ).pipe(Effect.mapError(() => new MediaError({ file, reason: "ffmpeg stopped while reading it" })))
    const code = yield* child.exitCode.pipe(
      Effect.mapError(() => new MediaError({ file, reason: "ffmpeg stopped while reading it" })),
    )
    if (code !== 0) {
      return yield* new MediaError({ file, reason: log.trim().split("\n").at(-1) ?? `ffmpeg exited ${code}` })
    }
  }).pipe(Effect.scoped)

/** Every frame of the render's picture, in gray at `size`, measured as it comes. */
export const picture = Effect.fn("Played.picture")(function* (
  file: string,
  size: { readonly width: number; readonly height: number },
  expected: number,
) {
  const { width, height } = size
  const pixels = width * height
  // Room for the frames the film has, grown if the render has more.
  let capacity = Math.max(1, expected)
  let luma = new Float32Array(capacity)
  let change = new Float32Array(capacity)
  let activity = new Float32Array(capacity)
  let dark = new Float32Array(capacity)
  let moved = new Float32Array(capacity)
  let quarters = new Float32Array(capacity * Rhythm.areas)
  let motiongram = new Uint8Array(capacity * height)
  // The picture in four by four cells: a quarter is two by two of them, at three places each way.
  const cellOf = Uint8Array.from({ length: pixels }, (_, index) => {
    const [row, column] = [Math.floor(index / width), index % width]
    return Math.floor((row * 4) / height) * 4 + Math.floor((column * 4) / width)
  })
  const cellPixels = new Float64Array(16)
  for (const cell of cellOf) cellPixels[cell] = (cellPixels[cell] ?? 0) + 1
  const cellTotals = new Float64Array(16)
  const grow = () => {
    capacity *= 2
    const larger = (from: Float32Array) => {
      const to = new Float32Array(capacity)
      to.set(from)
      return to
    }
    luma = larger(luma)
    change = larger(change)
    activity = larger(activity)
    dark = larger(dark)
    moved = larger(moved)
    const wider = new Float32Array(capacity * Rhythm.areas)
    wider.set(quarters)
    quarters = wider
    const gram = new Uint8Array(capacity * height)
    gram.set(motiongram)
    motiongram = gram
  }
  let previous: Uint8Array | undefined
  let current: Uint8Array = new Uint8Array(pixels)
  let filled = 0
  let frames = 0
  const measure = (gray: Uint8Array, before: Uint8Array | undefined) => {
    if (frames === capacity) grow()
    let total = 0
    let shadow = 0
    cellTotals.fill(0)
    for (let index = 0; index < pixels; index++) {
      const level = gray[index] ?? 0
      total += level
      const cell = cellOf[index] ?? 0
      cellTotals[cell] = (cellTotals[cell] ?? 0) + level
      if (level < 25.5) shadow++
    }
    const average = total / pixels
    luma[frames] = average / 255
    dark[frames] = shadow / pixels
    for (let area = 0; area < Rhythm.areas; area++) {
      const [top, left] = [Math.floor(area / 3), area % 3]
      let [sum, count] = [0, 0]
      for (const cell of [0, 1, 4, 5]) {
        const at = top * 4 + left + cell
        sum += cellTotals[at] ?? 0
        count += cellPixels[at] ?? 0
      }
      quarters[frames * Rhythm.areas + area] = count === 0 ? 0 : sum / count / 255
    }
    if (before !== undefined) {
      let difference = 0
      let beforeTotal = 0
      for (let index = 0; index < pixels; index++) beforeTotal += before[index] ?? 0
      const beforeAverage = beforeTotal / pixels
      let [both, own, theirs, changed] = [0, 0, 0, 0]
      for (let row = 0; row < height; row++) {
        let rowDifference = 0
        for (let column = 0; column < width; column++) {
          const index = row * width + column
          const [now, then] = [gray[index] ?? 0, before[index] ?? 0]
          const step = Math.abs(now - then)
          rowDifference += step
          if (step > moving) changed++
          const [x, y] = [now - average, then - beforeAverage]
          both += x * y
          own += x * x
          theirs += y * y
        }
        difference += rowDifference
        motiongram[frames * height + row] = Math.min(255, Math.round(rowDifference / width))
      }
      change[frames] = difference / pixels / 255
      moved[frames] = changed / pixels
      // Two flat frames correlate perfectly when they're the same, not at all when they're not.
      activity[frames] = own === 0 || theirs === 0 ? (difference === 0 ? 0 : 1) : 1 - both / Math.sqrt(own * theirs)
    }
    frames++
  }
  yield* run(
    file,
    [
      "-map",
      "0:v:0",
      "-vf",
      `scale=${width}:${height}:flags=area`,
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
    ],
    (chunk) => {
      let offset = 0
      while (offset < chunk.length) {
        const part = Math.min(pixels - filled, chunk.length - offset)
        current.set(chunk.subarray(offset, offset + part), filled)
        filled += part
        offset += part
        if (filled === pixels) {
          measure(current, previous)
          const spare = previous ?? new Uint8Array(pixels)
          previous = current
          current = spare
          filled = 0
        }
      }
    },
  )
  const read: Read = {
    frames,
    picture: {
      luma: luma.subarray(0, frames),
      change: change.subarray(0, frames),
      activity: activity.subarray(0, frames),
      dark: dark.subarray(0, frames),
      moved: moved.subarray(0, frames),
      quarters: quarters.subarray(0, frames * Rhythm.areas),
    },
    motiongram: motiongram.subarray(0, frames * height),
    rows: height,
  }
  return read
})

/** Whether the render carries sound. */
export const sounds = Effect.fn("Played.sounds")(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const streams = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index",
        "-of",
        "csv=p=0",
        file,
      ]),
    )
    .pipe(
      Effect.mapError(() => new MediaError({ file, reason: "ffprobe didn't run. Install FFmpeg and put it on PATH" })),
    )
  return streams.trim() !== ""
})

/**
 * The frames at `indices`, by their place in the file, at `size`, as straight RGBA: in the order
 * asked for, a frame asked for twice given twice. The file is decoded once, up to the last of them.
 */
export const stills = Effect.fn("Played.stills")(function* (
  file: string,
  indices: ReadonlyArray<number>,
  size: { readonly width: number; readonly height: number },
) {
  const wanted = [...new Set(indices)].sort((one, other) => one - other)
  const bytes = size.width * size.height * 4
  const frames: Array<Uint8Array> = []
  let current = new Uint8Array(bytes)
  let filled = 0
  yield* run(
    file,
    [
      "-map",
      "0:v:0",
      "-vf",
      `select='${wanted.map((index) => `eq(n\\,${index})`).join("+")}',scale=${size.width}:${size.height}`,
      "-fps_mode",
      "passthrough",
      "-frames:v",
      String(wanted.length),
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
    ],
    (chunk) => {
      let offset = 0
      while (offset < chunk.length) {
        const part = Math.min(bytes - filled, chunk.length - offset)
        current.set(chunk.subarray(offset, offset + part), filled)
        filled += part
        offset += part
        if (filled === bytes) {
          frames.push(current)
          current = new Uint8Array(bytes)
          filled = 0
        }
      }
    },
  )
  if (frames.length !== wanted.length) {
    return yield* new MediaError({
      file,
      reason: `ffmpeg gave ${frames.length} of the ${wanted.length} frames asked for: the file has fewer frames than its header says`,
    })
  }
  const byIndex = new Map(wanted.map((index, at) => [index, frames[at] ?? new Uint8Array(bytes)]))
  return indices.map((index) => byIndex.get(index) ?? new Uint8Array(bytes))
})

/**
 * `count` frames of the render evenly over it, each `height` pixels tall, side by side in one PNG:
 * the film at a glance, as the rhythm's picture shows it.
 */
export const thumbnails = Effect.fn("Played.thumbnails")(function* (
  file: string,
  { count, seconds, height }: { readonly count: number; readonly seconds: number; readonly height: number },
) {
  const chunks: Array<Uint8Array> = []
  yield* run(
    file,
    [
      "-map",
      "0:v:0",
      "-vf",
      `fps=${count}/${seconds},scale=-2:${height},tile=${count}x1`,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
    ],
    (chunk) => chunks.push(chunk.slice()),
  )
  const png = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  let at = 0
  for (const chunk of chunks) {
    png.set(chunk, at)
    at += chunk.length
  }
  return png
})

/** The render's sound, both channels at 48 kHz, as floats. */
export const sound = Effect.fn("Played.sound")(function* (file: string, seconds: number) {
  // Room for the length the film has, and more as it comes.
  let bytes = new Uint8Array(Math.max(8, Math.ceil(seconds * 48_000) * 8))
  let length = 0
  yield* run(file, ["-map", "0:a:0", "-ac", "2", "-ar", "48000", "-f", "f32le", "-c:a", "pcm_f32le"], (chunk) => {
    if (length + chunk.length > bytes.length) {
      const larger = new Uint8Array(Math.max(bytes.length * 2, length + chunk.length))
      larger.set(bytes.subarray(0, length))
      bytes = larger
    }
    bytes.set(chunk, length)
    length += chunk.length
  })
  const samples = Math.floor(length / 8)
  const view = new DataView(bytes.buffer, bytes.byteOffset, samples * 8)
  const left = new Float32Array(samples)
  const right = new Float32Array(samples)
  for (let index = 0; index < samples; index++) {
    left[index] = view.getFloat32(index * 8, true)
    right[index] = view.getFloat32(index * 8 + 4, true)
  }
  const channels: Rhythm.Sound = [left, right]
  return channels
})
