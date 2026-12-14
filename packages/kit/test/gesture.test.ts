import { describe, expect, it } from "@effect/vitest"
import { Duration } from "effect"
import { Moment, type Space, Video } from "corte-video"
import { Gesture } from "corte-video/kit"

const at = (age: number, fps = 60) => Video.makeNow({ age, length: "6 seconds", fps })
const s = Duration.seconds
// A key whose top drops 0.1 as it gives, and another one 1 to its right that doesn't move.
const key = (pressure: number): Space.SurfacePoint => ({ point: [0, -0.1 * pressure, 0], normal: [0, 1, 0] })
const next: Space.SurfacePoint = { point: [1, 0, 0], normal: [0, 1, 0] }
// Pressed at 1 second and let go at 2, then the next one from 3 to 4, with the cue sheet's
// lengths at 60 frames a second.
const sheet = {
  clearance: 0.08,
  hover: 0.1,
  approach: "5 frames",
  travel: "2 frames",
  release: "4 frames",
  lift: "6 frames",
  holds: [
    { on: key, down: s(1), up: s(2) },
    { on: next, down: s(3), up: s(4) },
  ],
} as const
const touch = (age: number, fps = 60) => Gesture.touch({ time: at(age, fps), ...sheet })
const height = (age: number) => touch(age).target.clearance - sheet.clearance

describe("a touch", () => {
  it("releases a short tap from the depth reached when the finger lets go", () => {
    const pressure = (age: number) =>
      Gesture.touch({ time: at(age), clearance: 0.08, hover: 0.1, holds: [{ on: key, down: s(1), up: s(1.01) }] })
        .pressures[0] ?? 0
    const peak = pressure(1.01)
    expect(peak).toBeGreaterThan(0)
    expect(peak).toBeLessThan(1)
    expect(pressure(1.02)).toBeLessThan(peak)
    expect(pressure(1.045)).toBeCloseTo(peak / 2, 10)
    expect(pressure(1.08)).toBeCloseTo(0, 10)
  })

  it("lands before the key gives, stays on it while it comes back, and lifts after", () => {
    expect(touch(0.5)).toEqual({
      target: { point: [0, 0, 0], normal: [0, 1, 0], clearance: 0.18 },
      pressures: [0, 0],
      touching: false,
    })
    // On the key as it starts down, and the key all the way down two frames later, the tip with it.
    expect(touch(1)).toEqual({
      target: { point: [0, 0, 0], normal: [0, 1, 0], clearance: 0.08 },
      pressures: [0, 0],
      touching: true,
    })
    expect(touch(1 + 2 / 60).pressures).toEqual([1, 0])
    expect(touch(1.5).target).toEqual({ point: [0, -0.1, 0], normal: [0, 1, 0], clearance: 0.08 })
    // The key is back four frames after it's let go, with the tip still on it: contact isn't pressure.
    expect(touch(2 + 4 / 60)).toMatchObject({ pressures: [0, 0], touching: true })
    expect(height(2 + 4 / 60)).toBe(0)
    expect(touch(2 + 5 / 60).touching).toBe(false)
    expect(height(2 + 5 / 60)).toBeGreaterThan(0)
  })

  it("rises, crosses to the next surface at the top, and comes down on it in time", () => {
    // Up for six frames, across, and down for five frames before 3 seconds: no slide while low.
    for (const age of [2.08, 2.1, 2.16]) expect(touch(age).target.point[0]).toBe(0)
    expect(height(2 + 10 / 60)).toBeCloseTo(0.1, 12)
    // Halfway across halfway between the top of the rise and the start of the descent.
    const middle = (2 + 4 / 60 + 6 / 60 + 3 - 5 / 60) / 2
    expect(touch(middle).target.point[0]).toBeCloseTo(0.5, 9)
    expect(height(middle)).toBeCloseTo(0.1, 12)
    for (const age of [3 - 5 / 60, 2.95, 2.99]) expect(touch(age).target.point[0]).toBe(1)
    expect(touch(3)).toMatchObject({ target: { point: [1, 0, 0], clearance: 0.08 }, touching: true })
    expect(touch(4.5).target).toEqual({ point: [1, 0, 0], normal: [0, 1, 0], clearance: 0.18 })
  })

  it("crosses as it rises when two holds come too close for a rise and a descent", () => {
    const quick = (age: number) =>
      Gesture.touch({
        ...sheet,
        time: at(age),
        holds: [
          { on: key, down: s(1), up: s(2) },
          { on: next, down: s(2 + 4 / 60 + 0.1), up: s(3) },
        ],
      }).target
    let previous = quick(2 + 4 / 60)
    expect(previous.point[0]).toBe(0)
    for (let step = 1; step <= 6; step++) {
      const now = quick(2 + 4 / 60 + step / 60)
      expect(now.point[0]).toBeGreaterThanOrEqual(previous.point[0])
      previous = now
    }
    expect(previous).toEqual({ point: [1, 0, 0], normal: [0, 1, 0], clearance: 0.08 })
  })

  it("fits the return and crossing into a gap shorter than the release", () => {
    const quick = (age: number) =>
      Gesture.touch({
        time: at(age),
        hover: 0.1,
        clearance: 0.08,
        holds: [
          { on: key, down: s(1), up: s(2) },
          { on: next, down: s(2.03) },
        ],
      })
    const returning = quick(2.01)
    expect(returning.touching).toBe(true)
    expect(returning.pressures[0]).toBeGreaterThan(0)
    expect(returning.target.point[0]).toBe(0)
    const crossing = quick(2.0225)
    expect(crossing.touching).toBe(false)
    expect(crossing.pressures[0]).toBe(0)
    expect(crossing.target.point[0]).toBeCloseTo(0.5, 8)
    expect(crossing.target.clearance).toBeGreaterThan(0.08)
    expect(quick(2.03)).toMatchObject({ touching: true, target: { point: next.point, clearance: 0.08 } })
    expect(() => Gesture.touch({ ...sheet, time: at(2), holds: [sheet.holds[0], { on: next, down: s(2) }] })).toThrow(
      "leave time",
    )
  })

  it("moves smoothly and gives the same touch for a frame drawn alone, out of order or in between", () => {
    const ages = Array.from({ length: 900 }, (_, index) => 0.5 + index / 200)
    const inOrder = ages.map((age) => touch(age))
    const shuffled = [...ages.keys()].sort((a, b) => Math.sin(a * 12.9898) - Math.sin(b * 12.9898))
    for (const index of shuffled) expect(touch(ages[index] ?? 0)).toEqual(inOrder[index])
    for (let index = 1; index < inOrder.length; index++) {
      const [a, b] = [inOrder[index - 1], inOrder[index]]
      if (a === undefined || b === undefined) continue
      expect(Math.abs(b.target.clearance - a.target.clearance)).toBeLessThan(0.02)
      expect(Math.abs(b.target.point[0] - a.target.point[0])).toBeLessThan(0.02)
    }
    // Between two frames at 24 a second, a touch is between what the frames show.
    const [before, between, after] = [touch(1 - 2 / 60, 24), touch(1 - 1.5 / 60, 24), touch(1 - 1 / 60, 24)]
    expect(between.target.clearance).toBeLessThanOrEqual(before.target.clearance)
    expect(between.target.clearance).toBeGreaterThanOrEqual(after.target.clearance)
  })

  it("turns the clearance smoothly between opposite surfaces", () => {
    const target = (age: number) =>
      Gesture.touch({
        time: at(age),
        hover: 0.1,
        clearance: 0.08,
        holds: [
          { on: key, down: s(1), up: s(2) },
          { on: { ...next, normal: [0, -2, 0] }, down: s(3) },
        ],
      }).target
    const offset = (age: number) => {
      const { normal, clearance } = target(age)
      return normal.map((n) => (n * clearance) / Math.hypot(...normal))
    }
    const center = offset(2.545)
    expect(Math.hypot(...center)).toBeCloseTo(0.18, 10)
    expect(center[1]).toBeCloseTo(0, 8)
    for (const age of [2.54499, 2.54501]) {
      const delta = offset(age).map((n, i) => n - (center[i] ?? 0))
      expect(Math.hypot(...delta)).toBeLessThan(0.0001)
    }
  })

  it("takes the film's marks, holds that last, and refuses holds out of order", () => {
    const down = Moment.makeUnsafe("1 second")
    const up = Moment.makeUnsafe("2 seconds")
    expect(Gesture.touch({ ...sheet, time: at(1.5), holds: [{ on: key, down, up }, sheet.holds[1]] })).toEqual(
      touch(1.5),
    )
    const planted = Gesture.touch({ ...sheet, time: at(50), holds: [{ on: next, down: s(1) }] })
    expect(planted).toMatchObject({ target: { clearance: 0.08 }, pressures: [1], touching: true })
    expect(() =>
      Gesture.touch({ ...sheet, time: at(1), holds: [sheet.holds[0], { on: next, down: s(1.5), up: s(3) }] }),
    ).toThrow("Gesture.touch: hold 2 goes down 0.500 seconds before hold 1 comes up: a tip holds one surface at a time")
    expect(() => Gesture.touch({ ...sheet, time: at(1), holds: [{ on: next, down: s(1) }, sheet.holds[1]] })).toThrow(
      "hold 1 has no up, so it lasts and hold 2 can't follow it: give it an up",
    )
    expect(() => Gesture.touch({ ...sheet, time: at(1), holds: [{ on: next, down: s(2), up: s(1) }] })).toThrow(
      "Gesture.touch: hold 1 comes up 1.000 seconds before it goes down: give its down first",
    )
  })
})
