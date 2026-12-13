import { describe, expect, it } from "@effect/vitest"
import { Duration } from "effect"
import { Moment, Video } from "corte-video"
import { Gesture } from "corte-video/kit"

const at = (age: number, fps = 60) => Video.makeNow({ age, length: "4 seconds", fps })
const s = Duration.seconds
// A key pressed at 1 second and let go at 2, with the cue sheet's lengths at 60 frames a second.
const sheet = {
  down: s(1),
  up: s(2),
  hover: 0.1,
  approach: "5 frames",
  travel: "2 frames",
  return: "4 frames",
  lift: "6 frames",
} as const
const press = (age: number, fps = 60) => Gesture.press({ time: at(age, fps), ...sheet })

describe("a press", () => {
  it("lands before the key gives, stays on it while it comes back, and lifts after", () => {
    expect(press(0.5)).toEqual({ clearance: 0.1, pressure: 0, touching: false })
    expect(press(1 - 5 / 60 + 1e-9).clearance).toBeCloseTo(0.1, 6)
    // On the key as it starts down, the key all the way down two frames later.
    expect(press(1)).toEqual({ clearance: 0, pressure: 0, touching: true })
    expect(press(1 + 2 / 60).pressure).toBe(1)
    expect(press(1.5)).toEqual({ clearance: 0, pressure: 1, touching: true })
    // The key is back four frames after it's let go, with the tip still on it: contact isn't pressure.
    expect(press(2 + 4 / 60)).toEqual({ clearance: 0, pressure: 0, touching: true })
    expect(press(2 + 7 / 60)).toMatchObject({ pressure: 0, touching: false })
    expect(press(2 + 7 / 60).clearance).toBeGreaterThan(0)
    expect(press(2 + 10 / 60)).toEqual({ clearance: 0.1, pressure: 0, touching: false })
  })

  it("moves smoothly and gives the same press for a frame drawn alone, out of order or in between", () => {
    const ages = Array.from({ length: 300 }, (_, index) => 0.8 + index / 200)
    const inOrder = ages.map((age) => press(age))
    const shuffled = [...ages.keys()].sort((a, b) => Math.sin(a * 12.9898) - Math.sin(b * 12.9898))
    for (const index of shuffled) expect(press(ages[index] ?? 0)).toEqual(inOrder[index])
    for (let index = 1; index < inOrder.length; index++) {
      expect(Math.abs((inOrder[index]?.clearance ?? 0) - (inOrder[index - 1]?.clearance ?? 0))).toBeLessThan(0.02)
      expect(Math.abs((inOrder[index]?.pressure ?? 0) - (inOrder[index - 1]?.pressure ?? 0))).toBeLessThan(0.4)
    }
    // Between two frames at 24 a second, a press is between what the frames show.
    const [before, between, after] = [press(1 - 2 / 60, 24), press(1 - 1.5 / 60, 24), press(1 - 1 / 60, 24)]
    expect(between.clearance).toBeLessThanOrEqual(before.clearance)
    expect(between.clearance).toBeGreaterThanOrEqual(after.clearance)
  })

  it("takes the film's marks and lengths in seconds or frames", () => {
    const down = Moment.makeUnsafe("1 second")
    const up = Moment.makeUnsafe("2 seconds")
    expect(Gesture.press({ time: at(1.5), down, up, hover: 0.1 })).toEqual(press(1.5))
    const sudden = Gesture.press({ time: at(1), down, up, hover: 0.1, approach: "0 seconds", travel: "0 seconds" })
    expect(sudden).toEqual({ clearance: 0, pressure: 1, touching: true })
  })
})

describe("a step", () => {
  it("leaves one foothold, arcs over and plants on the next", () => {
    const step = (age: number) => Gesture.step({ time: at(age), lift: s(1), plant: s(2), height: 0.3 })
    expect(step(0.5)).toEqual({ travel: 0, clearance: 0, planted: true })
    expect(step(1.5)).toEqual({ travel: 0.5, clearance: 0.3, planted: false })
    expect(step(1.25).travel).toBeLessThan(0.25)
    expect(step(2.5)).toEqual({ travel: 1, clearance: 0, planted: true })
  })
})
