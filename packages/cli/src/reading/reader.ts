import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as OnnxRuntime from "onnxruntime-node"
import * as Model from "@corte/speech/internal/model"
import { SpeechError } from "@corte/core/Speech"

// PP-OCRv6 (PaddlePaddle, Apache-2.0), as PaddlePaddle exported it to ONNX: its tiny detector, which
// maps where there is text on a picture, and a recognizer that reads a line of it in 50 languages,
// accents, ñ and ¿ included. corte find reads the words on a recording with them, the same on every
// machine. Two recognizers, one to choose by the machine: the medium one, on screens as recordings
// compress them, misses a third of the characters the tiny one does and reads better than Apple's
// Vision; the tiny one is a thirteenth of its size and three times as fast. The tiny detector finds
// the lines as well as the bigger ones, so both share it. They're downloaded and run as the speech
// models are, so they live beside them.
//
// The detector gives each pixel the chance it's text; the lines are the regions over a threshold,
// each grown by a margin, since the detector maps a line's core. The recognizer reads a line at 48
// pixels high and gives, for each column of 8 pixels, the chance of each character or of none, which
// greedy CTC decoding turns into the text and the column each character was read at.

const detectorFiles = {
  model: {
    path: "inference.onnx",
    size: 1_780_590,
    sha256: "193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8",
  },
} as const

// A recognizer's model, and its configuration, which lists the characters it reads in the order
// of its outputs. Both recognizers name them alike.
const recognizerFiles = { model: "inference.onnx", config: "inference.yml" } as const

/** The model that finds the lines of text on a picture, which every reader shares. */
export const detector: Model.Download = {
  name: "pp-ocrv6-tiny-det",
  title: "PP-OCRv6 tiny detector",
  description: "Finds the lines of text on a picture",
  license: "Apache-2.0",
  repository: "PaddlePaddle/PP-OCRv6_tiny_det_onnx",
  revision: "2ba1506c0380b8f0b03dd142459aac66d4421f6c",
  files: Object.values(detectorFiles),
  packages: ["onnxruntime-node"],
}

/** A reader `corte install reading` offers, by the recognizer it reads with. */
export const Name = Schema.Literals(["pp-ocrv6-medium", "pp-ocrv6-tiny"])
export type Name = typeof Name.Type

/** A reader of text: its recognizer, and whether it's the one to install without a reason not to. */
export interface Reader {
  readonly name: Name
  readonly title: string
  readonly description: string
  readonly recommended: boolean
  readonly recognizer: Model.Download
}

/** Each reader, by its name. */
export const byName = {
  "pp-ocrv6-medium": {
    name: "pp-ocrv6-medium",
    title: "PP-OCRv6 medium",
    description: "Reads small and compressed text best, about 1 s a frame of 1280×720",
    recommended: true,
    recognizer: {
      name: "pp-ocrv6-medium-rec",
      title: "PP-OCRv6 medium recognizer",
      description: "Reads a line of text in 50 languages",
      license: "Apache-2.0",
      repository: "PaddlePaddle/PP-OCRv6_medium_rec_onnx",
      revision: "50c7eacafc52fa7bcf4194e8cd08e46f8558504b",
      files: [
        {
          path: recognizerFiles.model,
          size: 76_554_979,
          sha256: "9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba",
        },
        {
          path: recognizerFiles.config,
          size: 150_580,
          sha256: "991b700facf5b50a7de193468207d5f4255b538dde0d312ae3b7c7a9b6873129",
        },
      ],
      packages: ["onnxruntime-node"],
    },
  },
  "pp-ocrv6-tiny": {
    name: "pp-ocrv6-tiny",
    title: "PP-OCRv6 tiny",
    description: "Three times as fast, a thirteenth of the size; misses more of small or compressed text",
    recommended: false,
    recognizer: {
      name: "pp-ocrv6-tiny-rec",
      title: "PP-OCRv6 tiny recognizer",
      description: "Reads a line of text in 50 languages",
      license: "Apache-2.0",
      repository: "PaddlePaddle/PP-OCRv6_tiny_rec_onnx",
      revision: "2612ab37152ae0a677521bae4e1e3d4fb4cf7c30",
      files: [
        {
          path: recognizerFiles.model,
          size: 4_462_639,
          sha256: "9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6",
        },
        {
          path: recognizerFiles.config,
          size: 55_571,
          sha256: "66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1",
        },
      ],
      packages: ["onnxruntime-node"],
    },
  },
} satisfies { readonly [N in Name]: Reader & { readonly name: N } }

/** The readers, the recommended one first. */
export const readers: ReadonlyArray<Reader> = Name.literals.map((name) => byName[name])

/** A box in a picture's pixels, from its top left. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** A picture to read: its size, and its pixels, three bytes each, blue, green, red, row by row. */
export interface Picture {
  readonly width: number
  readonly height: number
  readonly bgr: Uint8Array
}

/** A character read, and where across its line it sits. */
export interface Character {
  readonly text: string
  readonly left: number
  readonly right: number
}

/** A line read: its text, how sure the reader is (0 to 1), its box, and its characters. */
export interface Line {
  readonly text: string
  readonly confidence: number
  readonly box: Box
  readonly characters: ReadonlyArray<Character>
}

/**
 * The characters the recognizer reads, from its `inference.yml`: the list under `character_dict`,
 * one an item, quoted as YAML quotes it where a character needs it.
 */
export const dictionary = (yml: string): ReadonlyArray<string> => {
  const lines = yml.split("\n")
  const start = lines.findIndex((line) => line.trim() === "character_dict:")
  if (start < 0) return []
  const characters: Array<string> = []
  for (const line of lines.slice(start + 1)) {
    const item = /^\s+- (.*)$/.exec(line)
    if (item === null) break
    const value = item[1] ?? ""
    characters.push(
      value.length >= 2 && value.startsWith("'") && value.endsWith("'")
        ? value.slice(1, -1).replaceAll("''", "'")
        : value,
    )
  }
  return characters
}

/** `to` of a picture's pixels, read bilinearly from `from` of it, as floats, three a pixel. */
const resized = (picture: Picture, from: Box, width: number, height: number): Float32Array => {
  const out = new Float32Array(width * height * 3)
  const across = (from.right - from.left) / width
  const down = (from.bottom - from.top) / height
  const last = { x: picture.width - 1, y: picture.height - 1 }
  for (let y = 0; y < height; y++) {
    const fy = from.top + (y + 0.5) * down - 0.5
    const y0 = Math.max(0, Math.min(last.y, Math.floor(fy)))
    const y1 = Math.min(last.y, y0 + 1)
    const wy = Math.max(0, Math.min(1, fy - y0))
    for (let x = 0; x < width; x++) {
      const fx = from.left + (x + 0.5) * across - 0.5
      const x0 = Math.max(0, Math.min(last.x, Math.floor(fx)))
      const x1 = Math.min(last.x, x0 + 1)
      const wx = Math.max(0, Math.min(1, fx - x0))
      for (let channel = 0; channel < 3; channel++) {
        const at = (px: number, py: number) => picture.bgr[(py * picture.width + px) * 3 + channel] ?? 0
        const top = at(x0, y0) * (1 - wx) + at(x1, y0) * wx
        const bottom = at(x0, y1) * (1 - wx) + at(x1, y1) * wx
        out[(y * width + x) * 3 + channel] = top * (1 - wy) + bottom * wy
      }
    }
  }
  return out
}

/**
 * The size the detector reads a picture at, as PaddleOCR sizes it: its own, but at least 64 on its
 * short side and at most 4000 on its long one, each rounded to a multiple of 32.
 */
export const detectionSize = (width: number, height: number) => {
  const scale = Math.min(Math.max(1, 64 / Math.min(width, height)), 4000 / Math.max(width, height))
  return {
    width: Math.max(32, Math.round((width * scale) / 32) * 32),
    height: Math.max(32, Math.round((height * scale) / 32) * 32),
  }
}

// The detector's thresholds, from its configuration: a pixel is text over 0.2; a line is kept when
// its box averages 0.4; and it's grown by its area times 1.4 over its perimeter, on every side.
const textAt = 0.2
const lineAt = 0.4
const grown = 1.4

/**
 * The lines in the detector's map of a picture: each region of pixels over the threshold, as a box
 * grown by the margin the detector leaves, in the picture's pixels; those that are too small or too
 * faint are left out.
 */
export const regions = (
  map: Float32Array,
  size: { readonly width: number; readonly height: number },
  picture: { readonly width: number; readonly height: number },
): ReadonlyArray<Box & { readonly score: number }> => {
  const { width, height } = size
  const seen = new Uint8Array(width * height)
  const found: Array<Box & { readonly score: number }> = []
  const stack: Array<number> = []
  for (let start = 0; start < width * height; start++) {
    if (seen[start] === 1 || (map[start] ?? 0) <= textAt) continue
    let left = width
    let top = height
    let right = 0
    let bottom = 0
    seen[start] = 1
    stack.push(start)
    while (stack.length > 0) {
      const at = stack.pop() ?? 0
      const x = at % width
      const y = (at - x) / width
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + 1)
      const next = [
        x > 0 ? at - 1 : -1,
        x < width - 1 ? at + 1 : -1,
        y > 0 ? at - width : -1,
        y < height - 1 ? at + width : -1,
      ]
      for (const neighbor of next) {
        if (neighbor >= 0 && seen[neighbor] === 0 && (map[neighbor] ?? 0) > textAt) {
          seen[neighbor] = 1
          stack.push(neighbor)
        }
      }
    }
    const across = right - left
    const down = bottom - top
    if (Math.min(across, down) < 3) continue
    // How sure the detector is of the whole box, not only of the pixels over the threshold.
    let sum = 0
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) sum += map[y * width + x] ?? 0
    const score = sum / (across * down)
    if (score < lineAt) continue
    const margin = (across * down * grown) / (2 * (across + down))
    if (Math.min(across, down) + 2 * margin < 5) continue
    const sx = picture.width / width
    const sy = picture.height / height
    found.push({
      left: Math.max(0, (left - margin) * sx),
      top: Math.max(0, (top - margin) * sy),
      right: Math.min(picture.width, (right + margin) * sx),
      bottom: Math.min(picture.height, (bottom + margin) * sy),
      score,
    })
  }
  return found.sort((one, other) => one.top - other.top || one.left - other.left)
}

// The recognizer reads a line 48 pixels high and at most 3200 wide, its width a multiple of 8, one
// column of its output for each 8 pixels.
const lineHeight = 48
const widest = 3200

/** How the recognizer reads a line: the width it's drawn at, and the width of the input it's in. */
export const recognitionSize = (box: Box) => {
  const ratio = (box.right - box.left) / Math.max(1, box.bottom - box.top)
  const input = Math.min(widest, Math.max(320, Math.ceil((lineHeight * ratio) / 8) * 8))
  return { drawn: Math.max(1, Math.min(input, Math.ceil(lineHeight * ratio))), input }
}

/**
 * A line's text from the recognizer's output, `columns` by `classes`: at each column the likeliest
 * class, repeats and blanks (class 0) dropped; class `n` is the dictionary's `n - 1`th character,
 * and the one past it a space. Each character sits where its column falls on the line, from halfway
 * to the one before to halfway to the one after. Its confidence is the mean of its characters'.
 */
export const decode = (
  scores: Float32Array,
  columns: number,
  classes: number,
  characters: ReadonlyArray<string>,
  box: Box,
  size: { readonly drawn: number; readonly input: number },
): Line | undefined => {
  const read: Array<{ readonly text: string; readonly x: number; readonly chance: number }> = []
  // A column's pixels on the line: the input's columns are its width over `columns`, the line's
  // pixels its width over the width it was drawn at.
  const scale = (box.right - box.left) / size.drawn
  let previous = 0
  for (let column = 0; column < columns; column++) {
    let best = 0
    let chance = Number.NEGATIVE_INFINITY
    for (let index = 0; index < classes; index++) {
      const score = scores[column * classes + index] ?? Number.NEGATIVE_INFINITY
      if (score > chance) {
        chance = score
        best = index
      }
    }
    if (best !== 0 && best !== previous) {
      const x = box.left + ((column + 0.5) * size.input * scale) / columns
      read.push({ text: best - 1 < characters.length ? (characters[best - 1] ?? "") : " ", x, chance })
    }
    previous = best
  }
  // Spaces at either end are where nothing was read.
  while (read[0]?.text === " ") read.shift()
  while (read.at(-1)?.text === " ") read.pop()
  if (read.length === 0) return undefined
  // Each character from halfway to the one before to halfway to the one after; at an end of the
  // line, as far out as the step to its neighbor, and a character alone fills the box.
  const placed = read.map((character, index) => {
    const before = read[index - 1]?.x
    const after = read[index + 1]?.x
    const step = after !== undefined ? after - character.x : before !== undefined ? character.x - before : undefined
    const left =
      before !== undefined ? (before + character.x) / 2 : step !== undefined ? character.x - step / 2 : box.left
    const right =
      after !== undefined ? (character.x + after) / 2 : step !== undefined ? character.x + step / 2 : box.right
    return { text: character.text, left: Math.max(box.left, left), right: Math.min(box.right, right) }
  })
  return {
    text: placed.map((character) => character.text).join(""),
    confidence: read.reduce((total, character) => total + character.chance, 0) / read.length,
    box,
    characters: placed,
  }
}

/** The picture as the detector reads it: resized, scaled to 0–1, standardized, channel by channel. */
const detectionInput = (picture: Picture, size: { readonly width: number; readonly height: number }) => {
  const pixels = resized(
    picture,
    { left: 0, top: 0, right: picture.width, bottom: picture.height },
    size.width,
    size.height,
  )
  const area = size.width * size.height
  const mean = [0.485, 0.456, 0.406]
  const deviation = [0.229, 0.224, 0.225]
  const input = new Float32Array(3 * area)
  for (let index = 0; index < area; index++) {
    for (let channel = 0; channel < 3; channel++) {
      input[channel * area + index] =
        ((pixels[index * 3 + channel] ?? 0) / 255 - (mean[channel] ?? 0)) / (deviation[channel] ?? 1)
    }
  }
  return input
}

/** A line as the recognizer reads it: 48 high, scaled to −1–1, the rest of its width 0. */
const recognitionInput = (picture: Picture, box: Box, size: { readonly drawn: number; readonly input: number }) => {
  const pixels = resized(picture, box, size.drawn, lineHeight)
  const area = size.input * lineHeight
  const input = new Float32Array(3 * area)
  for (let y = 0; y < lineHeight; y++) {
    for (let x = 0; x < size.drawn; x++) {
      for (let channel = 0; channel < 3; channel++) {
        input[channel * area + y * size.input + x] = (pixels[(y * size.drawn + x) * 3 + channel] ?? 0) / 127.5 - 1
      }
    }
  }
  return input
}

const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })

// The runtime loads only when text is read.
const runtime = Effect.tryPromise({
  try: (): Promise<typeof OnnxRuntime> => import("onnxruntime-node"),
  catch: failed("Reading text runs on onnxruntime-node. Install it next to corte: bun add onnxruntime-node"),
})

const output = (result: OnnxRuntime.InferenceSession.OnnxValueMapType, name: string, title: string) => {
  const value = result[name]
  return value !== undefined && Schema.is(Model.Float32Data)(value.data)
    ? Effect.succeed({ data: value.data, dims: value.dims })
    : Effect.fail(new SpeechError({ message: `The ${title} returned no ${name}` }))
}

/**
 * A reader of text, for the scope it's made in, from the models in `detectorDirectory` and
 * `recognizerDirectory`: it gives a picture's lines, top to bottom, each with its text, its box and
 * where each of its characters sits.
 */
export const reader = Effect.fn("Reading.reader")(function* (detectorDirectory: string, recognizerDirectory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const characters = dictionary(
    yield* fs
      .readFileString(path.join(recognizerDirectory, recognizerFiles.config))
      .pipe(Effect.mapError(failed("Cannot read the recognizer's inference.yml"))),
  )
  if (characters.length === 0) {
    return yield* new SpeechError({ message: "The recognizer's inference.yml lists no characters" })
  }
  const ort = yield* runtime
  const detect = yield* Model.session(ort, path.join(detectorDirectory, detectorFiles.model.path))
  const recognize = yield* Model.session(ort, path.join(recognizerDirectory, recognizerFiles.model))
  const run = (session: Model.Session, input: Float32Array, dims: ReadonlyArray<number>, title: string) =>
    Effect.tryPromise({
      try: () => session.run({ [session.inputNames[0] ?? "x"]: new ort.Tensor("float32", input, dims) }),
      catch: failed(`The ${title} failed to read a picture`),
    }).pipe(Effect.flatMap((result) => output(result, session.outputNames[0] ?? "", title)))

  return Effect.fnUntraced(function* (picture: Picture) {
    const size = detectionSize(picture.width, picture.height)
    const map = yield* run(detect, detectionInput(picture, size), [1, 3, size.height, size.width], "detector")
    const lines: Array<Line> = []
    for (const box of regions(map.data, size, picture)) {
      const width = recognitionSize(box)
      const read = yield* run(
        recognize,
        recognitionInput(picture, box, width),
        [1, 3, lineHeight, width.input],
        "recognizer",
      )
      const [, columns = 0, classes = 0] = read.dims
      const line = decode(
        read.data,
        columns,
        classes,
        characters,
        { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        width,
      )
      if (line !== undefined) lines.push(line)
    }
    return lines
  })
})
