import { describe, expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Array, Duration, Schema } from "effect"
import { Animation, Easing, Moment, Video } from "corte-video"

// A shot four seconds long that starts a second into a film at 30 frames a second, at a frame of
// the film: what a view's `now` is there.
const fps = Moment.FrameRate.make(30)
const shot = (frame: number, rate: Moment.FrameRate = fps) =>
  Video.makeNow({ age: (frame - rate) / rate, length: "4 seconds", fps: rate, at: Moment.fromFrameUnsafe(frame, rate) })
// A hit two seconds into the film, on frame 60.
const hit = Moment.makeUnsafe("2 seconds")
const over = <A>(frames: ReadonlyArray<number>, read: (now: Video.Now) => A): Array<A> =>
  frames.map((frame) => read(shot(frame)))
const mistake = <A>(run: () => A): string => {
  try {
    run()
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  }
  return "no error"
}

describe("a view's clock", () => {
  it("counts a stretch in seconds, and a frame only when asked", () => {
    const now = shot(45)
    expect([now.age, now.remaining, Video.frame(now)]).toEqual([0.5, 3.5, 15])
    // On the last frame what remains is that frame: the stretch ends where the next would start.
    expect(shot(149).remaining).toBeCloseTo(1 / 30, 12)
    // A frame number is whole on every frame, where `age * fps` is a hair off on some.
    expect(Array.range(30, 149).every((frame) => Number.isInteger(Video.frame(shot(frame))))).toBe(true)
  })

  it("makes a clock whose instant is on the frame its age is, at rates whose frames aren't whole flicks too", () => {
    for (const fps of [11, 23, 24, 29, 30, 30_000 / 1001, 60]) {
      const rate = Moment.FrameRate.make(fps)
      for (let frame = 0; frame < 300; frame++) {
        const now = Video.makeNow({ age: frame / fps, length: "20 seconds", fps })
        const start = Moment.fromFrameUnsafe(frame, rate)
        const where = `${fps} fps, frame ${frame}`
        expect([Video.frame(now), Moment.toFrame(now.at, rate)], where).toEqual([frame, frame])
        // So a window from that frame's mark is open on it, as it is when the film draws the frame.
        expect([Video.since(now, start), Video.within(now, { start })], where).toEqual([0, true])
      }
      // Between two frames, as slow motion draws: in the frame it's in.
      const between = Video.makeNow({ age: 7.5 / fps, length: "20 seconds", fps })
      expect(Moment.toFrame(between.at, rate), `${fps} fps`).toBe(7)
    }
  })

  it("counts seconds since a mark from the frame the mark falls in, at any rate", () => {
    expect(over([57, 60, 63], (now) => Video.since(now, hit))).toEqual([-0.1, 0, 0.1])
    // A mark between two frames is read as the frame it falls in.
    const between = Moment.makeUnsafe("2.01 seconds")
    expect(over([60, 63], (now) => Video.since(now, between))).toEqual([0, 0.1])
    // 30000 / 1001 frames a second: frame 60 starts 2.002 s in, so the mark falls in frame 59.
    const ntsc = Moment.FrameRate.make(30_000 / 1001)
    expect(Video.since(shot(59, ntsc), hit)).toBe(0)
    expect(Video.since(shot(89, ntsc), hit)).toBeCloseTo(1.001, 9)
  })

  it("opens a window on its start's frame and closes it before its end, exactly", () => {
    const open = (frames: ReadonlyArray<number>, window: Video.Window) =>
      over(frames, (now) => Video.within(now, window))
    // A tenth of a second from the hit is three frames at 30 a second.
    expect(open([59, 60, 62, 63], { start: hit, length: "0.1 seconds" })).toEqual([false, true, true, false])
    // The stretch's first second, and what follows it, never share a frame.
    expect(open([30, 59, 60], { length: "1 second" })).toEqual([true, true, false])
    expect(open([59, 60, 149], { start: "1 second" })).toEqual([false, true, true])
    // Nor do two windows that meet at a mark.
    expect(open([59, 60], { end: hit })).toEqual([true, false])
    expect(open([59, 60], { start: hit })).toEqual([false, true])
    // The lead-in to a mark, and the last while of the stretch.
    expect(open([50, 51, 59, 60], { end: hit, length: "0.3 seconds" })).toEqual([false, true, true, false])
    expect(open([119, 120, 149], { last: "1 second" })).toEqual([false, true, true])
    // All of it.
    expect(open([30, 149], {})).toEqual([true, true])
    // A length isn't rounded to frames: 0.05 s is a frame and a half, open on the two that start in it.
    expect(open([60, 61, 62], { start: hit, length: "0.05 seconds" })).toEqual([true, true, false])
    // A window whose end comes before its start, or whose length is below zero, is never open.
    const before = Moment.makeUnsafe("1.5 seconds")
    expect(open([45, 59, 60, 61], { start: hit, end: before })).toEqual([false, false, false, false])
    expect(open([59, 60, 61], { start: hit, length: "-1 seconds" })).toEqual([false, false, false])
    // A range passes whole, with what else it carries.
    const line = { start: hit, end: Moment.makeUnsafe("3 seconds"), text: "a line" }
    expect(over([59, 60, 89, 90], (now) => Video.within(now, line))).toEqual([false, true, true, false])
  })

  it("keeps a window open past an end it leaves to its stretch, as a shot drawn through a fade is", () => {
    const open = (frames: ReadonlyArray<number>, window: Video.Window) =>
      over(frames, (now) => Video.within(now, window))
    // The shot ends on frame 150: a transition that fades it out draws it past there, and one that
    // fades it in, before frame 30.
    expect([shot(155).remaining, shot(25).age].map((seconds) => Math.round(seconds * 30))).toEqual([-5, -5])
    // What was on at the shot's last frame stays on through the fade.
    expect(open([59, 60, 149, 150, 155], { start: hit })).toEqual([false, true, true, true, true])
    expect(open([119, 120, 149, 155], { last: "1 second" })).toEqual([false, true, true, true])
    expect(open([25, 30, 149, 155], {})).toEqual([true, true, true, true])
    // And what is on at its first frame is on as it fades in.
    expect(open([25, 30, 59, 60], { end: hit })).toEqual([true, true, true, false])
    expect(open([25, 30, 59, 60], { length: "1 second" })).toEqual([true, true, true, false])
    // An end of its own still closes it, wherever the shot ends.
    expect(open([149, 150, 155], { start: hit, end: Moment.makeUnsafe("5.1 seconds") })).toEqual([true, true, false])
    expect(open([25, 30], { start: "0 seconds" })).toEqual([false, true])
    // Progress holds at its ends there.
    expect(over([25, 155], (now) => Animation.progress(now))).toEqual([0, 1])
    expect(over([150, 155], (now) => Animation.progress(now, { last: "1 second" }))).toEqual([1, 1])
  })

  it("never opens a window with no length, in the shot or in the fades that draw it before and after", () => {
    const open = (window: Video.Window) =>
      over([20, 25, 29, 30, 31, 59, 60, 61, 149, 150, 155, 160], (now) => Video.within(now, window))
    const never = Array.makeBy(12, () => false)
    // A length of nothing, or of less: from the shot's start, from a mark, up to a mark, at its end.
    for (const length of ["0 seconds", "-1 seconds"] as const) {
      expect(open({ length })).toEqual(never)
      expect(open({ last: length })).toEqual(never)
      expect(open({ start: hit, length })).toEqual(never)
      expect(open({ end: hit, length })).toEqual(never)
      expect(open({ start: "1 second", length })).toEqual(never)
    }
    // An end at its start, or before it.
    expect(open({ start: hit, end: hit })).toEqual(never)
    expect(open({ start: hit, end: Moment.makeUnsafe("1.5 seconds") })).toEqual(never)
    expect(open({ start: "2 seconds", end: "1 second" })).toEqual(never)
    // Progress through one jumps where it would have opened, as it does in the shot.
    expect(over([25, 29, 30, 155], (now) => Animation.progress(now, { length: "0 seconds" }))).toEqual([0, 0, 1, 1])
    expect(over([25, 149, 150, 155], (now) => Animation.progress(now, { last: "0 seconds" }))).toEqual([0, 0, 1, 1])
    // What makes a window empty is what it says, not where its shot ends. One that only says where
    // it opens is open from there on, when that's the shot's own end too: only the fade out draws it.
    const cut = Moment.makeUnsafe("5 seconds")
    expect(over([149, 150, 155], (now) => Video.within(now, { start: cut }))).toEqual([false, true, true])
    // And one that only says where it closes is open until then: here, only as the shot fades in.
    expect(over([25, 29, 30], (now) => Video.within(now, { end: "0 seconds" }))).toEqual([true, true, false])
  })

  it("holds a pose for so many frames, or shows so many a second", () => {
    const twos = Video.posterize(shot(37), { frames: 2 })
    expect([Video.frame(twos), Moment.toFrame(twos.at, fps), twos.fps]).toEqual([6, 36, 30])
    expect(twos.age + twos.remaining).toBeCloseTo(4, 12)
    // Which pose: a whole number.
    expect(over([36, 37, 38, 39], (now) => Video.frame(Video.posterize(now, { frames: 2 })) / 2)).toEqual([3, 3, 4, 4])
    // Twelve a second at 30: a pose every two and a half frames.
    expect(over([30, 32, 33, 35], (now) => Video.posterize(now, { rate: 12 }).age)).toEqual([0, 0, 1 / 12, 2 / 12])
    expect(mistake(() => Video.posterize(shot(37), { frames: 0 }))).toContain("above 0")
  })

  it("makes a moment of a reel with a clock of its own", () => {
    const reel = Video.makeNow({ age: 1.5, length: "10 seconds", fps: 24 })
    expect([reel.age, reel.remaining, reel.fps, Moment.toSeconds(reel.at), Video.frame(reel)]).toEqual([
      1.5, 8.5, 24, 1.5, 36,
    ])
    expect(mistake(() => Video.makeNow({ age: 0, length: "1 second", fps: 29.97 }))).toContain("30000 / 1001")
    expect(mistake(() => Video.makeNow({ age: Number.NaN, length: "1 second", fps: 30 }))).toContain("age in seconds")
    expect(mistake(() => Video.makeNow({ age: 0, length: "-1 seconds", fps: 30 }))).toContain("from zero up")
  })
})

describe("Animation over the view's clock", () => {
  it("says how far through a window the film is, from 0 where it opens to 1 where it closes", () => {
    const through = (frames: ReadonlyArray<number>, window: Video.Window) =>
      over(frames, (now) => Animation.progress(now, window))
    expect(through([59, 60, 66, 72, 80], { start: hit, length: "0.4 seconds" })).toEqual([0, 0, 0.5, 1, 1])
    expect(through([51, 57, 60], { end: hit, length: "0.3 seconds" })[1]).toBeCloseTo(2 / 3, 12)
    expect(through([30, 60], { end: hit })).toEqual([0, 1])
    expect(through([119, 120, 135, 149], { last: "1 second" })).toEqual([0, 0, 0.5, 29 / 30])
    // Through the stretch it's in, with no window.
    expect(over([30, 90], (now) => Animation.progress(now))).toEqual([0, 0.5])
    // A window with no length jumps at its start's frame.
    expect(through([59, 60], { start: hit, end: Moment.makeUnsafe("1 second") })).toEqual([0, 1])
    expect(through([59, 60], { start: hit, length: "0 seconds" })).toEqual([0, 1])
  })

  it("eases through its option, and runs past its end with a curve that does", () => {
    const eased = Animation.progress(shot(66), { start: hit, length: "0.4 seconds" }, { easing: Easing.easeOut })
    expect(eased).toBeCloseTo(0.875, 12)
    const back = over([60, 64, 68, 72], (now) =>
      Animation.progress(now, { start: hit, length: "0.4 seconds" }, { easing: Easing.backOut }),
    )
    expect(back[0]).toBe(0)
    expect(Math.max(...back)).toBeGreaterThan(1)
    expect(back[3]).toBe(1)
    expect(Animation.progress(shot(90), {}, { easing: Easing.easeIn })).toBeCloseTo(0.125, 12)
  })

  it("says how far a number is between two, apart from the film's time", () => {
    expect(Animation.progress(-30, { from: -60, to: 0 })).toBe(0.5)
    expect(Animation.progress(-30, { from: -60, to: 0 }, { easing: Easing.easeOut })).toBe(0.875)
    expect([-1, 3, 9].map((value) => Animation.progress(value, { from: 0, to: 6 }))).toEqual([0, 0.5, 1])
    // Where `to` isn't past `from`, it jumps at `to`.
    expect([1, 2].map((value) => Animation.progress(value, { from: 5, to: 2 }))).toEqual([0, 1])
  })

  it("reads a track at the film's marks and at spans into the stretch", () => {
    const zoom = (now: Video.Now) =>
      Animation.interpolate(now, [
        ["0 seconds", 1],
        [hit, 2],
        ["2 seconds", 4],
      ])
    // The hit is a second into the shot: held before the first point and after the last.
    expect(over([30, 45, 60, 75, 90, 120], zoom)).toEqual([1, 1.5, 2, 3, 4, 4])
    // Its own easing eases the way to a point; the option eases the rest.
    const eased = Animation.interpolate(
      shot(45),
      [
        ["0 seconds", 0],
        [hit, 1, Easing.easeOut],
        ["2 seconds", 2],
      ],
      { easing: Easing.easeIn },
    )
    expect(eased).toBeCloseTo(0.875, 12)
    // A track kept apart, and one made from data with Effect's Array.map.
    const kept: Animation.Track<Video.Edge> = [
      ["0 seconds", 0],
      ["1 second", 10, Easing.linear],
    ]
    expect(Animation.interpolate(shot(45), kept)).toBe(5)
    const words = Array.make({ start: hit, x: 100 }, { start: Moment.makeUnsafe("3 seconds"), x: 300 })
    const ball = Animation.interpolate(
      shot(75),
      Array.map(words, (word): Animation.Point<Video.Edge> => [word.start, word.x]),
    )
    expect(ball).toBe(200)
  })

  it("runs the tracks the reference shows, as it writes them", () => {
    // Animation.interpolate's examples, word for word: the type checker passes a first point with
    // an easing when the points come from a map, so only running them shows they don't throw.
    interface Word extends Moment.Range {
      readonly x: number
    }
    const ball = (now: Video.Now, words: Array.NonEmptyReadonlyArray<Word>) =>
      Animation.interpolate(
        now,
        Array.map(words, (word): Animation.Point<Video.Edge> => [word.start, word.x]),
        { easing: Easing.easeInOut },
      )
    const zoom = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment) =>
      Animation.interpolate(now, [
        ["0 seconds", 1],
        [drop, 1.2, Easing.easeIn],
        [land, 1],
      ])
    const lift = (now: Video.Now, mark: Moment.Moment) =>
      Animation.interpolate(Video.since(now, mark), [
        [0, 0],
        [0.1, -0.08, Easing.easeOut],
        [0.5, 1, Easing.backOut],
      ])
    const needle = (db: number) =>
      Animation.interpolate(db, [
        [-60, 8],
        [-6, 540],
      ])
    const land = Moment.makeUnsafe("3 seconds")
    const sung = Array.make(
      { start: hit, end: land, x: 100 },
      { start: land, end: Moment.makeUnsafe("4 seconds"), x: 300 },
    )
    // Over the first word until it's sung, halfway to the second halfway there, then over it.
    expect(over([45, 60, 75, 90, 120], (now) => ball(now, sung))).toEqual([100, 100, 200, 300, 300])
    expect(ball(shot(66), sung)).toBeCloseTo(100 + 200 * Easing.evaluate(Easing.easeInOut, 0.2), 9)
    expect(over([30, 60, 90], (now) => zoom(now, hit, land))).toEqual([1, 1.2, 1])
    expect(over([60, 63, 75, 90], (now) => lift(now, hit))).toEqual([0, -0.08, 1, 1])
    expect([-90, -60, -33, -6, 0].map(needle)).toEqual([8, 8, 274, 540, 540])
    // What the example used to write, an easing on every point of a map, is the mistake it is.
    expect(
      mistake(() =>
        Animation.interpolate(
          shot(75),
          Array.map(sung, (word): Animation.Point<Video.Edge> => [word.start, word.x, Easing.easeInOut]),
        ),
      ),
    ).toContain("first point takes no easing")
  })

  it("reads every point after the first, one that is the first point's own tuple again too", () => {
    // A track that ends on the tuple it began with. In the film's time, its last point is before
    // the one ahead of it: a step back to 0 where that one is, half a second in.
    const start = ["0 seconds", 0] as const
    const back = (now: Video.Now) => Animation.interpolate(now, [start, ["0.5 seconds", 10], start])
    expect(over([30, 36, 45, 60], back)).toEqual([0, 4, 0, 0])
    // Along a number, a point before the one ahead of it is the mistake it always is.
    const rest = [0, 0] as const
    expect(mistake(() => Animation.interpolate(1, [rest, [1, 10], rest]))).toContain("IllegalArgumentError")
  })

  it("never throws on the order the film reaches its points in", () => {
    // A revision moved the third point before the second: a step where the second is.
    const track = (now: Video.Now) =>
      Animation.interpolate(now, [
        ["0 seconds", 0],
        ["1.5 seconds", 3],
        [hit, 9],
        ["3 seconds", 12],
      ])
    expect(over([30, 60, 74, 75, 120], track)).toEqual([0, 2, 44 / 15, 9, 12])
    // Two points in one frame are a step.
    const step = (now: Video.Now) =>
      Animation.interpolate(now, [
        ["0 seconds", 0],
        [hit, 1],
        [Moment.makeUnsafe("2.01 seconds"), 5],
      ])
    expect(over([59, 60], step)).toEqual([29 / 30, 5])
  })

  it("reads a track of numbers, as before, with its easing in an option", () => {
    expect(
      Animation.interpolate(0.25, [
        [0, 0],
        [0.5, 10],
        [0.5, 20],
        [1, 30],
      ]),
    ).toBe(5)
    expect(
      Animation.interpolate(0.5, [
        [0, 0],
        [0.5, 10],
        [0.5, 20],
        [1, 30],
      ]),
    ).toBe(20)
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, 0],
          [1, 1],
        ],
        { easing: Easing.easeOut },
      ),
    ).toBe(0.875)
    // Seconds since a mark are a number: a move from a mark, its points in seconds.
    const lift = (now: Video.Now) =>
      Animation.interpolate(Video.since(now, hit), [
        [0, 0],
        [0.5, 1],
      ])
    expect(over([59, 60, 66, 90], lift)).toEqual([0, 0, 0.4, 1])
    const decoded = Schema.decodeSync(Animation.Track(Schema.Finite))([
      [0, 1],
      [2, 3, Easing.easeInOut],
    ])
    expect(Animation.interpolate(1, decoded)).toBe(2)
    expect(
      mistake(() =>
        Schema.decodeSync(Animation.Track(Schema.Finite))([
          [2, 1],
          [1, 3],
        ]),
      ),
    ).toContain("can't come after")
  })
})

describe("what the types refuse and plain JavaScript lets through", () => {
  const now = shot(60)
  const maybe: Moment.Moment | undefined = [hit].find((mark) => mark.flicks < 0)

  it("says what to write", () => {
    const refused: ReadonlyArray<readonly [message: string, run: () => number | boolean | Moment.Moment | undefined]> =
      [
        [
          "Moment.add takes a length of time in words, such as \"0.4 seconds\", or a Duration: the bare number 0.3 doesn't say whether it's seconds, frames or milliseconds",
          // @ts-expect-error a moment moves by a span in words, not by a bare number
          () => Moment.add(hit, 0.3),
        ],
        [
          "A window's `length` takes a length of time in words",
          // @ts-expect-error a window's length is a span in words, not a number
          () => Video.within(now, { length: 30 }),
        ],
        [
          "A window's `start`, when it isn't a moment of the film, takes a length of time in words",
          // @ts-expect-error a window opens at a moment or after a span in words, not at a bare number
          () => Video.within(now, { start: 60 }),
        ],
        [
          "A window's `length` goes with one end: drop `start`, `end` or `length`",
          // @ts-expect-error a window is said one way: a length goes with one end, not both
          () => Video.within(now, { start: hit, end: hit, length: "1 second" }),
        ],
        [
          "A window's `last` is the last while of the stretch: it takes no `start`, `end` or `length`",
          // @ts-expect-error the last while of the stretch has no other end
          () => Video.within(now, { start: hit, last: "1 second" }),
        ],
        [
          "A window's `start` may be missing: a window's field that's there has a value, so tell the mark apart first",
          // @ts-expect-error a mark that may be missing isn't a window's start: tell it apart first
          () => Video.within(now, { start: maybe, length: "0.1 seconds" }),
        ],
        [
          "Video.since counts from a moment of the film, such as a mark the timeline returned, not from 1.5: seconds into the stretch are now.age",
          // @ts-expect-error a mark is a moment, not a number of seconds
          () => Video.since(now, 1.5),
        ],
        [
          "Animation.progress takes its easing after the span: Animation.progress(t, { from, to }, { easing })",
          // @ts-expect-error easing comes after the span
          () => Animation.progress(0.2, { from: 0, to: 1, easing: Easing.easeOut }),
        ],
        [
          "`from` and `to` are for a number",
          // @ts-expect-error the film's time takes a window, not a span of numbers
          () => Animation.progress(now, { from: 0, to: 0.4 }),
        ],
        [
          "Animation.progress over a number takes { from, to } as numbers",
          // @ts-expect-error and a number takes numbers, not a window
          () => Animation.progress(0.2, { start: hit, length: "1 second" }),
        ],
        [
          "Animation.progress takes the view's `now`, not its moment `now.at`",
          // @ts-expect-error a moment isn't the view's clock
          () => Animation.progress(now.at, { start: hit, length: "1 second" }),
        ],
        [
          "Animation.interpolate takes the view's `now`, not its moment `now.at`",
          () =>
            // @ts-expect-error nor for a track
            Animation.interpolate(now.at, [
              [hit, 0],
              ["1 second", 1],
            ]),
        ],
        [
          "Animation.interpolate takes its easing in an option: { easing }",
          () =>
            void Animation.interpolate(
              0.2,
              [
                [0, 0],
                [1, 1],
              ],
              // @ts-expect-error and after a track, in an option
              Easing.easeOut,
            ),
        ],
        [
          "for points at the film's marks or spans in words, pass the view's `now`",
          () =>
            void Animation.interpolate(0.2, [
              // @ts-expect-error a number's points are at numbers
              ["0 seconds", 0],
              // @ts-expect-error a number's points are at numbers
              ["1 second", 1],
            ]),
        ],
        [
          "not at the bare number 0: for points in seconds, pass now.age",
          () =>
            void Animation.interpolate(now, [
              // @ts-expect-error points of the film's time are at marks or spans in words, not at bare numbers
              [0, 0],
              // @ts-expect-error points of the film's time are at marks or spans in words, not at bare numbers
              [0.5, 1],
            ]),
        ],
        [
          "Animation.interpolate takes a track with a point",
          // @ts-expect-error a track has a point
          () => Animation.interpolate(0.2, []),
        ],
        [
          "Animation.interpolate's first point takes no easing",
          () =>
            // @ts-expect-error an easing eases the way to its point: the first point takes none
            Animation.interpolate(0.2, [
              [0, 0, Easing.easeOut],
              [0.5, 1],
            ]),
        ],
        [
          "Animation.interpolate's first point takes no easing",
          () =>
            // @ts-expect-error nor does the first of a track of the film's marks
            Animation.interpolate(now, [
              [hit, 0, Easing.easeOut],
              ["1 second", 1],
            ]),
        ],
        [
          "Video.posterize holds a pose for a number of `frames`, or shows a `rate` of them a second, not both",
          // @ts-expect-error a pose is held for frames or shown at a rate, not both
          () => Video.posterize(now, { frames: 2, rate: 12 }).age,
        ],
        [
          "Video.makeNow's `length` takes a length of time in words",
          // @ts-expect-error a reel's length is a span in words
          () => Video.makeNow({ age: 0, length: 240, fps: 24 }).age,
        ],
        [
          "Moment.makeUnsafe takes a length of time in words",
          // @ts-expect-error nor is a moment made from a bare number
          () => Moment.makeUnsafe(1600),
        ],
      ]
    for (const [message, run] of refused) {
      const thrown = mistake(run)
      expect(thrown).toMatch(/^IllegalArgumentError/)
      expect(thrown).toContain(message)
    }
  })

  it("doesn't compile, where it would run and mean something else", () => {
    const words: ReadonlyArray<{ readonly start: Moment.Moment; readonly x: number }> = [{ start: hit, x: 1 }]
    // A field the window doesn't have is ignored when it runs, so a range passes with what else it
    // carries: only the compiler catches one written out.
    const ignored = [
      // @ts-expect-error a count of frames isn't a window's field
      Video.within(now, { start: hit, durationInFrames: 3 }),
      // @ts-expect-error nor is a misspelt one
      Animation.progress(now, { start: hit, lenght: "1 second" }),
      // @ts-expect-error nor beside both ends
      Animation.progress(now, { start: hit, end: hit, lenght: "1 second" }),
      // @ts-expect-error easing is an option after the window, not a field of it
      Animation.progress(now, { start: hit, end: hit, easing: Easing.easeIn }),
      Animation.interpolate(
        now,
        // @ts-expect-error a track from the array's own map may be empty: Effect's Array.map, or check first
        words.map((word): Animation.Point<Video.Edge> => [word.start, word.x]),
      ),
    ]
    expect(ignored).toHaveLength(5)
    // A moment has no frame number, nor a length in frames; there's no spring, nor progress
    // between two moments apart from the view's clock.
    expectTypeOf<Video.Now>().not.toHaveProperty("frame")
    expectTypeOf<Video.Now>().not.toHaveProperty("durationInFrames")
    expectTypeOf(Animation).not.toHaveProperty("spring")
    expectTypeOf(Moment).not.toHaveProperty("progress")
    // What does compile: a Duration where a span goes, and a window a helper takes and passes on.
    const passed = (window: Video.Window, edge: Video.Edge) => [
      Animation.progress(now, window, { easing: Easing.easeInOut }),
      Animation.progress(now, { start: edge, length: Duration.millis(300) }),
      Video.since(now, Moment.add(hit, Duration.seconds(0.1))),
    ]
    expect(passed({ start: hit }, "1 second")).toEqual([0, 0, -0.1])
  })
})

it("reads signed distances and progress on the same clock as animation", () => {
  const now = (age: number) => Video.makeNow({ age, fps: 30, length: "4 seconds" })
  const finish = Video.window({ last: "1 second" })
  expect(Schema.is(Video.WindowSample)(finish(now(0)))).toBe(true)
  const encoded = Schema.encodeSync(Video.WindowSample)(finish(now(3.25)))
  expect(Schema.decodeSync(Video.WindowSample)(encoded).progress).toBe(0.25)
  expect(finish(now(0))).toMatchObject({ age: -3, remaining: 4, progress: 0 })
  expect(finish(now(3.25))).toMatchObject({ age: 0.25, remaining: 0.75, progress: 0.25 })
  expect(finish(now(5))).toMatchObject({ age: 2, remaining: -1, progress: 1 })
  const move = { end: Moment.makeUnsafe("2.01 seconds"), length: "1 second" } as const
  const sample = Video.window(move)
  for (const age of [0, 1, 1.25, 2, 2.5]) {
    expect(sample(now(age)).progress).toBe(Animation.progress(now(age), move))
  }
  const cut = Video.window({ start: "2 seconds", length: "0 seconds" })
  expect(cut(now(1)).progress).toBe(0)
  expect(cut(now(2)).progress).toBe(1)
})
