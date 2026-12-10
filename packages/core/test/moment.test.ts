import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Equal, Option, Schema } from "effect"
import { Animation, Easing, Moment } from "corte-video"

const at = (seconds: number) => Moment.makeUnsafe(Duration.seconds(seconds))
const rate = Moment.FrameRate.make

describe("Moment", () => {
  it("starts each frame on a flick that reads back as that frame, at any rate", () => {
    for (const fps of [11, 13, 24, 25, 27, 29, 30, 48, 50, 60, 97, 120].map((n) => rate(n))) {
      for (let frame = -200; frame < 3000; frame++) {
        const start = Moment.fromFrameUnsafe(frame, fps)
        expect(Moment.toFrame(start, fps)).toBe(frame)
        // The flick before a frame starts is still the frame before it.
        expect(Moment.toFrame(Moment.fromFlicksUnsafe(start.flicks - 1), fps)).toBe(frame - 1)
      }
    }
  })

  it("puts a moment written as a span on the same frame and sample as the picture", () => {
    const land = at(1.6)
    expect(land.flicks).toBe(1_128_960_000)
    expect(Equal.equals(Moment.fromFrameUnsafe(48, rate(30)), land)).toBe(true)
    expect(Moment.toFrame(land, rate(30))).toBe(48)
    expect(Moment.toSample(land, 48_000)).toBe(76_800)
    expect(Moment.toSample(land, 44_100)).toBe(70_560)
    // A beat at 96 bpm, 0.625 s, isn't a whole frame at 30 fps: it falls in frame 18.
    expect(Moment.toFrame(at(0.625), rate(30))).toBe(18)
    // Data-last, as in a pipe.
    expect(land.pipe(Moment.toFrame(rate(24)))).toBe(38)
  })

  it("makes moments as DateTime makes dates: an Option, or an unsafe form that throws", () => {
    expect(Option.map(Moment.make("1.6 seconds"), (moment) => moment.flicks)).toEqual(Option.some(1_128_960_000))
    expect(Option.isNone(Moment.make(Duration.infinity))).toBe(true)
    // @ts-expect-error 0 isn't a frame rate.
    expect(Option.isNone(Moment.fromFrame(1, 0))).toBe(true)
    expect(Option.isNone(Moment.fromFrame(Number.NaN, rate(30)))).toBe(true)
    expect(() => Moment.makeUnsafe(Duration.infinity)).toThrow("isn't a moment in a film")
    // @ts-expect-error 0 isn't a frame rate.
    expect(() => Moment.toFrame(Moment.zero, 0)).toThrow("isn't a rate")
    // A frame between two, as slow motion draws, is the flick at or after it.
    expect(Moment.toFrame(Moment.fromFrameUnsafe(2.5, rate(30)), rate(30))).toBe(2)
  })

  it("adds spans as Durations, exactly when they are whole milliseconds", () => {
    expect(Moment.add(Moment.zero, "0.6 seconds").flicks).toBe(423_360_000)
    expect(Equal.equals(Moment.subtract(at(2), "500 millis"), at(1.5))).toBe(true)
    // A nanosecond is 0.7056 flicks: rounded to the nearest.
    expect(Moment.makeUnsafe(Duration.nanos(1n)).flicks).toBe(1)
    expect(Duration.toMillis(Moment.distance(at(1), at(1.6)))).toBeCloseTo(600, 9)
    expect(Duration.toMillis(Moment.distance(at(1.6), at(1)))).toBeCloseTo(-600, 9)
  })

  it("isn't a number, so it can't be taken for frames or milliseconds", () => {
    const misplaced = () =>
      // @ts-expect-error A moment isn't a span.
      Moment.add(Moment.zero, Moment.zero)
    expect(typeof misplaced).toBe("function")
    // @ts-expect-error Nor a number of frames.
    Animation.progress(Moment.zero, { from: 0, to: 30 })
    // @ts-expect-error Nor a sleep.
    const sleep = Effect.sleep(Moment.zero)
    expect(Effect.isEffect(sleep)).toBe(true)
  })

  it("measures a motion between two moments, clamped and eased", () => {
    const motion = { from: at(1), to: at(2) }
    expect(Moment.progress(at(0.5), motion)).toBe(0)
    expect(Moment.progress(at(1.5), motion)).toBe(0.5)
    expect(Moment.progress(at(3), motion)).toBe(1)
    expect(at(1.25).pipe(Moment.progress(motion))).toBe(0.25)
    expect(Moment.progress(at(1.5), { ...motion, easing: Easing.easeIn })).toBe(Easing.evaluate(Easing.easeIn, 0.5))
    // A motion with no length jumps at its moment.
    expect(Moment.progress(at(0.9), { from: at(1), to: at(1) })).toBe(0)
    expect(Moment.progress(at(1), { from: at(1), to: at(1) })).toBe(1)
  })

  it("orders, compares, prints a timecode, and goes through JSON as its flicks", () => {
    const [a, b] = [at(1), at(2)]
    expect([b, a].sort(Moment.Order).map((moment) => moment.flicks)).toEqual([a.flicks, b.flicks])
    expect(Moment.isLessThan(a, b)).toBe(true)
    expect(Moment.between(at(1.5), { minimum: a, maximum: b })).toBe(true)
    expect(Equal.equals(Moment.clamp(at(3), { minimum: a, maximum: b }), b)).toBe(true)
    expect(Moment.formatTimecode(at(1.6), rate(30))).toBe("00:00:01:18")
    expect(Moment.formatTimecode(at(3725.5), rate(24))).toBe("01:02:05:12")
    expect(Moment.formatTimecode(at(-0.5), rate(30))).toBe("-00:00:00:15")
    expect(Moment.toSeconds(at(1.6))).toBe(1.6)
    const json = Schema.toCodecJson(Moment.Moment)
    expect(Schema.encodeSync(json)(at(1.6))).toBe(1_128_960_000)
    expect(Equal.equals(Schema.decodeSync(json)(1_128_960_000), at(1.6))).toBe(true)
    expect(Moment.isMoment(at(1))).toBe(true)
    expect(Moment.isMoment(1)).toBe(false)
  })
})
