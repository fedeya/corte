import { expect, it } from "@effect/vitest"
import { Moment, Path, Video } from "corte-video"
import { Duration, Effect } from "effect"
import { TestClock } from "effect/testing"
import { Gesture } from "corte-video/kit"
import { actor, band, length, lineThrough, type Point, record, take } from "./motion.ts"

const now = (frame: number, fps = 24) => Video.makeNow({ age: frame / fps, fps, length })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const tip = (points: readonly [Point, ...Array<Point>]) => points.at(-1) ?? points[0]

for (const delay of [0, 0.25]) {
  it.effect(`holds the moving pins and all lengths through a gust delayed by ${delay} s`, () =>
    Effect.gen(function* () {
      const run = yield* record(delay)
      const settings = take(delay)
      let pinError = 0
      let stretch = 0
      let residual = 0
      let travel = 0
      let stripeError = 0
      let previous = tip(run.scarf(now(0)))
      for (let i = 0; i <= 1920; i++) {
        const time = now(i, 480)
        const parent = actor(i / 480)
        for (const key of ["scarf", "back", "tuft"] as const) {
          const points = run[key](time)
          const { size, links } = settings[key]
          const joint = key === "tuft" ? parent.crest : parent.knot
          pinError = Math.max(pinError, distance(points[0], joint.at))
          let p = points[0]
          for (const next of points.slice(1)) {
            stretch = Math.max(stretch, Math.abs(distance(p, next) - size / links))
            p = next
          }
          if (i >= 1860) residual = Math.max(residual, distance(p, tip(run[key](now(0)))))
          if (key === "scarf") {
            travel = Math.max(travel, distance(p, previous))
            previous = p
            if (i % 20 === 0) {
              const cloth = lineThrough(points)
              const stripe = band(cloth)
              for (let sample = 0; sample <= 20; sample++) {
                stripeError = Math.max(
                  stripeError,
                  distance(Path.sample(cloth, (0.9 * sample) / 20).position, Path.sample(stripe, sample / 20).position),
                )
              }
            }
          }
        }
      }
      expect(pinError).toBeLessThan(1)
      expect(stretch).toBeLessThan(1e-9)
      expect(residual).toBeLessThan(0.5)
      expect(travel).toBeLessThan(8)
      expect(stripeError).toBeLessThan(0.01)
    }),
  )
}

it.effect("reads the same points backwards, in isolation and between steps", () =>
  Effect.gen(function* () {
    const run = yield* record(0)
    const frames = Array.from({ length: 116 }, (_, i) => now(i, 29))
    const sequence = frames.map(run.scarf)
    const fresh = yield* record(0)
    expect(fresh.scarf(now(41, 29))).toEqual(sequence[41])
    expect(frames.reverse().map(run.scarf)).toEqual(sequence.reverse())
    expect(fresh.scarf(now(63))).toEqual(run.scarf(now(126, 48)))
  }),
)

it.effect("delays the tip behind the root and responds to the parent alone", () =>
  Effect.gen(function* () {
    const run = yield* record(0)
    const { scarf } = take(0)
    const turn = (points: readonly [Point, ...Array<Point>]) => {
      const [root, next] = points
      return {
        root: ((root.x - (next ?? root).x) * scarf.links) / scarf.size,
        tip: (root.x - tip(points).x) / scarf.size,
      }
    }
    const swing = turn(run.scarf(now(16)))
    expect(swing.root - swing.tip).toBeGreaterThan(0.15)
    const still = { ...scarf, angle: () => 0 }
    const carried = yield* Gesture.chain(still)
    const rigid = yield* Gesture.chain({ ...still, inertia: 0 })
    expect(tip(rigid(now(32))).x - tip(carried(now(32))).x).toBeGreaterThan(10)
    expect(distance(tip(rigid(now(95))), tip(carried(now(95))))).toBeLessThan(0.1)
  }),
)

it.effect("holds the first pose before the start and keeps the final shape pinned after a cut", () =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 second")
    const moving = yield* Gesture.chain({ ...take(0).scarf, length: "1 second", pin: (t) => ({ x: 80 * t, y: 20 }) })
    expect(moving(now(0))).toEqual(moving(now(24)))
    const last = moving(now(48))
    const later = moving(now(60))
    expect(later[0]).toEqual({ x: 120, y: 20 })
    for (const [i, p] of last.entries()) {
      expect(later[i]?.x).toBeCloseTo(p.x + 40, 9)
      expect(later[i]?.y).toBeCloseTo(p.y, 9)
    }
    expect(moving(now(48))).toEqual(last)
    const time = Video.makeNow({ age: 0, at: Moment.makeUnsafe("1.125 seconds"), fps: 24, length })
    expect(moving(time)[0].x).toEqual(10)
  }),
)

it.effect("keeps the response bounded through repeated reversals, then settles", () =>
  Effect.gen(function* () {
    const scarf = yield* Gesture.chain({
      ...take(0).scarf,
      length: "12 seconds",
      frequency: 14,
      damping: 0.5,
      pin: (t) => ({ x: t < 10 ? 40 * Math.sin(4 * Math.PI * t) : 0, y: 0 }),
      angle: (t) => (t < 10 ? 80 * Math.sin(6 * Math.PI * t) : 0),
    })
    let previous = tip(scarf(now(0)))
    let largest = 0
    for (let i = 1; i <= 12 * 240; i++) {
      const next = tip(scarf(Video.makeNow({ age: i / 240, fps: 240, length: "12 seconds" })))
      largest = Math.max(largest, distance(previous, next))
      previous = next
    }
    expect(largest).toBeLessThan(60)
    expect(distance(previous, { x: 0, y: 235 })).toBeLessThan(1e-4)
  }),
)

it.effect("rejects fractional link counts and reports a broken wind track", () =>
  Effect.gen(function* () {
    const scarf = take(0).scarf
    const bad = yield* Effect.exit(Gesture.chain({ ...scarf, links: 1.1 }))
    expect(String(bad)).toContain("whole number")
    const error = yield* Effect.flip(Gesture.chain({ ...scarf, angle: (t) => (t >= 0.5 ? Number.NaN : 0) }))
    expect(error).toMatchObject({ _tag: "SimulationError", step: 120, value: 0 })
  }),
)

it.effect("reads the pin itself during a quick turn across zero between two steps", () =>
  Effect.gen(function* () {
    const chain = yield* Gesture.chain({
      ...take(0).scarf,
      size: 100,
      links: 1,
      angle: (t) => (t === 0 ? 359 : 361),
      pin: (t) => ({ x: 10 * Math.sin(240 * Math.PI * t), y: 0 }),
      inertia: 0,
    })
    const halfway = chain(now(1, 480))
    expect(halfway).toHaveLength(2)
    expect(halfway[0].x).toBeCloseTo(10, 8)
    expect(tip(halfway).y).toBeGreaterThan(99)
    expect(tip(chain(now(0))).x).toBeGreaterThan(1)
    expect(tip(chain(now(24))).x).toBeLessThan(-1)
  }),
)

it.effect("keeps the pin and a film cue on the recording clock across a cut", () =>
  Effect.gen(function* () {
    const start = Moment.makeUnsafe("1 second")
    const gust = Moment.makeUnsafe("1.5 seconds")
    const cue = Duration.toSeconds(Moment.distance(start, gust))
    yield* TestClock.adjust("1 second")
    const neck = (t: number) => ({ x: 80 * t, y: 0 })
    const sample = yield* Gesture.chain({ ...take(0).scarf, pin: neck, angle: (t) => (t < cue ? 0 : 90), inertia: 0 })
    const cut = Video.makeNow({ age: 0, at: Moment.makeUnsafe("1.75 seconds"), fps: 24, length })
    const pose = sample(cut)
    expect(pose[0]).toEqual(neck(Video.since(cut, start)))
    expect(tip(pose).x).toBeLessThan(pose[0].x - 100)
    const early = sample(now(30))
    expect(tip(early).x).toBeCloseTo(early[0].x)
    expect(sample(now(42))).toEqual(pose)
  }),
)

it.effect("holds the interpolated angle when the recording ends between steps", () =>
  Effect.gen(function* () {
    yield* TestClock.adjust("10 millis")
    const moving = yield* Gesture.chain({
      ...take(0).scarf,
      length: "101 millis",
      angle: (t) => 900 * t,
      pin: (t) => ({ x: 0, y: 100 * t }),
    })
    const end = moving(Video.makeNow({ age: 0, at: Moment.makeUnsafe("101 millis"), fps: 24, length }))
    const later = moving(now(12))
    expect(end[0].y).toBeCloseTo(10.1, 9)
    expect(later[0].y).toBe(50)
    expect(tip(later).x).toBeCloseTo(tip(end).x, 9)
    expect(tip(later).y).toBeCloseTo(tip(end).y + 39.9, 9)
  }),
)
