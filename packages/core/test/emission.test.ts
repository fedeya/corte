import { expect, it } from "@effect/vitest"
import { Duration } from "effect"
import { Animation, Moment, Video } from "corte-video"

const time = (age: number, fps = 30) => Video.makeNow({ age, fps, length: "10000 seconds" })
const stream = (age: number, fps = 30) =>
  Animation.emit(time(age, fps), {
    during: { start: "1 second", length: "2 seconds" },
    perSecond: 4,
    lifetime: "0.5 seconds",
  })

it("counts from the first birth, sampling the parent clock there and age on each life", () => {
  expect(stream(0.9)).toEqual([])
  expect(stream(1).map((p) => p.id)).toEqual([0])
  expect(
    stream(2.5).map(({ id, born, life }) => [
      id,
      born.age,
      Moment.toSeconds(born.at),
      life.age,
      Animation.progress(life),
    ]),
  ).toEqual([
    [5, 2.25, 2.25, 0.25, 0.5],
    [6, 2.5, 2.5, 0, 0],
  ])
  expect(stream(3).map((p) => p.id)).toEqual([7])
  expect(stream(3.25)).toEqual([])
  expect(stream(1.5, 24).map((p) => p.born)).toEqual(stream(1.5, 60).map((p) => ({ ...p.born, fps: 24 })))
})

it("emits a burst on the frame that shows its mark with independent lifetimes", () => {
  const at = Moment.makeUnsafe("1.01 seconds")
  const burst = (age: number) =>
    Animation.emit(time(age), {
      at,
      count: 3,
      lifetime: { max: "3 seconds", duration: ({ id }) => Duration.seconds(id + 1) },
    })
  expect(burst(1).map((p) => p.life.age)).toEqual([0, 0, 0])
  expect(burst(2).map((p) => p.id)).toEqual([1, 2])
  expect(burst(4)).toEqual([])
  expect(burst(1)[0]?.born.at).toEqual(time(1).at)
})

it("visits only recent births and preserves their positions under a seek", () => {
  let visited = 0
  const at = (age: number) =>
    Animation.emit(time(age), {
      during: {},
      perSecond: 2.5,
      lifetime: {
        max: "1 second",
        duration: () => {
          visited++
          return "1 second"
        },
      },
    })
  const late = at(9999)
  expect(visited).toBe(2)
  expect(late.map((p) => p.id)).toEqual([24_996, 24_997])
  at(2)
  expect(at(9999)).toEqual(late)
  expect(at(0.4).map((p) => p.life.age)).toEqual([0.4, 0])
})

it("rejects impossible emission schedules and unbounded work", () => {
  expect(() => Animation.emit(time(0), { during: {}, perSecond: 0, lifetime: "1 second" })).toThrow(/perSecond/)
  expect(() => Animation.emit(time(0), { at: "0 seconds", count: 1.5, lifetime: "1 second" })).toThrow(/count/)
  expect(() =>
    Animation.emit(time(0), { at: "0 seconds", count: 1, lifetime: { max: "1 second", duration: () => "2 seconds" } }),
  ).toThrow(/birth 0/)
  expect(() => Animation.emit(time(3), { during: {}, perSecond: 1_000_001, lifetime: "1 second" })).toThrow(/million/)
  // @ts-expect-error a burst has no rate
  expect(() => Animation.emit(time(0), { at: "0 seconds", count: 1, perSecond: 2, lifetime: "1 second" })).toThrow(
    /either/,
  )
  // @ts-expect-error a length carries its unit
  expect(() => Animation.emit(time(0), { at: "0 seconds", count: 1, lifetime: 20 })).toThrow(/bare number/)
})
