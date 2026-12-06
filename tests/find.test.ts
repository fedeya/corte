import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import * as Find from "../packages/cli/src/reading/find.ts"
import * as Ocr from "../packages/cli/src/reading/ocr.ts"
import * as Reading from "../packages/core/src/speech/reading.ts"

// A gray frame `width` by `height`, all `level`, with boxes painted on it.
const gray = (
  width: number,
  height: number,
  level: number,
  boxes: ReadonlyArray<{ readonly box: Find.Box; readonly level: number }> = [],
) => {
  const frame = new Uint8Array(width * height).fill(level)
  for (const { box, level: paint } of boxes) {
    for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) frame[y * width + x] = paint
  }
  return frame
}

// The steps between frames, as the scan makes them.
const stepsOf = (frames: ReadonlyArray<Uint8Array>, width: number): ReadonlyArray<Find.Step> =>
  frames.map((frame, index) => {
    const previous = frames[index - 1]
    return previous === undefined
      ? { changed: 0, box: undefined, brightness: Find.brightnessOf(frame) }
      : Find.step(previous, frame, width)
  })

const box = (left: number, top: number, right: number, bottom: number): Find.Box => ({ left, top, right, bottom })

describe("corte find", () => {
  it("finds a region's changes at the frames' own times, a run of changed frames as one", () => {
    const white = gray(40, 20, 255)
    const boxed = gray(40, 20, 255, [{ box: box(4, 4, 10, 8), level: 0 }])
    const moved = (at: number) => gray(40, 20, 255, [{ box: box(4 + at, 4, 10 + at, 8), level: 0 }])
    // Uneven times: a frame dropped before the box shows, as a recording under load drops them.
    const times = [0, 0.04, 0.08, 0.2, 0.24, 0.28, 0.32, 0.36]
    const frames = [white, white, white, boxed, boxed, moved(2), moved(4), moved(4)]
    // Scanned at half size: boxes come back in the picture's pixels.
    const changes = Find.changesOf(stepsOf(frames, 40), times, { region: box(10, 0, 90, 40), width: 40, height: 20 })
    expect(changes).toEqual([
      expect.objectContaining({ start: 0.2, end: 0.2, frames: [3, 3], box: box(18, 8, 30, 16) }),
      // The box moving two frames running: one change from its first to its last.
      expect.objectContaining({ start: 0.28, end: 0.32, frames: [5, 6], box: box(18, 8, 38, 16) }),
    ])
    expect(changes[0]?.brightness.after).toBeLessThan(changes[0]?.brightness.before ?? 0)
  })

  it("leaves out what moves a gray level less than a video's noise, or fewer pixels than a blink", () => {
    const base = gray(20, 10, 100)
    const noisy = gray(20, 10, 100 + Find.levelStep)
    const speck = gray(20, 10, 100, [{ box: box(0, 0, 1, Find.fewestPixels - 1), level: 255 }])
    const steps = stepsOf([base, noisy, base, speck], 20)
    expect(Find.changesOf(steps, [0, 1, 2, 3], { region: box(0, 0, 20, 10), width: 20, height: 10 })).toEqual([])
  })

  it("reads a text once a still run, and at most ten times a second", () => {
    const changes: ReadonlyArray<Find.Change> = [
      { start: 1, end: 1, frames: [25, 25], share: 0.1, box: box(0, 0, 1, 1), brightness: { before: 1, after: 1 } },
    ]
    const times = Array.from({ length: 50 }, (_, index) => index / 25)
    expect(Find.stillRuns(changes, times)).toEqual([
      { first: 0, last: 24 },
      { first: 25, last: 49 },
    ])
    // Footage that changes every frame, two seconds of it: read ten times a second, not 25.
    const always = Array.from({ length: 49 }, (_, index) => ({
      ...changes[0]!,
      frames: [index + 1, index + 1] as const,
    }))
    expect(Find.stillRuns(always, times).length).toBeLessThanOrEqual(20)
    // A scroll, one change from frame 1 to 49: read while it moves, ten times a second, and on the
    // picture it settles on, though that comes sooner than a tenth of a second after the last read.
    const scroll: Find.Change = { ...changes[0]!, frames: [1, 47] }
    const read = Find.stillRuns([scroll], times).map(({ first }) => first)
    expect(read).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 47])
  })

  it("keeps a text that stays put over runs as one place, and splits it where it moves or goes", () => {
    const at = (left: number) => box(left, 100, left + 80, 120)
    const line = (where: Find.Box, matched?: ReadonlyArray<Find.Box>): Find.Line => ({
      text: "Allow once",
      box: where,
      confidence: 0.9,
      ...(matched === undefined ? {} : { matched }),
    })
    const reads: ReadonlyArray<Find.Read> = [
      { first: 0, last: 9, lines: [] },
      { first: 10, last: 19, lines: [line(at(10))] },
      { first: 20, last: 29, lines: [line(at(10))] },
      { first: 30, last: 39, lines: [line(at(200))] },
      { first: 40, last: 49, lines: [{ text: "Deny", box: at(200), confidence: 1 }] },
    ]
    const times = Array.from({ length: 50 }, (_, index) => index / 10)
    expect(Find.occurrencesOf(reads, "allow  ONCE", times, 5)).toEqual([
      { line: "Allow once", start: 1, end: 3, frames: [10, 29], box: at(10), confidence: 0.9 },
      { line: "Allow once", start: 3, end: 4, frames: [30, 39], box: at(200), confidence: 0.9 },
    ])
    // Read a pixel off, it stays; moved by 20 pixels, it's a new place, with its box.
    const nudged = [
      { first: 0, last: 9, lines: [line(at(10))] },
      { first: 10, last: 19, lines: [line(box(11, 99, 91, 120))] },
      { first: 20, last: 29, lines: [line(at(30))] },
    ]
    expect(
      Find.occurrencesOf(nudged, "allow", undefined, undefined).map(({ frames, box }) => ({ frames, box })),
    ).toEqual([
      { frames: [0, 19], box: at(10) },
      { frames: [20, 29], box: at(30) },
    ])
    // The reader's box of the words looked for, over the line's.
    const words = box(10, 100, 50, 120)
    expect(
      Find.occurrencesOf([{ first: 0, last: 0, lines: [line(at(10), [words])] }], "Allow", undefined, undefined),
    ).toEqual([{ line: "Allow once", frames: [0, 0], box: words, confidence: 0.9 }])
    // Words in another order, or a pattern's characters, are only words.
    expect(Find.matches(line(at(0)), "once Allow")).toEqual([])
    expect(Find.matches({ ...line(at(0)), text: "a.b" }, "a.b")).toEqual([at(0)])
    expect(Find.matches({ ...line(at(0)), text: "axb" }, "a.b")).toEqual([])
    // Accents aside, either way.
    expect(Find.matches({ ...line(at(0)), text: "¿Querés?" }, "queres")).toEqual([at(0)])
    expect(Find.matches({ ...line(at(0)), text: "Nandu" }, "ñandú")).toEqual([at(0)])
    // Spacing aside, as a reader joins words at punctuation or splits them.
    expect(Find.matches({ ...line(at(0)), text: "v2.4.1— 98% listo" }, "2.4.1 — 98%")).toEqual([at(0)])
    expect(Find.matches({ ...line(at(0)), text: "Allow on ce" }, "allowonce")).toEqual([at(0)])
  })

  it("says the rate the frames came at, and warns of a header that says another or of gaps", () => {
    const even = Array.from({ length: 26 }, (_, index) => index / 25)
    expect(Find.rateOf(even, 30)).toEqual({ header: 30, frames: 25, steady: true })
    expect(Find.rateWarnings(Find.rateOf(even, 30))).toEqual([expect.stringContaining("header says 30 fps")])
    expect(Find.rateWarnings(Find.rateOf(even, 25))).toEqual([])
    const gap = [...even.slice(0, 10), ...even.slice(10).map((time) => time + 0.3)]
    expect(Find.rateOf(gap, 25)?.steady).toBe(false)
    expect(Find.rateOf([0], 25)).toBeUndefined()
  })

  it("takes the characters the recognizer reads from its configuration, as YAML quotes them", () => {
    const yml = [
      "PostProcess:",
      "  name: CTCLabelDecode",
      "  character_dict:",
      "  - a",
      "  - ''''",
      "  - '!'",
      "  - ñ",
      "",
    ].join("\n")
    expect(Reading.dictionary(yml)).toEqual(["a", "'", "!", "ñ"])
    expect(Reading.dictionary("Global: {}")).toEqual([])
  })

  it("sizes a picture for the detector as PaddleOCR does: multiples of 32, at least 64 short, at most 4000 long", () => {
    expect(Reading.detectionSize(640, 360)).toEqual({ width: 640, height: 352 })
    expect(Reading.detectionSize(20, 10)).toEqual({ width: 128, height: 64 })
    expect(Reading.detectionSize(8000, 4000)).toEqual({ width: 4000, height: 2016 })
  })

  it("finds the lines in the detector's map, grown by its margin, and leaves out faint or tiny ones", () => {
    const size = { width: 64, height: 32 }
    const map = new Float32Array(size.width * size.height)
    const fill = (region: Find.Box, chance: number) => {
      for (let y = region.top; y < region.bottom; y++) {
        for (let x = region.left; x < region.right; x++) map[y * size.width + x] = chance
      }
    }
    fill(box(10, 10, 30, 16), 0.9)
    fill(box(40, 4, 60, 10), 0.3)
    fill(box(40, 20, 42, 30), 0.9)
    // At twice the detector's size: the box grown by 20 × 6 × 1.4 / (2 × 26) on every side, doubled.
    const found = Reading.regions(map, size, { width: 128, height: 64 })
    expect(found).toHaveLength(1)
    const margin = (20 * 6 * 1.4) / 52
    expect(found[0]?.left).toBeCloseTo((10 - margin) * 2)
    expect(found[0]?.top).toBeCloseTo((10 - margin) * 2)
    expect(found[0]?.right).toBeCloseTo((30 + margin) * 2)
    expect(found[0]?.bottom).toBeCloseTo((16 + margin) * 2)
  })

  it("decodes a line greedily, a repeat as one and a blank between as two, each character where it was read", () => {
    // Classes: blank, "a", "b", then a space. Columns 8 pixels wide on a line drawn as it is.
    const columns = [1, 1, 0, 2, 3, 1, 0, 1, 3]
    const scores = new Float32Array(columns.length * 4)
    columns.forEach((best, column) => {
      scores[column * 4 + best] = 0.5 + column / 100
    })
    const line = box(100, 0, 172, 48)
    const read = Reading.decode(scores, columns.length, 4, ["a", "b"], line, { drawn: 72, input: 72 })
    // Read at 104, 128, 136, 144 and 160; the space at the end is where nothing was.
    expect(read?.text).toBe("ab aa")
    expect(read?.characters).toEqual([
      { text: "a", left: 100, right: 116 },
      { text: "b", left: 116, right: 132 },
      { text: " ", left: 132, right: 140 },
      { text: "a", left: 140, right: 152 },
      { text: "a", left: 152, right: 168 },
    ])
    expect(read?.confidence).toBeCloseTo((0.5 + 0.53 + 0.54 + 0.55 + 0.57) / 5)
    expect(Reading.decode(new Float32Array(8), 2, 4, ["a", "b"], line, { drawn: 72, input: 72 })).toBeUndefined()
  })

  it("boxes the words looked for from the characters that read them, in the whole picture", () => {
    const text = "Allow once or deny"
    const line: Reading.Line = {
      text,
      confidence: 0.9,
      box: box(0, 2, 180, 22),
      characters: Array.from(text, (character, index) => ({
        text: character,
        left: index * 10,
        right: index * 10 + 10,
      })),
    }
    expect(Ocr.lineOf(line, "allow  ONCE", { left: 100, top: 50 })).toEqual({
      text,
      confidence: 0.9,
      box: box(100, 52, 280, 72),
      matched: [box(100, 52, 200, 72)],
    })
    expect(Ocr.lineOf(line, "deny", { left: 0, top: 0 }).matched).toEqual([box(140, 2, 180, 22)])
    expect(Ocr.lineOf(line, "allow", { left: 0, top: 0 }).matched).toEqual([box(0, 2, 50, 22)])
    expect(Ocr.lineOf(line, "accept", { left: 0, top: 0 })).not.toHaveProperty("matched")
    // A line the detector cut in two is one again, words looked for across the cut found; a word a
    // column away, or on the row below, stays apart.
    const piece = (words: string, left: number, top: number): Reading.Line => ({
      text: words,
      confidence: 0.8,
      box: box(left, top, left + words.length * 10, top + 20),
      characters: Array.from(words, (character, index) => ({
        text: character,
        left: left + index * 10,
        right: left + index * 10 + 10,
      })),
    })
    const rows = Ocr.rowsOf([piece("once", 62, 4), piece("Deny", 400, 2), piece("Allow", 0, 2), piece("or", 0, 30)])
    expect(rows.map(({ text, box }) => ({ text, box }))).toEqual([
      { text: "Allow once", box: box(0, 2, 102, 24) },
      { text: "or", box: box(0, 30, 20, 50) },
      { text: "Deny", box: box(400, 2, 440, 22) },
    ])
    expect(Ocr.lineOf(rows[0] ?? line, "allow once", { left: 0, top: 0 }).matched).toEqual([box(0, 2, 102, 24)])
    // A character that holds an accent is one character, wherever the match starts.
    const accented: Reading.Line = {
      ...line,
      text: "Sí, guardar",
      characters: Array.from("Sí, guardar", (character, index) => ({
        text: character,
        left: index * 10,
        right: index * 10 + 10,
      })),
    }
    expect(Ocr.lineOf(accented, "guardar", { left: 0, top: 0 }).matched).toEqual([box(40, 2, 180, 22)])
    expect(Ocr.lineOf(accented, "si", { left: 0, top: 0 }).matched).toEqual([box(0, 2, 20, 22)])
    // Said twice on a line: each place, and each an occurrence of its own.
    const twice: Reading.Line = {
      ...line,
      text: "OK, then OK",
      characters: Array.from("OK, then OK", (character, index) => ({
        text: character,
        left: index * 10,
        right: index * 10 + 10,
      })),
    }
    const both = Ocr.lineOf(twice, "ok", { left: 0, top: 0 })
    expect(both.matched).toEqual([box(0, 2, 20, 22), box(90, 2, 180, 22)])
    expect(Find.occurrencesOf([{ first: 0, last: 0, lines: [both] }], "ok", undefined, undefined)).toEqual([
      { line: "OK, then OK", frames: [0, 0], box: box(0, 2, 20, 22), confidence: 0.9 },
      { line: "OK, then OK", frames: [0, 0], box: box(90, 2, 180, 22), confidence: 0.9 },
    ])
  })

  it("takes a region as left,top,right,bottom, and says what's wrong with one it can't", () => {
    const decode = Schema.decodeUnknownSync(Find.RegionText)
    expect(decode("0, 0,470,1040")).toEqual(box(0, 0, 470, 1040))
    expect(() => decode("0,0,470")).toThrow(/left,top,right,bottom/)
    expect(() => decode("10,0,5,20")).toThrow(/is empty/)
  })
})
