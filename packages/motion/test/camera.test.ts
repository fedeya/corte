import { expect, it } from "@effect/vitest"
import { Duration, Result } from "effect"
import { Camera, Easing, Moment, Video } from "corte-video"

const ref = Video.ref("screen")
const wide = Camera.fixed({ left: 0, top: 0, right: 200, bottom: 100 })
const detail = Camera.fit(ref.box(), { padding: 10 })
const now = (age: number) => Video.makeNow({ age, fps: 30, length: "4 seconds" })

it("uses the same time window validation as Video.window", () => {
  const target = ref.box()
  const plan = Camera.start(target)
  // @ts-expect-error A duration needs units, just as in Video.window.
  expect(() => plan.to(target, { length: 2 })).toThrow("bare number 2")
  // @ts-expect-error A length needs at most one endpoint.
  expect(() => plan.to(target, { start: "1 second", end: "3 seconds", length: "2 seconds" })).toThrow(
    "goes with one end",
  )
})

function contracts() {
  const target = ref.box()
  const plan = Camera.start(target)
  // @ts-expect-error A misspelled field must not turn a move into a full shot.
  plan.to(target, { lenght: "2 seconds" })
  // @ts-expect-error give both curves, or use one easing for both
  plan.to(target, { length: "1 second" }, { easing: { pan: Easing.linear } })
  // @ts-expect-error zoom alone leaves pan unspecified
  plan.to(target, { length: "1 second" }, { easing: { zoom: Easing.linear } })
  // @ts-expect-error the subject is an editorial choice, not inferred from scale
  plan.to(target, { length: "1 second" }, { anchor: "nearest" })
}
void contracts

it("samples a plan in either direction, keeping the outgoing subject until the cut", () => {
  const first = Camera.start(wide).to(detail, { end: "2 seconds", length: "1 second" }, { easing: Easing.linear })
  const plan = first.to(wide, { start: "2 seconds", length: "0 seconds" })
  const at = (age: number) => Result.getOrThrow(plan.sample(now(age)))
  expect(at(2)).toEqual({ _tag: "Hold", target: wide })
  expect(at(1)).toEqual({ _tag: "Hold", target: wide })
  expect(at(1.5)).toEqual({ _tag: "Move", from: wide, to: detail, panProgress: 0.5, zoomProgress: 0.5 })
  expect(at(2)).toEqual({ _tag: "Hold", target: wide })
  expect(Result.getOrThrow(first.sample(now(2)))).toEqual({ _tag: "Hold", target: detail })
})

it("checks move order on the clock that resolves the film mark", () => {
  const end = Moment.makeUnsafe("3 seconds")
  const plan = Camera.start(wide).to(detail, { end, length: "1 second" }).to(wide, { last: "2 seconds" })
  const error = Result.getFailure(plan.sample(now(0)))
  expect(error).toMatchObject({ value: { _tag: "MoveOrderError", move: 2 } })
  const later = Video.makeNow({ age: 0, at: Moment.makeUnsafe("1 second"), fps: 30, length: "4 seconds" })
  expect(Result.getOrThrow(plan.sample(later))).toEqual({ _tag: "Hold", target: wide })
})

it("detects a one-flick overlap even when both edges round to the same second", () => {
  const base = 9_000_000_000_000_000n
  const end = Duration.nanos(base + 4n)
  const earlier = Duration.nanos(base + 3n)
  const first = Camera.start(wide).to(detail, { end })
  expect(Result.isFailure(first.to(wide, { start: earlier, length: "1 second" }).sample(now(0)))).toBe(true)
  expect(Result.isSuccess(first.to(wide, { start: end, length: "1 second" }).sample(now(0)))).toBe(true)
})
