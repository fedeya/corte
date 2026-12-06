import * as Schema from "effect/Schema"

// Approved frames, kept to check a film against after an edit: each by the shot it's in and its
// frame in that shot, so a shot added before it, which moves it in the film, doesn't lose it. A
// check draws only these frames and compares them, pixel by pixel, with what was approved. The
// film's TypeScript stays what the film is: these are what a review saw, not a second source.

/** The renderer a frame was drawn with: frames are compared only with frames drawn alike. */
export const Backend = Schema.Literals(["resvg", "skia-cpu"])
export type Backend = typeof Backend.Type

/** One approved frame: where it is, the picture approved, and how it was drawn. */
export const Sample = Schema.Struct({
  /** The shot it's in, by name; none for a film whose frames aren't in named shots. */
  shot: Schema.optional(Schema.String),
  /** Its frame in the shot, from 0; in the film, for a film without shots. */
  frame: Schema.Int,
  /** Where it was in the film when it was approved: a shot added before it moves it. */
  filmFrame: Schema.Int,
  /** The PNG approved, next to the manifest. */
  file: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
  fps: Schema.Finite,
  backend: Backend,
  /** A digest of the film's `--input`: another input is another film. */
  input: Schema.String,
})
export type Sample = typeof Sample.Type

/** A film's approved frames, as `manifest.json` keeps them. */
export const Manifest = Schema.Struct({
  version: Schema.Literal(1),
  /** The film, from the manifest's folder. */
  film: Schema.String,
  samples: Schema.Array(Sample),
})
export type Manifest = typeof Manifest.Type

/** The manifest as a file: decoded from JSON, written as JSON a person can read and diff. */
export const ManifestJson = Schema.fromJsonString(Manifest)

/**
 * The samples `forget` picks: a shot's, or with no shot named, those of a film without shots; all
 * of them, or only those at `frames`.
 */
export const chosen = (
  samples: ReadonlyArray<Sample>,
  shot: string | undefined,
  frames: ReadonlyArray<number> | undefined,
): ReadonlyArray<Sample> =>
  samples.filter((sample) => sample.shot === shot && (frames === undefined || frames.includes(sample.frame)))

/** What tells a sample apart: its shot and its frame in it. */
export const keyOf = ({ shot, frame }: { readonly shot?: string | undefined; readonly frame: number }) =>
  shot === undefined ? `${frame}` : `${shot}@${frame}`

/** FNV-1a over a string's UTF-16 code units, as 8 hex digits: a short, stable name for a key. */
const fingerprint = (text: string) => {
  let hash = 0x81_1c_9d_c5
  for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01_00_01_93) >>> 0
  return hash.toString(16).padStart(8, "0")
}

/**
 * A sample's file name: its key, readable, with what a file name can't hold made a dash, and the
 * key's fingerprint, so two keys that read alike as a file name, `A B` and `A-B`, or `Moon` and
 * `moon` on a disk that doesn't tell case apart, never share a file.
 */
export const fileOf = (sample: { readonly shot?: string | undefined; readonly frame: number }) => {
  const key = keyOf(sample)
  return `${key.replaceAll(/[^\p{L}\p{N}_@.-]+/gu, "-")}.${fingerprint(key)}.png`
}

/** The samples kept, with `saved` in place of any of the same key, in the order of the film. */
export const merge = (samples: ReadonlyArray<Sample>, saved: ReadonlyArray<Sample>): ReadonlyArray<Sample> => {
  const keys = new Set(saved.map(keyOf))
  return [...samples.filter((sample) => !keys.has(keyOf(sample))), ...saved].sort(
    (a, b) => a.filmFrame - b.filmFrame || keyOf(a).localeCompare(keyOf(b)),
  )
}

/** A box in the frame's pixels: from `left`, `top` up to `right`, `bottom`. */
export const Box = Schema.Struct({ left: Schema.Int, top: Schema.Int, right: Schema.Int, bottom: Schema.Int })

/** How far a frame drawn now is from the one approved. */
export const Difference = Schema.Struct({
  /** The share of its pixels that differ, from 0 to 1. */
  pixels: Schema.Finite,
  /** How far a channel is off, on average over the whole frame, out of 255. */
  mean: Schema.Finite,
  /** The most a channel is off, out of 255. */
  max: Schema.Int,
  /** Round every pixel that differs: where the change is. */
  box: Schema.optional(Box),
})
export type Difference = typeof Difference.Type

/** A channel this far off, out of 255, or nearer, is the same: rounding, not a change. */
export const channelTolerance = 2

/** How far `actual` is from `expected`, two frames of straight RGBA the same size. */
export const compare = (expected: Uint8Array, actual: Uint8Array, width: number): Difference => {
  let changed = 0
  let sum = 0
  let max = 0
  let left = Number.POSITIVE_INFINITY
  let top = Number.POSITIVE_INFINITY
  let right = -1
  let bottom = -1
  const count = expected.length / 4
  for (let pixel = 0; pixel < count; pixel++) {
    let most = 0
    for (let channel = 0; channel < 4; channel++) {
      const off = Math.abs((expected[pixel * 4 + channel] ?? 0) - (actual[pixel * 4 + channel] ?? 0))
      sum += off
      most = Math.max(most, off)
    }
    max = Math.max(max, most)
    if (most <= channelTolerance) continue
    changed++
    const x = pixel % width
    const y = Math.floor(pixel / width)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + 1)
    bottom = Math.max(bottom, y + 1)
  }
  return {
    pixels: count === 0 ? 0 : Number((changed / count).toFixed(6)),
    mean: count === 0 ? 0 : Number((sum / (count * 4)).toFixed(3)),
    max,
    ...(changed === 0 ? {} : { box: { left, top, right, bottom } }),
  }
}

/**
 * The approved frame, the frame now and where they differ, side by side with a gap between: the
 * third is the frame now, faded to gray, with every pixel that differs red.
 */
export const sideBySide = (expected: Uint8Array, actual: Uint8Array, width: number, height: number) => {
  const gap = Math.max(4, Math.round(width / 100))
  const wide = width * 3 + gap * 2
  const rgba = new Uint8Array(wide * height * 4)
  // The gaps and anything transparent: a dark gray, so a transparent frame still shows.
  for (let at = 0; at < rgba.length; at += 4) rgba.set([24, 24, 32, 255], at)
  const over = (source: Uint8Array, pixel: number) => {
    const alpha = (source[pixel * 4 + 3] ?? 0) / 255
    return [0, 1, 2].map((channel) => Math.round((source[pixel * 4 + channel] ?? 0) * alpha + 24 * (1 - alpha)))
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const row = y * wide
      const [r = 0, g = 0, b = 0] = over(actual, pixel)
      rgba.set([...over(expected, pixel), 255], (row + x) * 4)
      rgba.set([r, g, b, 255], (row + width + gap + x) * 4)
      let most = 0
      for (let channel = 0; channel < 4; channel++) {
        most = Math.max(most, Math.abs((expected[pixel * 4 + channel] ?? 0) - (actual[pixel * 4 + channel] ?? 0)))
      }
      const gray = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 0.35)
      rgba.set(
        most > channelTolerance ? [255, 59, 59, 255] : [gray, gray, gray, 255],
        (row + 2 * (width + gap) + x) * 4,
      )
    }
  }
  return { width: wide, height, rgba }
}

/** What a check found of one approved frame. */
export const Result = Schema.Union([
  /** Drawn as approved, or nearer than the tolerance. */
  Schema.Struct({
    status: Schema.Literal("unchanged"),
    sample: Sample,
    /** Where it is in the film now. */
    filmFrame: Schema.Int,
    difference: Difference,
  }),
  /** Drawn otherwise: how, and the picture of it side by side. */
  Schema.Struct({
    status: Schema.Literal("changed"),
    sample: Sample,
    filmFrame: Schema.Int,
    difference: Difference,
    diff: Schema.String,
  }),
  /** Not to be found: its shot is gone, the shot is shorter now, or its picture is. */
  Schema.Struct({
    status: Schema.Literal("missing"),
    sample: Sample,
    reason: Schema.Literals(["shot_gone", "past_shot_end", "past_film_end", "picture_gone"]),
    message: Schema.String,
  }),
  /** Drawn unlike it was approved: another size, rate, renderer or input, each said. */
  Schema.Struct({ status: Schema.Literal("incomparable"), sample: Sample, differs: Schema.Array(Schema.String) }),
])
export type Result = typeof Result.Type

/** What tells this frame's drawing from the sample's: each a line, none when they're alike. */
export const differences = (
  sample: Sample,
  now: {
    readonly width: number
    readonly height: number
    readonly fps: number
    readonly backend: Backend
    readonly input: string
  },
): ReadonlyArray<string> => [
  ...(sample.width === now.width && sample.height === now.height
    ? []
    : [`size: ${sample.width}×${sample.height} approved, ${now.width}×${now.height} now`]),
  ...(sample.fps === now.fps ? [] : [`fps: ${sample.fps} approved, ${now.fps} now`]),
  ...(sample.backend === now.backend
    ? []
    : [`backend: ${sample.backend} approved, ${now.backend} now: check with --backend ${sample.backend}`]),
  ...(sample.input === now.input ? [] : ["input: the film's --input isn't the one it was approved with"]),
]

/** A line for each result, for a person reading a terminal. */
export const describe = (result: Result): string => {
  const where = keyOf(result.sample)
  switch (result.status) {
    case "unchanged":
      return `${where}: unchanged, at frame ${result.filmFrame} of the film`
    case "changed": {
      const { pixels, mean, box } = result.difference
      const area = box === undefined ? "" : ` in [${box.left}, ${box.top}]–[${box.right}, ${box.bottom}]`
      // How much as well as how widely: grain over the whole frame is many pixels, each a little.
      return `${where}: changed, ${(pixels * 100).toFixed(2)}% of its pixels${area}, ${mean.toFixed(1)} of 255 off on average, at frame ${result.filmFrame}: ${result.diff}`
    }
    case "missing":
      return `${where}: missing, ${result.message}`
    case "incomparable":
      return `${where}: not comparable, ${result.differs.join("; ")}`
  }
}
