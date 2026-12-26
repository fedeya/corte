import { indexAt } from "@corte/assets/internal/media"
import { describe, expect, it } from "vitest"
import { Effect, Schema } from "effect"
import * as Find from "../src/reading/find.ts"
import * as Region from "../src/reading/region.ts"
import * as Ocr from "../src/reading/ocr.ts"
import * as Seen from "../src/reading/seen.ts"
import * as Reading from "../src/reading/reader.ts"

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
      expect.objectContaining({ start: 0.2, lastStart: 0.2, end: 0.24, frames: [3, 3], box: box(18, 8, 30, 16) }),
      // The box moving two frames running: one change from its first to its last.
      expect.objectContaining({ start: 0.28, lastStart: 0.32, end: 0.36, frames: [5, 6], box: box(18, 8, 38, 16) }),
    ])
    expect(changes[0]?.brightness.after).toBeLessThan(changes[0]?.brightness.before ?? 0)
  })

  it("leaves the out point off a last change with no known end", () => {
    const steps = stepsOf([gray(20, 10, 0), gray(20, 10, 255)], 20)
    const scan = { region: box(0, 0, 20, 10), width: 20, height: 10 }
    const [change] = Find.changesOf(steps, [0, 1.04], scan)
    if (!change) return expect.fail("missing change")
    expect(change).not.toHaveProperty("end")
    expect(change.lastStart).toBe(1.04)
    expect(Find.describeChange(change)).toContain("from 1.040 seconds (frame 1, lastStart 1.040 seconds)")
    const [known] = Find.changesOf(steps, [0, 1.04], scan, 1.08)
    if (!known) return expect.fail("missing final change")
    expect(Find.describeChange(known)).toContain("from 1.040 seconds to 1.080 seconds exclusive")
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
      {
        start: 1,
        lastStart: 1,
        end: 1.04,
        frames: [25, 25],
        share: 0.1,
        box: box(0, 0, 1, 1),
        brightness: { before: 1, after: 1 },
      },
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

  it("places a box of a picture on the frame as the film fits, moves and clips it", () => {
    const size = { width: 640, height: 360 }
    const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    const words = box(60, 260, 210, 284)
    // Half size at (100, 50).
    const half = {
      box: box(100, 50, 420, 230),
      fit: "contain" as const,
      transform: identity,
      shows: box(100, 50, 420, 230),
    }
    expect(Find.onFrame(words, size, half)).toEqual(box(130, 180, 205, 192))
    // Contained in a square box: letterboxed, centered.
    const square = { ...half, box: box(0, 0, 320, 320), shows: box(0, 0, 320, 320) }
    expect(Find.onFrame(box(0, 0, 640, 360), size, square)).toEqual(box(0, 70, 320, 250))
    // Covering it: cropped at the sides, so what's past the box doesn't show.
    const covered = { ...square, fit: "cover" as const }
    expect(Find.onFrame(box(0, 0, 100, 100), size, covered)).toBeUndefined()
    expect(Find.onFrame(box(320, 0, 330, 10), size, covered)).toEqual(box(160, 0, 168.9, 8.9))
    // Covering, then turned 45° about the box's center: a strip the crop leaves out doesn't show,
    // though where it would be turned lies inside what shows.
    const turn = Math.SQRT1_2
    const turned = {
      box: box(0, 0, 100, 100),
      fit: "cover" as const,
      transform: { a: turn, b: turn, c: -turn, d: turn, e: 50, f: 50 - 100 * turn },
      shows: box(-21, -21, 121, 121),
    }
    const wide = { width: 200, height: 100 }
    expect(Find.onFrame(box(0, 0, 25, 100), wide, turned)).toBeUndefined()
    expect(Find.onFrame(box(90, 40, 110, 60), wide, turned)).toBeDefined()
    // Stretched, then moved and doubled by the groups around it, and clipped by them.
    const moved = { ...half, fit: "fill" as const, transform: { a: 2, b: 0, c: 0, d: 2, e: 10, f: 0 } }
    expect(Find.onFrame(box(0, 0, 640, 360), size, { ...moved, shows: box(0, 0, 500, 1000) })).toEqual(
      box(210, 100, 500, 460),
    )
  })

  it("shows the same picture as the decoder, right up to the next timestamp", () => {
    const times = [0, 0.04, 0.08, 0.4, 0.44]
    expect([0, 0.034, 0.039999999, 0.04, 0.2, 0.39, 0.4, 9].map((time) => indexAt(times, time))).toEqual([
      0, 0, 0, 1, 2, 2, 3, 4,
    ])
    const fast = Array.from({ length: 300 }, (_, frame) => frame / 120)
    expect(indexAt(fast, 242 / 120)).toBe(242)
  })

  it("maps occurrences and changes to the film frames that show them, and where", () => {
    const size = { width: 100, height: 100 }
    const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    const placement = {
      box: box(0, 0, 100, 100),
      fit: "fill" as const,
      transform: identity,
      shows: box(0, 0, 100, 100),
    }
    // Film frames 0–5 show video frames 0, 0, 1, 2, 2, 3; frame 6 draws it into a texture.
    const shown: ReadonlyArray<Find.Shown> = [
      ...[0, 0, 1, 2, 2, 3].map((source, frame) => ({ frame, source, time: source / 10, placement })),
      { frame: 6, source: 3, time: 0.3, placement: undefined, texture: "screen" },
    ]
    const occurrence: Find.Occurrence = {
      line: "Hi",
      start: 0.1,
      end: 1,
      frames: [1, 3],
      box: box(10, 10, 20, 20),
      confidence: 1,
    }
    expect(Find.filmOccurrences([occurrence], shown, size)).toEqual([
      { line: "Hi", frames: [2, 5], box: box(10, 10, 20, 20), video: occurrence },
      { line: "Hi", frames: [6, 6], texture: "screen", video: occurrence },
    ])
    const change: Find.Change = {
      start: 0.1,
      lastStart: 0.1,
      end: 0.2,
      frames: [2, 2],
      share: 0.01,
      box: box(5, 5, 6, 6),
      brightness: { before: 1, after: 1 },
    }
    // First shown on film frame 3; a change the film skips over isn't shown.
    const areas = [undefined, undefined, box(5, 5, 6, 6)]
    expect(Find.filmChanges([change, { ...change, frames: [9, 9] }], shown, size, areas)).toEqual([
      { frame: 3, box: box(5, 5, 6, 6), video: change },
    ])
    // Clipped away on the first frame that plays it, shown on the next, which holds the same frame.
    const clipped = { ...placement, shows: box(50, 50, 100, 100) }
    const held: ReadonlyArray<Find.Shown> = [
      { frame: 0, source: 1, time: 0.1, placement },
      { frame: 1, source: 2, time: 0.2, placement: clipped },
      { frame: 2, source: 2, time: 0.2, placement },
    ]
    expect(Find.filmChanges([change], held, size, areas)).toEqual([{ frame: 2, box: box(5, 5, 6, 6), video: change }])
    // Changing at the left on frame 1 and the right on frame 2, in a film that shows only the right:
    // it shows on the film's frame 2, where the right changes, not on 1.
    const moving: Find.Change = { ...change, frames: [1, 2], box: box(0, 0, 100, 100) }
    const sides = [undefined, box(0, 0, 20, 100), box(80, 0, 100, 100)]
    const right: ReadonlyArray<Find.Shown> = [0, 1, 2].map((source) => ({
      frame: source,
      source,
      time: source / 10,
      placement: { ...placement, shows: box(80, 0, 100, 100) },
    }))
    expect(Find.filmChanges([moving], right, size, sides)).toEqual([
      { frame: 2, box: box(80, 0, 100, 100), video: moving },
    ])
    // Played fast, 0, 6, 12, then again from 7: black from 7 on shows first where the fast playing
    // skips to 12, against its 6, not where the replay starts already past it, which shows none.
    const black: Find.Change = { ...change, frames: [7, 7] }
    const replayed: ReadonlyArray<Find.Shown> = [
      ...[0, 6, 12].map((source, frame) => ({ frame, source, time: source / 10, placement })),
      ...[7, 8].map((source, at) => ({ frame: 10 + at, source, time: source / 10, placement })),
    ]
    expect(Find.filmChanges([black], replayed, size, [])).toEqual([{ frame: 2, box: box(5, 5, 6, 6), video: black }])
    expect(Find.filmChanges([black], replayed.slice(3), size, [])).toEqual([])
    // Drawn twice at once, at two places: an occurrence each, over every frame, not one a frame.
    const beside = { ...placement, box: box(100, 0, 200, 100), shows: box(100, 0, 200, 100) }
    const twice: ReadonlyArray<Find.Shown> = [0, 1, 2].flatMap((frame) => [
      { frame, source: 1, time: 0.1, placement },
      { frame, source: 1, time: 0.1, placement: beside },
    ])
    expect(Find.filmOccurrences([occurrence], twice, size).map(({ frames, box }) => ({ frames, box }))).toEqual([
      { frames: [0, 2], box: box(10, 10, 20, 20) },
      { frames: [0, 2], box: box(110, 10, 120, 20) },
    ])
    // A wide line the film moves 40 pixels over a frame: its box there, though most of it overlaps.
    const wide: Find.Occurrence = { ...occurrence, box: box(0, 10, 1000, 30) }
    const slid = (e: number) => ({
      ...placement,
      box: box(0, 0, 1000, 100),
      transform: { ...identity, e },
      shows: box(0, 0, 2000, 100),
    })
    const sliding: ReadonlyArray<Find.Shown> = [
      { frame: 0, source: 1, time: 0.1, placement: slid(0) },
      { frame: 1, source: 1, time: 0.1, placement: slid(40) },
      { frame: 2, source: 1, time: 0.1, placement: slid(40) },
    ]
    const big = { width: 1000, height: 100 }
    expect(Find.filmOccurrences([wide], sliding, big).map(({ frames, box }) => ({ frames, box }))).toEqual([
      { frames: [0, 0], box: box(0, 10, 1000, 30) },
      { frames: [1, 2], box: box(40, 10, 1040, 30) },
    ])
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

  it("takes a region as width x height + x + y, and says what's wrong with one it can't", () => {
    const decode = Schema.decodeUnknownSync(Region.RegionText)
    expect(decode("470x1040+0+0")).toEqual(box(0, 0, 470, 1040))
    expect(decode("40×30-10+20.5")).toEqual(box(-10, 20.5, 30, 50.5))
    expect(Region.print(box(-10, 20, 30, 50))).toBe("40x30-10+20")
    // Edges, as the answers give boxes, aren't a region: said so, not read as a wrong one.
    expect(() => decode("0,0,470,1040")).toThrow(/width x height \+ x \+ y/)
    expect(() => decode("0x20+10+0")).toThrow(/is empty/)
  })

  it("keeps what the film's frames as drawn show: a change or a text the film draws over isn't", () => {
    // A 100×100 film at 10 fps playing a video frame for frame. A card covers its left half on frames
    // 5–12, gray, darker from frame 7, and flashes over it on frame 15 alone.
    const width = 100
    const height = 100
    let drawn = 0
    const frames: Seen.Drawn<never> = {
      width,
      height,
      rgba: (frame, at, back) =>
        Effect.sync(() => {
          drawn += 1
          // The video's frame drawn: at its own time, or the one it's taken back to.
          const video = back === undefined ? frame : Math.round(back.then * 10)
          const across = at.right - at.left
          const rgba = new Uint8Array(across * (at.bottom - at.top) * 4).fill(255)
          for (let y = at.top; y < at.bottom; y++) {
            for (let x = at.left; x < at.right; x++) {
              const to = ((y - at.top) * across + x - at.left) * 4
              const card = x < 50 && ((frame >= 5 && frame <= 12) || frame === 15)
              // The video: dark words at 10–40 × 40–50; a change at 60–70 × 60–70 from its frame 3,
              // and one at 20–30 × 20–30 from its frame 7, under the card, which darkens then too.
              const words = x >= 10 && x < 40 && y >= 40 && y < 50
              const changed =
                (video >= 3 && x >= 60 && x < 70 && y >= 60 && y < 70) ||
                (video >= 7 && x >= 20 && x < 30 && y >= 20 && y < 30)
              const level = card ? (frame >= 7 && frame <= 12 ? 100 : 128) : words || changed ? 0 : 255
              rgba[to] = level
              rgba[to + 1] = level
              rgba[to + 2] = level
            }
          }
          return rgba
        }),
    }
    const words = box(10, 40, 40, 50)
    // A reader that reads the words where they're dark.
    let reads = 0
    const read = (
      picture: { readonly width: number; readonly bgr: Uint8Array },
      offset: { readonly left: number; readonly top: number },
    ) =>
      Effect.sync(() => {
        reads += 1
        const x = 10 - offset.left + 5
        const y = 40 - offset.top + 5
        const dark = (picture.bgr[(y * picture.width + x) * 3] ?? 255) < 64
        return dark ? [{ text: "OK", box: words, confidence: 1 }] : []
      })
    const occurrence: Find.FilmOccurrence = {
      line: "OK",
      frames: [0, 19],
      box: words,
      video: { line: "OK", frames: [0, 19], box: words, confidence: 1 },
    }
    const seen = Effect.runSync(Seen.seenOccurrences([occurrence], "ok", frames, read))
    // Split on the exact frames the card covers it, the one-frame flash too.
    expect(seen.occurrences.map(({ frames }) => frames)).toEqual([
      [0, 4],
      [13, 14],
      [16, 19],
    ])
    // Read once a picture: as it is, under the gray card, and under the darker one.
    expect(reads).toBe(3)
    expect(seen.drawn).toBe(20)
    // The change at 3 shows; the one at 7 is under the card, which changes there too, and doesn't.
    const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    const placement = {
      box: box(0, 0, 100, 100),
      fit: "fill" as const,
      transform: identity,
      shows: box(0, 0, 100, 100),
    }
    const shown = Array.from({ length: 20 }, (_, frame) => ({ frame, source: frame, time: frame / 10, placement }))
    const change = (frames: readonly [number, number], at: Find.Box): Find.Change => ({
      start: 0,
      lastStart: 0,
      frames,
      share: 0.01,
      box: at,
      brightness: { before: 1, after: 1 },
    })
    const open = change([3, 3], box(60, 60, 70, 70))
    const under = change([7, 7], box(20, 20, 30, 30))
    const candidates = Find.changeCandidates([open, under], shown, { width, height }, [])
    const changes = Effect.runSync(Seen.seenChanges(candidates, frames)).changes
    expect(changes).toEqual([{ frame: 3, box: box(60, 60, 70, 70), video: open }])
    // Taken back along its own playing, as the film drew it: at twice the rate, 30 fps footage shows
    // 0, 2, 4 on the film's frames, and the change on 2 is seen against 0, not 1; with another playing
    // a second behind, still its own. A playing first drawn already past the change shows none.
    const twice = [0, 1, 2].map((frame) => ({ frame, source: 2 * frame, time: (2 * frame) / 30, placement }))
    const thenOf = (on: ReadonlyArray<Find.Shown>, at: readonly [number, number]) =>
      Find.changeCandidates([change(at, box(0, 0, 10, 10))], on, { width, height }, [])
        .flat()
        .map(({ found, then }) => [found.frame, then])
    expect(thenOf(twice, [2, 2])).toEqual([[1, 0]])
    const two = Array.from({ length: 21 }, (_, frame) => [
      { frame, source: frame, time: frame / 10, placement },
      { frame, source: Math.max(0, frame - 10), time: Math.max(0, frame - 10) / 10, placement },
    ]).flat()
    expect(thenOf(two, [20, 20])).toEqual([[20, expect.closeTo(1.9)]])
    expect(thenOf(twice.slice(1), [2, 2])).toEqual([])
    expect(drawn).toBeGreaterThan(20)
  })

  it("says what a film shows of changes it skips over: the pixels decide, not the changes' boxes", () => {
    // A 100×100 video, frame for frame on the film's frames but for a playing that shows 0 and then
    // 6: each frame's pixels by `paint`, and the frames as drawn crop them where the film shows them.
    const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    const size = { width: 100, height: 100 }
    const film = (paint: (source: number, x: number, y: number) => number, shows = box(0, 0, 100, 100)) => {
      const placement = { box: box(0, 0, 100, 100), fit: "fill" as const, transform: identity, shows }
      const shown: ReadonlyArray<Find.Shown> = [0, 6].map((source, frame) => ({
        frame,
        source,
        time: source / 10,
        placement,
      }))
      const frames: Seen.Drawn<never> = {
        ...size,
        rgba: (frame, at, back) =>
          Effect.sync(() => {
            const source = back === undefined ? (shown[frame]?.source ?? 0) : Math.round(back.then * 10)
            const rgba = new Uint8Array((at.right - at.left) * (at.bottom - at.top) * 4)
            for (let y = at.top; y < at.bottom; y++) {
              for (let x = at.left; x < at.right; x++) {
                const inside = x >= shows.left && x < shows.right && y >= shows.top && y < shows.bottom
                const level = inside ? paint(source, x, y) : 48
                rgba.set([level, level, level, 255], ((y - at.top) * (at.right - at.left) + (x - at.left)) * 4)
              }
            }
            return rgba
          }),
      }
      return (changes: ReadonlyArray<Find.Change>, areas: ReadonlyArray<Find.Box | undefined> = []) =>
        Effect.runSync(Seen.seenChanges(Find.changeCandidates(changes, shown, size, areas), frames)).changes
    }
    const change = (frames: readonly [number, number], at: Find.Box): Find.Change => ({
      start: 0,
      lastStart: 0,
      frames,
      share: 0.01,
      box: at,
      brightness: { before: 1, after: 1 },
    })
    const inside = (x: number, y: number, at: Find.Box) => x >= at.left && x < at.right && y >= at.top && y < at.bottom
    // Black on 1, white on 3, black again on 5, at one place; black from 3 at another: what the film
    // shows, 0 then 6, is each place black once, said as the latest change there.
    const place = box(10, 10, 20, 20)
    const other = box(40, 40, 50, 50)
    const flicker = film((source, x, y) =>
      (inside(x, y, place) && (source === 1 || source === 2 || source >= 5)) || (inside(x, y, other) && source >= 3)
        ? 0
        : 255,
    )
    expect(
      flicker([change([1, 1], place), change([3, 3], place), change([3, 3], other), change([5, 5], place)]),
    ).toEqual([
      { frame: 1, box: place, video: change([5, 5], place) },
      { frame: 1, box: other, video: change([3, 3], other) },
    ])
    // A flash undone before the frame the film shows: none.
    const flash = film((source, x, y) => (inside(x, y, place) && source >= 1 && source <= 2 ? 0 : 255))
    expect(flash([change([1, 1], place), change([3, 3], place)])).toEqual([])
    // Black over all on 1, white again on 3 at the right edge only, the film showing the left: black.
    const left = film((source, x) => (source >= 1 && !(source >= 3 && x >= 90) ? 0 : 255), box(0, 0, 80, 100))
    expect(left([change([1, 1], box(0, 0, 100, 100)), change([3, 3], box(90, 0, 100, 100))])).toEqual([
      { frame: 1, box: box(0, 0, 80, 100), video: change([1, 1], box(0, 0, 100, 100)) },
    ])
    // The center black on 1; from 3 to 10 the top-left corner, then the bottom-right, which a box of
    // the whole run holds the center in; the film showing the center: the center's change.
    const center = box(40, 40, 60, 60)
    const corners = film(
      (source, x, y) =>
        (inside(x, y, center) && source >= 1) ||
        (inside(x, y, box(0, 0, 10, 10)) && source >= 3) ||
        (inside(x, y, box(90, 90, 100, 100)) && source >= 8)
          ? 0
          : 255,
      center,
    )
    const run = change([3, 10], box(0, 0, 100, 100))
    const areas = Array.from({ length: 11 }, (_, source) =>
      source < 3 ? undefined : source < 8 ? box(0, 0, 10, 10) : box(90, 90, 100, 100),
    )
    expect(corners([change([1, 1], center), run], areas)).toEqual([
      { frame: 1, box: center, video: change([1, 1], center) },
    ])
  })
})
