import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Option, Schema } from "effect"
import { Animation, Assets, Cut, Film, Footage, Mix, Moment, Sound, Transition, Video } from "corte-video"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { services } from "../../../tests/support.ts"

const Blank = Video.view({ name: "Blank", view: (h) => h.group() })

const timeline = Effect.gen(function* () {
  yield* Film.shot(Blank, { key: "lead", length: "50 millis" })
  yield* Film.shot(Blank, { key: "flash", length: "1 frame" })
  yield* Film.shot(Blank, { key: "tail", length: { atLeast: "3 frames" } })
})

describe("Counting picture frames", () => {
  it.effect("keeps a flash on one frame through a rate change, including frames of unequal length", () =>
    Effect.gen(function* () {
      const flash = Video.window({ length: "1 frame" })
      for (const rate of [24, 29, 30, 60, 30_000 / 1001]) {
        const fps = Moment.FrameRate.make(rate)
        const layout = yield* Film.layout(timeline, { fps: rate })
        const cut = Cut.fromLayout(layout, fps)
        expect(cut.shots.slice(1).map((shot) => shot.durationInFrames)).toEqual([1, 3])
        const shot = Option.getOrThrow(Cut.find(cut, Blank, { key: "flash" }))
        const at = (frame: number) => Moment.fromFrameUnsafe(shot.startFrame + frame, fps)
        const now = (frame: number) => Option.getOrThrow(Cut.time(cut, at(frame), { shot }))
        expect(shot.end).toEqual(at(1))
        expect(flash(now(1)).remainingFlicks).toBe(0)
        expect(Video.within(now(0), { length: "1 frame" })).toBe(true)
        expect(Video.within(now(1), { length: "1 frame" })).toBe(false)
        expect(Video.within(now(0), { last: "1 frame" })).toBe(true)
        expect(Video.within(now(1), { start: at(0), length: "1 frame" })).toBe(false)
        expect(Video.within(now(0), { end: at(1), length: "1 frame" })).toBe(true)
        expect(Animation.progress(now(1), { start: "1 frame", length: "1 frame" })).toBe(0)
        expect(
          Animation.interpolate(now(1), [
            ["0 frames", 1],
            ["1 frame", 2],
          ]),
        ).toBe(2)
        const changed = Moment.FrameRate.make(48)
        expect(() => Cut.fromTiming(layout.timing, changed)).toThrow("Film.layout")
        expect(() => Cut.fromTiming(cut, changed)).toThrow("Film.layout")
        expect(Schema.is(Cut.Shape)({ ...cut, fps: changed })).toBe(false)
      }
    }),
  )

  it("uses the local frame grid for saved windows, held poses and particle lifetimes", () => {
    const flash = Video.window({ start: "1 frame", length: "1 frame" })
    for (const fps of [11, 24, 29, 30, 60, 30_000 / 1001]) {
      const at = (frame: number) => Video.makeNow({ age: frame / fps, length: "4 frames", fps })
      expect(flash(at(1)).ageFlicks).toBe(0)
      expect(flash(at(2)).remainingFlicks).toBe(0)
      expect(Video.within(at(3), { last: "1 frame" })).toBe(true)
      expect(Video.within(Video.posterize(at(3), { frames: 2 }), { length: "2 frames" })).toBe(false)
      const burst = (frame: number) => Animation.emit(at(frame), { at: "1 frame", count: 1, lifetime: "1 frame" })
      expect(burst(1)).toHaveLength(1)
      expect(burst(2)).toHaveLength(0)
    }
    expect(() => Video.window({ length: "0.5 frames" })).toThrow("whole frame count")
  })

  it.effect("fits a two-frame transition at a cut 90 ms into a 100 ms frame and shares the rate with nests", () =>
    Effect.gen(function* () {
      const scene = Effect.gen(function* () {
        yield* Film.shot(Blank, { key: "lead", length: "190 millis" })
        yield* Film.shot(Blank, { key: "flash", length: "1 frame", transition: Transition.fade("2 frames") })
      })
      const size = { width: 32, height: 16 }
      const prepared = yield* Film.prepare(
        Film.make({
          video: { ...size, fps: 10 },
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              const clip = yield* Film.nest("flash", scene, { size })
              yield* Film.shot(
                Blank,
                Effect.gen(function* () {
                  const playing = yield* Footage.play(clip, { length: "1 frame", rate: 2 })
                  expect(playing.to).toEqual(Duration.millis(200))
                  yield* Film.until(playing.end)
                }),
              )
            }),
        }),
      )
      expect(prepared.video.durationInFrames).toBe(1)
      const outer = Cut.fromLayout(prepared.layout, prepared.video.fps)
      const clip = {
        video: "flash",
        start: Moment.zero,
        end: outer.end,
        from: Duration.zero,
        to: Duration.millis(200),
        rate: 2,
      }
      const local = { at: Moment.zero, fps: Moment.FrameRate.make(60) }
      const playback = Option.getOrThrow(Cut.nested(outer, clip, local))
      expect(playback.cut.fps).toBe(10)
      expect(playback.cut.shots[1]?.durationInFrames).toBe(1)
      const flash = yield* Film.nestOf(prepared, "flash")
      expect(flash.video.durationInFrames).toBe(2)
      expect(flash.shots[1]?.transition).toMatchObject({ startFrame: 0, durationInFrames: 2 })
      expect(Schema.is(Cut.Shape)(Cut.fromLayout(flash.layout, flash.video.fps))).toBe(true)
      const frame = yield* Film.still(flash, Blank, { key: "flash", at: "0 frames" })
      expect(frame).toEqual(yield* Film.still(flash, Blank, { key: "flash" }))
      expect(yield* Effect.flip(Film.still(flash, Blank, { key: "flash", at: "1 frame" }))).toMatchObject({
        reason: { _tag: "OutsideShotError" },
      })
      yield* flash.sceneAt(Film.FrameIndex.make(1))
    }).pipe(Effect.provide(services)),
  )

  it.effect("gives the odd frame to the incoming shot and refuses an overlap on either side", () =>
    Effect.gen(function* () {
      const fade = (before: Moment.PictureSpan, after: Moment.PictureSpan) =>
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Blank, { key: "before", length: before })
            yield* Film.shot(Blank, { key: "after", length: after, transition: Transition.fade("5 frames") })
          }),
          { fps: 29 },
        )
      const layout = yield* fade("2 frames", "3 frames")
      const cut = Cut.fromLayout(layout, Moment.FrameRate.make(29))
      expect(cut.shots[1]?.transition).toMatchObject({ startFrame: 0, durationInFrames: 5 })
      expect((yield* Effect.flip(fade("1 frame", "3 frames"))).reason._tag).toBe("TransitionTooLongError")
      expect((yield* Effect.flip(fade("2 frames", "2 frames"))).reason._tag).toBe("TransitionTooLongError")
    }),
  )

  it.effect("rejects missing units and fractional counts at the boundary", () =>
    Effect.gen(function* () {
      // @ts-expect-error use words for a transition length
      const fade = Transition.fade(2)
      const invalid = yield* Effect.flip(Film.layout(Film.shot(Blank, { length: "2 seconds", transition: fade })))
      expect(invalid.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
      const fractional = yield* Effect.flip(Film.layout(Film.shot(Blank, { length: "1.5 frames" }), { fps: 30 }))
      expect(fractional.message).toContain("whole frame count")
      const wrongRate = yield* Effect.flip(Film.layout(timeline, { fps: 29.97 }))
      expect(wrongRate.message).toContain("30000 / 1001")
      // @ts-expect-error a sound has no picture rate
      expect(() => Sound.synth("tick", { length: "1 frame", render: () => 0 })).toThrow()
      // @ts-expect-error a point has a unit
      expect(() => Assets.sound("tick", "tick.wav", { points: { hit: 42 } })).toThrow()
      // @ts-expect-error a filter delay has a unit
      const echo = Mix.echo({ delay: 5, decay: 0.2, spread: 0 })
      const effect = Sound.play(Sound.synth("tick", { length: Duration.seconds(1), render: () => 0 }), {
        filters: [echo],
      })
      const error = yield* Effect.flip(Film.layout(Film.shot(Blank, effect, { length: "1 second" })))
      expect(error.reason._tag).toBe("InvalidValueError")
    }),
  )
})

export const conflictingClocks = (h: Video.H, now: Video.Now) => {
  const mixed = { now, length: "2 frames" } satisfies { now: Video.Now; length: Moment.PictureSpan }
  // @ts-expect-error a complete clock already has its length
  return Video.at(h, mixed, () => h.group())
}
