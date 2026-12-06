import { describe, expect, it } from "vitest"
import * as Snapshot from "../packages/cli/src/reading/snapshot.ts"

// Approved frames compared with frames drawn now, pixel by pixel, without a film.

/** A frame `width` by `height` of one straight RGBA color. */
const plain = (width: number, height: number, color: readonly [number, number, number, number]) => {
  const rgba = new Uint8Array(width * height * 4)
  for (let at = 0; at < rgba.length; at += 4) rgba.set(color, at)
  return rgba
}

const sample = (shot: string | undefined, frame: number, filmFrame: number): Snapshot.Sample => ({
  ...(shot === undefined ? {} : { shot }),
  frame,
  filmFrame,
  file: Snapshot.fileOf({ shot, frame }),
  width: 4,
  height: 2,
  fps: 10,
  backend: "resvg",
  input: "abc",
})

describe("snapshot", () => {
  it("finds no change in rounding, and where a change is, however small", () => {
    const expected = plain(4, 2, [100, 100, 100, 255])
    expect(Snapshot.compare(expected, plain(4, 2, [102, 98, 100, 255]), 4)).toEqual({ pixels: 0, mean: 1, max: 2 })
    const actual = expected.slice()
    actual.set([100, 100, 140, 255], (1 * 4 + 2) * 4)
    expect(Snapshot.compare(expected, actual, 4)).toEqual({
      pixels: 0.125,
      mean: 1.25,
      max: 40,
      box: { left: 2, top: 1, right: 3, bottom: 2 },
    })
  })

  it("counts a change of transparency as a change", () => {
    const difference = Snapshot.compare(plain(4, 2, [0, 0, 0, 0]), plain(4, 2, [0, 0, 0, 255]), 4)
    expect(difference).toMatchObject({ pixels: 1, box: { left: 0, top: 0, right: 4, bottom: 2 } })
  })

  it("draws approved, now and the change side by side, the change in red", () => {
    const expected = plain(4, 2, [0, 0, 255, 255])
    const actual = expected.slice()
    actual.set([0, 255, 0, 255], 0)
    const { width, height, rgba } = Snapshot.sideBySide(expected, actual, 4, 2)
    expect([width, height]).toEqual([4 * 3 + 4 * 2, 2])
    const at = (x: number, y: number) => [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    expect(at(0, 0)).toEqual([0, 0, 255, 255])
    expect(at(8, 0)).toEqual([0, 255, 0, 255])
    expect(at(16, 0)).toEqual([255, 59, 59, 255])
    expect(at(17, 0)).not.toEqual([255, 59, 59, 255])
  })

  it("keys a sample by its shot and its frame there, and approves it again in its place", () => {
    expect(Snapshot.keyOf({ shot: "Méliès moon", frame: 30 })).toBe("Méliès moon@30")
    expect(Snapshot.fileOf({ shot: "Méliès moon", frame: 30 })).toMatch(/^Méliès-moon@30\.[0-9a-f]{8}\.png$/)
    expect(Snapshot.fileOf({ frame: 12 })).toMatch(/^12\.[0-9a-f]{8}\.png$/)
    // Keys that read alike as a file name, or alike to a disk that doesn't tell case apart.
    const lower = (key: { shot: string; frame: number }) => Snapshot.fileOf(key).toLowerCase()
    expect(lower({ shot: "A B", frame: 0 })).not.toBe(lower({ shot: "A-B", frame: 0 }))
    expect(lower({ shot: "Moon", frame: 0 })).not.toBe(lower({ shot: "moon", frame: 0 }))
    expect(Snapshot.fileOf({ shot: "A B", frame: 0 })).toBe(Snapshot.fileOf({ shot: "A B", frame: 0 }))
    const kept = [sample("A", 0, 0), sample("B", 2, 22), sample("A", 9, 9)]
    const again = { ...sample("B", 2, 32), input: "def" }
    expect(Snapshot.merge(kept, [again, sample("C", 0, 40)]).map((each) => [Snapshot.keyOf(each), each.input])).toEqual(
      [
        ["A@0", "abc"],
        ["A@9", "abc"],
        ["B@2", "def"],
        ["C@0", "abc"],
      ],
    )
  })

  it("picks a shot's samples to forget, or a film's without shots, all or at some frames", () => {
    const samples = [sample("A", 0, 0), sample("A", 9, 9), sample(undefined, 3, 3), sample(undefined, 7, 7)]
    const keys = (shot: string | undefined, frames?: ReadonlyArray<number>) =>
      Snapshot.chosen(samples, shot, frames).map(Snapshot.keyOf)
    expect(keys("A")).toEqual(["A@0", "A@9"])
    expect(keys("A", [9])).toEqual(["A@9"])
    expect(keys(undefined)).toEqual(["3", "7"])
    expect(keys(undefined, [7])).toEqual(["7"])
  })

  it("says what makes a frame not comparable, and suggests the backend it was approved with", () => {
    const now = { width: 4, height: 2, fps: 10, backend: "resvg" as const, input: "abc" }
    expect(Snapshot.differences(sample("A", 0, 0), now)).toEqual([])
    expect(
      Snapshot.differences({ ...sample("A", 0, 0), backend: "skia-cpu" }, { ...now, width: 8, input: "x" }),
    ).toEqual([
      "size: 4×2 approved, 8×2 now",
      "backend: skia-cpu approved, resvg now: check with --backend skia-cpu",
      "input: the film's --input isn't the one it was approved with",
    ])
  })
})
