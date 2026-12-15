// What the terminal shows, as values: colours, a frame's pixels sampled for a cell, the render as
// it stands and the measures written about it. Pure, for the views in `footer.ts` and `cards/`
// to lay out.

import * as Measure from "../measure.ts"

/** A colour as `0xRRGGBB`. */
export type Rgb = number

export const rgb = (r: number, g: number, b: number): Rgb =>
  (Math.round(clamp(r)) << 16) | (Math.round(clamp(g)) << 8) | Math.round(clamp(b))
const clamp = (value: number) => Math.max(0, Math.min(255, value))
export const red = (color: Rgb) => (color >> 16) & 255
export const green = (color: Rgb) => (color >> 8) & 255
export const blue = (color: Rgb) => color & 255

/** From `a` to `b`, `t` of the way. */
export const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  rgb(red(a) + (red(b) - red(a)) * t, green(a) + (green(b) - green(a)) * t, blue(a) + (blue(b) - blue(a)) * t)

/** A colour as `#rrggbb`, as OpenTUI takes it. */
export const hex = (color: Rgb) => `#${color.toString(16).padStart(6, "0")}`

// The palette: a darkroom's safelight red, film-stock amber, and the cyan of a scope's trace.
export const palette = {
  rec: 0xff_3b_47,
  amber: 0xff_b5_47,
  cyan: 0x3e_e6_ff,
  magenta: 0xff_3f_a4,
  white: 0xf4_f1_ea,
  label: 0x7d_85_90,
  faint: 0x3a_3f_47,
  ghost: 0x22_26_2c,
  green: 0x5c_ff_8f,
} as const

const ramp: ReadonlyArray<Rgb> = [palette.magenta, palette.amber, palette.cyan]
/** Along the palette's ramp, from magenta through amber to cyan. */
export const gradient = (t: number): Rgb => {
  const at = Math.max(0, Math.min(1, t)) * (ramp.length - 1)
  const index = Math.min(ramp.length - 2, Math.floor(at))
  return mix(ramp[index] ?? palette.magenta, ramp[index + 1] ?? palette.cyan, at - index)
}

const segmenter = new Intl.Segmenter()
/** A text's characters as a terminal shows them, an emoji with its modifiers as one. */
export const characters = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment)

/** `text` cut to `columns`, with an ellipsis when it's cut. */
export const fit = (text: string, columns: number) => {
  const letters = characters(text)
  if (letters.length <= columns) return text
  return columns <= 0 ? "" : `${letters.slice(0, columns - 1).join("")}…`
}

/**
 * `text` in rows of at most `columns`, broken only between words, so a command in it can be copied
 * as it is; a word longer than a row is broken where the row ends.
 */
export const wrap = (text: string, columns: number): ReadonlyArray<string> => {
  const width = Math.max(1, columns)
  const rows: Array<string> = []
  let row: Array<string> = []
  for (const word of text.split(" ").filter((each) => each !== "")) {
    const letters = characters(word)
    const used = row.length === 0 ? 0 : row.length + 1
    if (row.length > 0 && used + letters.length > width) {
      rows.push(row.join(""))
      row = []
    }
    for (let at = 0; at < letters.length; at += width) {
      const piece = letters.slice(at, at + width)
      if (row.length > 0 && row.length + 1 + piece.length > width) {
        rows.push(row.join(""))
        row = []
      }
      row = row.length === 0 ? piece : [...row, " ", ...piece]
    }
  }
  if (row.length > 0 || rows.length === 0) rows.push(row.join(""))
  return rows
}

const glyphs = String.raw`▓▒░<>/\|=+*#%01`
/**
 * Text as it decodes on a hacker's screen: each character is noise until its moment comes,
 * `stagger` milliseconds after the one before it.
 */
export const decode = (text: string, elapsed: number, stagger = 12) =>
  characters(text)
    .map((character, index) =>
      character === " " || elapsed >= index * stagger + 160
        ? character
        : (glyphs[(index * 7 + Math.floor(elapsed / 45)) % glyphs.length] ?? character),
    )
    .join("")

// --- Pictures ----------------------------------------------------------------------------------

/** A frame's pixels, RGBA, `width × height × 4` bytes. */
export interface Picture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
  readonly transparent: boolean
}

// What shows through a transparent frame: a dark checkerboard, as an editor shows it.
const checker = (x: number, y: number) => (((x >> 3) + (y >> 3)) & 1 ? 0x2a_2d_33 : 0x1c_1f_24)

/** The colour of a picture at a point, over a checkerboard where it's transparent. */
export const pixel = (picture: Picture, x: number, y: number): Rgb => {
  const px = Math.max(0, Math.min(picture.width - 1, Math.floor(x)))
  const py = Math.max(0, Math.min(picture.height - 1, Math.floor(y)))
  const at = (py * picture.width + px) * 4
  const r = picture.rgba[at] ?? 0
  const g = picture.rgba[at + 1] ?? 0
  const b = picture.rgba[at + 2] ?? 0
  if (!picture.transparent) return rgb(r, g, b)
  const alpha = (picture.rgba[at + 3] ?? 0) / 255
  const under = checker(px, py)
  return rgb(
    r * alpha + red(under) * (1 - alpha),
    g * alpha + green(under) * (1 - alpha),
    b * alpha + blue(under) * (1 - alpha),
  )
}

/** The average colour of a region, from a grid of `samples × samples` points in it. */
const area = (picture: Picture, x0: number, y0: number, x1: number, y1: number, samples: number): Rgb => {
  let r = 0
  let g = 0
  let b = 0
  for (let j = 0; j < samples; j++) {
    for (let i = 0; i < samples; i++) {
      const color = pixel(picture, x0 + ((x1 - x0) * (i + 0.5)) / samples, y0 + ((y1 - y0) * (j + 0.5)) / samples)
      r += red(color)
      g += green(color)
      b += blue(color)
    }
  }
  const n = samples * samples
  return rgb(r / n, g / n, b / n)
}

/** A picture's average colour: what its column of the barcode shows. */
export const average = (picture: Picture): Rgb => area(picture, 0, 0, picture.width, picture.height, 12)

/**
 * A picture scaled to `columns × rows * 2` pixels, two to a character cell, top and bottom, for
 * `▀` to draw with its foreground over its background.
 */
export const cells = (picture: Picture, columns: number, rows: number): ReadonlyArray<Rgb> => {
  const out: Array<Rgb> = []
  const sx = picture.width / columns
  const sy = picture.height / (rows * 2)
  for (let y = 0; y < rows * 2; y++) {
    for (let x = 0; x < columns; x++) out.push(area(picture, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, 2))
  }
  return out
}

/** A picture shrunk to `width × height`, opaque, as a child process sends it to its parent. */
export const shrink = (picture: Picture, width: number, height: number): Picture => {
  const rgba = new Uint8Array(width * height * 4)
  const sx = picture.width / width
  const sy = picture.height / height
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = area(picture, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, 2)
      const at = (y * width + x) * 4
      rgba[at] = red(color)
      rgba[at + 1] = green(color)
      rgba[at + 2] = blue(color)
      rgba[at + 3] = 255
    }
  }
  return { width, height, rgba, transparent: false }
}

const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
export const spin = (now: number) => spinner[Math.floor(now / 80) % spinner.length] ?? "⠋"

/** Seconds as a person reads them: `0.8s`, `12.4s`, `3m 05s`. */
export const clock = (milliseconds: number) => {
  if (!Number.isFinite(milliseconds)) return "–"
  const s = Math.max(0, milliseconds) / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)}s`
  const minutes = Math.floor(s / 60)
  return `${minutes}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`
}

/** A frame as a timecode, `HH:MM:SS:FF`, at the film's rate. */
export const timecode = (frame: number, fps: number) => {
  const nominal = Math.max(1, Math.round(fps))
  const whole = Math.floor(frame / nominal)
  const two = (value: number) => String(value).padStart(2, "0")
  return `${two(Math.floor(whole / 3600))}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}:${two(frame % nominal)}`
}

export const mebibytes = (value: number) => `${value.toFixed(0)} MiB`
/** A bitrate given in kilobits a second, as `850 kb/s` or `12.4 Mb/s`. */
export const bitrate = (kbps: number) =>
  kbps >= 1000 ? `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mb/s` : `${Math.round(kbps)} kb/s`
export const bytes = (value: number) =>
  value >= 1e9
    ? `${(value / 1e9).toFixed(2)} GB`
    : value >= 1e6
      ? `${(value / 1e6).toFixed(1)} MB`
      : value >= 1e3
        ? `${(value / 1e3).toFixed(0)} kB`
        : `${value} B`

// --- The render monitor ------------------------------------------------------------------------

/** A shot of the film, by the frames of the render it covers. */
export interface Shot {
  readonly name: string
  /** Its first frame, among the frames drawn. */
  readonly from: number
  readonly to: number
}

/** One process drawing a share of the frames, or the one drawing them all. */
export interface Lane {
  /** Its frames, among the frames drawn: from `from` up to `to`. */
  readonly from: number
  readonly to: number
  /** How many of them it has drawn. */
  done: number
  /** The last one it drew, and what it showed. */
  head: number
  picture: Picture | undefined
  /** When it last gave a frame, or started: what the next frame's wait is counted from. */
  lastAt: number
  /** The CPU its process had used then, in milliseconds: what the next frame's CPU is counted from. */
  lastCpuMs: number
}

/**
 * What each frame drawn cost, by its place among them: building its scene and rasterizing it, on
 * the thread that did, and the wait for it in its process, which with frames in flight is what it
 * added to the render; the CPU its process used in that wait, every thread's, and how much memory
 * the process held when it came. `-1` until it's drawn.
 */
export interface Spent {
  readonly sceneMs: Float64Array
  readonly rasterMs: Float64Array
  readonly waitMs: Float64Array
  readonly cpuMs: Float64Array
  readonly rssMiB: Float64Array
  /** What drawing it was made of: its sources, filters, footage and raster, each its own time. */
  readonly parts: Array<ReadonlyArray<Measure.Part> | undefined>
}

/** Everything the monitor shows, as it stands. */
export interface Render {
  /** Newly drawn frames and their completion times since the render started, excluding cache hits. */
  draws?: { readonly firstMs: number; lastMs: number; count: number }
  readonly file: string
  readonly shot: string | undefined
  readonly width: number
  readonly height: number
  readonly fps: number
  /** How the frames are drawn: how many at once, and in how many processes. */
  readonly how: string
  /** The film's frame the first one drawn is. */
  readonly offset: number
  readonly count: number
  readonly shots: ReadonlyArray<Shot>
  readonly lanes: ReadonlyArray<Lane>
  /** Each frame's average colour, `-1` until it's drawn. */
  readonly colors: Int32Array
  readonly startedAt: number
  /** When each of the last frames was done, for the speed now. */
  readonly stamps: Array<number>
  /** Frames a second, sampled as it goes, for the sparkline. */
  readonly speeds: Array<number>
  sceneMs: number
  rasterMs: number
  readonly spent: Spent
  /** What it's doing once the frames are drawn: FFmpeg finishing, the parts being joined. */
  phase: string | undefined
  memory: number
}

/** What each frame will cost, before any is drawn. */
export const unspent = (count: number): Spent => ({
  sceneMs: new Float64Array(count).fill(-1),
  rasterMs: new Float64Array(count).fill(-1),
  waitMs: new Float64Array(count).fill(-1),
  cpuMs: new Float64Array(count).fill(-1),
  rssMiB: new Float64Array(count).fill(-1),
  parts: Array.from({ length: count }, () => undefined),
})

/** What a shot's frames cost, summed: how many were drawn, the wait for them, and their work. */
export interface ShotSpent {
  readonly name: string
  /** Its first frame drawn, in the film. */
  readonly startFrame: number
  readonly frames: number
  readonly waitMs: number
  readonly sceneMs: number
  readonly rasterMs: number
  /** The CPU its process used while its frames came, every thread's. */
  readonly cpuMs: number
  /** The most memory its process held as its frames came. */
  readonly rssMiB: number
  /** What drawing its frames was made of, added up, the longest first. */
  readonly parts: ReadonlyArray<Measure.Part>
}

/** A frame that cost more than the others: where it is in the film, in which shot, and its work. */
export interface SlowFrame {
  readonly frame: number
  readonly shot?: string | undefined
  readonly sceneMs: number
  readonly rasterMs: number
  /** What drawing it was made of, the longest first. */
  readonly parts: ReadonlyArray<Measure.Part>
}

/** Where a render's time went: each shot's frames, and the costliest frames. */
export interface Breakdown {
  readonly shots: ReadonlyArray<ShotSpent>
  readonly slowest: ReadonlyArray<SlowFrame>
  /** What drawing every frame was made of, each frame counted once, in a shot or not. */
  readonly parts: ReadonlyArray<Measure.Part>
}

/**
 * Where a render's time went: each shot's frames, in the order they play, and the `slowest` frames
 * by the work they took, the costliest first. A frame two shots share, in a transition, counts in
 * both shots, and once in the render's `parts`.
 */
export const breakdown = (render: Pick<Render, "offset" | "count" | "shots" | "spent">, slowest = 5): Breakdown => {
  const { sceneMs, rasterMs, waitMs, cpuMs, rssMiB, parts } = render.spent
  const drawn = (index: number) => (waitMs[index] ?? -1) >= 0
  const shots = render.shots.map((shot) => {
    let frames = 0
    let wait = 0
    let scene = 0
    let raster = 0
    let cpu = 0
    let rss = 0
    const made: Array<Measure.Part> = []
    let first = shot.to
    for (let index = shot.from; index < shot.to; index++) {
      if (!drawn(index)) continue
      first = Math.min(first, index)
      frames++
      wait += waitMs[index] ?? 0
      scene += sceneMs[index] ?? 0
      raster += rasterMs[index] ?? 0
      cpu += cpuMs[index] ?? 0
      rss = Math.max(rss, rssMiB[index] ?? 0)
      made.push(...(parts[index] ?? []))
    }
    const spent: ShotSpent = {
      name: shot.name,
      startFrame: render.offset + (frames === 0 ? shot.from : first),
      frames,
      waitMs: wait,
      sceneMs: scene,
      rasterMs: raster,
      cpuMs: cpu,
      rssMiB: rss,
      parts: Measure.added(made),
    }
    return spent
  })
  const work = (index: number) => (sceneMs[index] ?? 0) + (rasterMs[index] ?? 0)
  const costliest: Array<number> = []
  const made: Array<Measure.Part> = []
  for (let index = 0; index < render.count; index++) {
    if (!drawn(index)) continue
    made.push(...(parts[index] ?? []))
    // The few costliest so far, kept in order: a long film's frames aren't all sorted for five.
    let at = costliest.length
    while (at > 0 && work(costliest[at - 1] ?? 0) < work(index)) at--
    if (at < slowest) {
      costliest.splice(at, 0, index)
      if (costliest.length > slowest) costliest.pop()
    }
  }
  return {
    shots,
    parts: Measure.added(made),
    slowest: costliest.map((index) => {
      // In a transition, the shot coming in.
      const shot = render.shots.filter((each) => each.from <= index && index < each.to).at(-1)
      const frame: SlowFrame = {
        frame: render.offset + index,
        ...(shot === undefined ? {} : { shot: shot.name }),
        sceneMs: sceneMs[index] ?? 0,
        rasterMs: rasterMs[index] ?? 0,
        parts: parts[index] ?? [],
      }
      return frame
    }),
  }
}

export const done = (render: Render) => render.lanes.reduce((sum, lane) => sum + lane.done, 0)

/** Frames a second over the last second and a half. */
export const speed = (render: Render, now: number) => {
  const recent = render.stamps.filter((stamp) => now - stamp <= 1500)
  if (recent.length < 2) return recent.length === 0 ? 0 : recent.length / 1.5
  const span = Math.max(250, now - (recent[0] ?? now))
  return (recent.length / span) * 1000
}

/** A rate as a person reads it: `30 fps`, `29.970 fps`. */
export const formatFps = (fps: number) => (Number.isInteger(fps) ? `${fps} fps` : `${fps.toFixed(3)} fps`)

/** How `count` pictures of an `aspect` tile `columns × rows` cells, as large as they can be. */
export const grid = (count: number, columns: number, rows: number, aspect: number) => {
  let best = { perRow: count, width: 0, height: 0 }
  for (let perRow = 1; perRow <= count; perRow++) {
    const lines = Math.ceil(count / perRow)
    let width = Math.floor((columns - (perRow - 1)) / perRow)
    let height = Math.max(1, Math.round((width * aspect) / 2))
    if (lines * height + (lines - 1) > rows) {
      height = Math.max(1, Math.floor((rows - (lines - 1)) / lines))
      width = Math.min(width, Math.round((height * 2) / aspect))
    }
    if (width > best.width) best = { perRow, width, height }
  }
  return best
}

/** What a part of the work took for each frame: `4.2ms`, `1.20s`. */
export const perFrame = (milliseconds: number, count: number) => {
  const each = milliseconds / Math.max(1, count)
  return each >= 1000 ? clock(each) : `${each.toFixed(each < 10 ? 1 : 0)}ms`
}
