import { describe, expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Array, pipe, Schema, Struct } from "effect"
import { Animation, Easing, Moment, Scene, Video } from "corte-video"

// The controls of a head: where its jaw is, which far eye is drawn, how far it's turned, how shut
// its lids are, the color of its cheeks, which mouth, and how many freckles it has.
const Turn = Schema.Struct({ jaw: Scene.Translation, farEye: Schema.Literals(["full", "threeQuarter", "none"]) })
const Face = Schema.Struct({
  ...Turn.fields,
  yaw: Schema.Finite,
  lid: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  cheek: Scene.Color,
  mouth: Schema.Literals(["rest", "open", "closed", "round"]),
  freckles: Schema.Int,
})
type Face = typeof Face.Type
const rest: Face = {
  jaw: { x: 0, y: 0 },
  farEye: "full",
  yaw: 0,
  lid: 0.1,
  cheek: "#E8B0A0",
  mouth: "rest",
  freckles: 0,
}
const Lids = Schema.Struct({ lid: Face.fields.lid })

// A turn keyed at the head's yaw: whole values of the turn's fields, spread over the face.
const turn = (face: Face): Face => ({
  ...face,
  ...Animation.interpolate(
    face.yaw,
    [
      [-1, { jaw: { x: -40, y: 6 }, farEye: "none" }],
      [-0.5, { jaw: { x: -22, y: 3 }, farEye: "threeQuarter" }],
      [0, { jaw: { x: 0, y: 0 }, farEye: "full" }],
    ],
    { as: Turn },
  ),
})

const fps = Moment.FrameRate.make(30)
// A view's `now` on a frame of a film four seconds long, at 30 frames a second.
const at = (frame: number) =>
  Video.makeNow({ age: frame / 30, length: "4 seconds", fps, at: Moment.fromFrameUnsafe(frame, fps) })
const mistake = <A>(run: () => A): string => {
  try {
    run()
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  }
  return "no error"
}
const half = Easing.evaluate(Easing.easeInOut, 0.5)

describe("a control that poses others", () => {
  it("eases what moves and swaps what's chosen at its keys, and holds its ends", () => {
    const pose = turn({ ...rest, yaw: -0.75 })
    expect(pose).toEqual({ ...rest, yaw: -0.75, jaw: { x: -31, y: 4.5 }, farEye: "none" })
    expectTypeOf(pose).toEqualTypeOf<Face>()
    expect(turn({ ...rest, yaw: -0.5 }).farEye).toBe("threeQuarter")
    // A choice holds from its key up: at -0.25 it's still the one keyed at -0.5.
    expect(turn({ ...rest, yaw: -0.25 })).toMatchObject({ jaw: { x: -11, y: 1.5 }, farEye: "threeQuarter" })
    // Past its keys it holds them, either way.
    expect(turn({ ...rest, yaw: -3 }).jaw).toEqual({ x: -40, y: 6 })
    expect(turn({ ...rest, yaw: 0.5 }).farEye).toBe("full")
  })
})

describe("an overlay", () => {
  const look = (t: number, options: Omit<Animation.OverlayOptions<typeof Face, number>, "as"> = {}) =>
    Animation.overlay(
      rest,
      t,
      [
        [1, { yaw: -0.4, farEye: "threeQuarter" }],
        [2, { yaw: -0.8 }],
      ],
      { as: Face, ...options },
    )

  it("is in from a field's first key to its last: the pose under it before, held after", () => {
    expect(look(0.5)).toEqual(rest)
    expect(look(1)).toEqual({ ...rest, yaw: -0.4, farEye: "threeQuarter" })
    expect(look(1.5).yaw).toBeCloseTo(-0.6, 12)
    expect(look(9)).toEqual({ ...rest, yaw: -0.8, farEye: "threeQuarter" })
  })

  it("comes in over `fadeIn` before a field's first key and gives it back over `fadeOut` after its last", () => {
    const faded = (t: number) => look(t, { fadeIn: 0.4, fadeOut: 0.2 })
    expect(faded(0.6)).toEqual(rest)
    // Halfway in, the yaw is halfway there and the eye drawing changes.
    expect(faded(0.8).yaw).toBeCloseTo(-0.4 * half, 12)
    expect(faded(0.79).farEye).toBe("full")
    expect(faded(0.81).farEye).toBe("threeQuarter")
    // Each field goes out after its own last key: the eye at 1, the yaw at 2.
    expect(faded(1.09)).toMatchObject({ farEye: "threeQuarter" })
    expect(faded(1.2).farEye).toBe("full")
    expect(faded(2.1).yaw).toBeCloseTo(-0.8 * (1 - half), 12)
    expect(faded(2.2)).toEqual(rest)
  })

  it("gives every field back at `end`, keys after it or not", () => {
    expect(look(1.5, { end: 1.5 })).toEqual(rest)
    expect(look(1.4, { end: 1.5 }).yaw).toBeCloseTo(-0.56, 12)
    // It stops where `end` cuts it, at -0.6, and goes out from there.
    expect(look(1.6, { end: 1.5, fadeOut: 0.2 }).yaw).toBeCloseTo(-0.6 * (1 - half), 12)
  })

  it("shows as much of itself as its weight: what eases part of the way, a choice from halfway", () => {
    expect(look(2, { weight: 0.5 })).toMatchObject({ yaw: -0.4, farEye: "threeQuarter" })
    expect(look(2, { weight: 0.4 })).toMatchObject({ farEye: "full" })
    expect(look(2, { weight: 0.4 }).yaw).toBeCloseTo(-0.32, 12)
    expect(look(2, { weight: 0 })).toEqual(rest)
  })

  it("stacks in `pipe` and keeps the whole pose under it, written for a few fields or all", () => {
    const blink = (t: number) => Animation.overlay(t, [[0, { lid: 1 }]], { as: Lids, fadeIn: 0.05, fadeOut: 0.1 })
    // An idle that blinks at 3.5 seconds, a glance from an alarm at 1 that blinks too, and the turn.
    const face = (age: number) =>
      pipe(
        rest,
        blink(age - 3.5),
        blink(age - 1.15),
        Animation.overlay(age - 1, [[0.9, { yaw: -0.6, cheek: "#E85050" }]], { as: Face, fadeIn: 0.6 }),
        turn,
      )
    expectTypeOf(face(0)).toEqualTypeOf<Face>()
    expect(face(0.5)).toEqual(rest)
    expect(face(1.15).lid).toBe(1)
    expect(face(1.3).lid).toBe(0.1)
    expect(face(1.6).yaw).toBeCloseTo(-0.3, 12)
    expect(face(1.61).farEye).toBe("threeQuarter")
    expect(face(3)).toMatchObject({ yaw: -0.6, cheek: "#E85050", farEye: "none" })
    // The idle's blink still closes the lids over the glance, which no longer keys them.
    expect(face(3.5).lid).toBe(1)
    // A blink over a smaller pose keeps what that pose has.
    const kept = blink(0)({ lid: 0, extra: "kept" })
    expectTypeOf(kept.extra).toEqualTypeOf<string>()
    expectTypeOf(kept.lid).toEqualTypeOf<number>()
    expect(blink(0)({ lid: 0, extra: "kept" })).toEqual({ lid: 1, extra: "kept" })
  })

  it("goes from color to color through OKLab, counts a whole number, and stops an easing at the range", () => {
    const flush = (t: number) =>
      Animation.overlay(
        rest,
        t,
        [
          [0, { cheek: "#FF0000", freckles: 0, lid: 0 }],
          [1, { cheek: "blue", freckles: 10, lid: 1 }, Easing.backOut],
        ],
        { as: Face },
      )
    expect(flush(0.5).cheek).not.toBe("#8C53A2")
    expect(flush(0.33).freckles).toBe(Math.round(10 * Easing.evaluate(Easing.backOut, 0.33)))
    expect(flush(0.7).lid).toBe(1)
    expect(flush(1)).toMatchObject({ cheek: "blue", freckles: 10, lid: 1 })
  })

  it("is read with the view's `now`, its keys at marks and its lengths in words", () => {
    const on = Moment.makeUnsafe("1 second")
    const sign = (now: Video.Now) =>
      Animation.overlay(rest, now, [[on, { cheek: "#FF0000" }]], { as: Face, fadeIn: "10 frames" })
    expect(sign(at(19)).cheek).toBe(rest.cheek)
    expect(sign(at(30)).cheek).toBe("#FF0000")
    expect(sign(at(25)).cheek).not.toBe(rest.cheek)
  })

  it("takes cues from data, decoded with the struct's fields made optional, and ends where the take is cut", () => {
    const Mouth = Schema.Struct({ mouth: Face.fields.mouth })
    const cues = Schema.decodeSync(Animation.Track(Mouth.mapFields(Struct.map(Schema.optionalKey))))([
      [0, { mouth: "open" }],
      [0.34, { mouth: "closed" }],
      [0.38, { mouth: "round" }],
      [0.6, { mouth: "open" }],
    ])
    const said = (t: number) => Animation.overlay(rest, t, cues, { as: Mouth, end: 0.5 })
    expect([0.1, 0.35, 0.45, 0.55, 0.7].map((t) => said(t).mouth)).toEqual(["open", "closed", "round", "rest", "rest"])
    // Or mapped with Effect's Array.map, typed as keys of the struct.
    const keys = Array.map(cues, ([start, pose]): Animation.Point<number, Animation.Pose<typeof Mouth.fields>> => [
      start,
      pose,
    ])
    expect(Animation.overlay(rest, 0.35, keys, { as: Mouth }).mouth).toBe("closed")
  })
})

describe("an overlay at its edges", () => {
  it("gives its fields the types its struct has, not the narrower ones of the pose under it", () => {
    const Eye = Schema.Struct({ eye: Schema.Literals(["open", "shut"]) })
    const under = { eye: "open", name: "Ana" } as const
    const shut = Animation.overlay(under, 0, [[0, { eye: "shut" }]], { as: Eye })
    expectTypeOf(shut.eye).toEqualTypeOf<"open" | "shut">()
    expectTypeOf(shut.name).toEqualTypeOf<"Ana">()
    expect(shut).toEqual({ eye: "shut", name: "Ana" })
  })

  it("stops where `end` cuts it and goes out from there: nothing keyed after the cut comes in", () => {
    const X = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
    const cut = (t: number) =>
      Animation.overlay(
        { x: 0, y: 0 },
        t,
        [
          [0, { x: 4 }],
          [2, { x: 8, y: 10 }],
        ],
        { as: X, end: 1, fadeOut: 2 },
      )
    expect(cut(1)).toEqual({ x: 6, y: 0 })
    expect(cut(2).y).toBe(0)
    expect(cut(2).x).toBeCloseTo(6 * (1 - half), 12)
  })

  it("mixes a record's names one side leaves out as it mixes a choice", () => {
    const Joints = Schema.Record(Schema.String, Schema.Finite)
    const mix = Animation.toInterpolator(Joints)
    expect(mix({ elbow: 0 }, { elbow: 10, wrist: 4 }, 0.4)).toEqual({ elbow: 4 })
    expect(mix({ elbow: 0 }, { elbow: 10, wrist: 4 }, 0.75)).toEqual({ elbow: 7.5, wrist: 4 })
    expect(mix({ elbow: 0, wrist: 4 }, { elbow: 10 }, 0.75)).toEqual({ elbow: 7.5 })
    // Along a track it's the key's until the next.
    expect(
      Animation.interpolate(
        0.75,
        [
          [0, { elbow: 0 }],
          [1, { elbow: 10, wrist: 4 }],
        ],
        { as: Joints },
      ),
    ).toEqual({ elbow: 7.5 })
  })

  it("gives a key's value as written at its key, a transparent color included", () => {
    expect(
      Animation.interpolate(
        0,
        [
          [0, "red"],
          [1, "blue"],
        ],
        { as: Scene.Color },
      ),
    ).toBe("red")
    expect(
      Animation.interpolate(
        1,
        [
          [0, "red"],
          [1, "blue"],
        ],
        { as: Scene.Color },
      ),
    ).toBe("blue")
    expect(
      Animation.interpolate(
        0,
        [
          [0, "#FF000000"],
          [1, "#0000FF"],
        ],
        { as: Scene.Color },
      ),
    ).toBe("#FF000000")
  })

  it("reads getters in the pose under it, and a last key with no fade out", () => {
    const X = Schema.Struct({ x: Schema.Finite })
    const under = {
      get x() {
        return 2
      },
    }
    expect(Animation.overlay(under, 0, [[1, { x: 10 }]], { as: X }).x).toBe(2)
    expect(Animation.overlay({ x: 0 }, 1, [[1, { x: 10 }]], { as: X, fadeOut: 0 }).x).toBe(10)
    expect(Animation.overlay({ x: 0 }, 1.01, [[1, { x: 10 }]], { as: X, fadeOut: 0 }).x).toBe(0)
  })

  it("refuses what doesn't animate, on every frame, saying where and what does", () => {
    const what = (message: string) =>
      `IllegalArgumentError: ${message} doesn't animate. What animates: a number, a whole number, a Scene.Color, a literal, a boolean, a string, and a struct, a tuple or a record by name of those. Give any other schema its own way with Animation.overrideToInterpolator`
    expect(mistake(() => Animation.interpolate(0, [[0, 1n]], { as: Schema.BigInt }))).toBe(
      what("Animation.interpolate: a bigint"),
    )
    const Maybe = Schema.Struct({ jaw: Schema.optionalKey(Schema.Finite) })
    expect(mistake(() => Animation.overlay({}, -5, [[0, { jaw: 1 }]], { as: Maybe }))).toBe(
      what('Animation.overlay: "jaw": an optional field'),
    )
    const Pair = Schema.Tuple([Schema.Finite, Schema.optionalKey(Schema.Finite)])
    expect(mistake(() => Animation.toInterpolator(Pair))).toBe(
      what("Animation.toInterpolator: element 1: an optional element"),
    )
    const lid = Symbol("lid")
    expect(mistake(() => Animation.toInterpolator(Schema.Struct({ [lid]: Schema.Finite })))).toBe(
      what("Animation.toInterpolator: a field named by a symbol"),
    )
    expect(mistake(() => Animation.toInterpolator(Schema.Record(Schema.Symbol, Schema.Finite)))).toBe(
      what("Animation.toInterpolator: a record not keyed by strings"),
    )
    const Shot = Schema.Struct({ at: Schema.Struct({ when: Schema.Date }) })
    expect(mistake(() => Animation.toInterpolator(Shot))).toBe(
      what('Animation.toInterpolator: "at": "when": a declared type, such as a Date, an Option or a Schema.Class'),
    )
    expect(mistake(() => Animation.toInterpolator(Schema.NullOr(Schema.Finite)))).toBe(
      what("Animation.toInterpolator: a union of other than literals, such as a value that may be null"),
    )
    // Given its own way, anything animates.
    const When = Schema.Date.pipe(
      Animation.overrideToInterpolator(
        () => (from: Date, to: Date, share: number) =>
          new Date(from.getTime() + (to.getTime() - from.getTime()) * share),
      ),
    )
    expect(Animation.toInterpolator(When)(new Date(0), new Date(1000), 0.5).getTime()).toBe(500)
  })

  it("says so when a weight mixes a field to a value its schema doesn't take", () => {
    const NotZero = Schema.Struct({ x: Schema.Finite.check(Schema.makeFilter((n: number) => n !== 0)) })
    expect(mistake(() => Animation.overlay({ x: -1 }, 0, [[0, { x: 1 }]], { as: NotZero, weight: 0.5 }))).toBe(
      "IllegalArgumentError: Animation.overlay: at 0, x mixed 0.5 of the way from -1 to 1 is 0, which isn't a value it takes",
    )
    // Nor can a weight hide what the keys themselves give.
    expect(
      mistake(() =>
        Animation.overlay(
          { x: 2 },
          0.5,
          [
            [0, { x: -1 }],
            [1, { x: 1 }],
          ],
          { as: NotZero, weight: 0.5 },
        ),
      ),
    ).toBe("IllegalArgumentError: Animation.overlay: at 0.5, its keys give x 0, which isn't a value it takes")
  })
})

describe("a track of one schema's values", () => {
  it("goes as the schema goes: a color through OKLab, a point and a tuple field by field, a literal held", () => {
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, "#FF0000"],
          [1, "#0000FF"],
        ],
        { as: Scene.Color },
      ),
    ).toBe("#8C53A2")
    // Alpha is premultiplied: a color fading in doesn't darken toward black on the way.
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, "#FF000000"],
          [1, "#FF0000"],
        ],
        { as: Scene.Color },
      ),
    ).toBe("#FF000080")
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, { x: 0, y: 10 }],
          [1, { x: 20, y: 0 }],
        ],
        { as: Scene.Translation },
      ),
    ).toEqual({ x: 10, y: 5 })
    const Hand = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
    expect(
      Animation.interpolate(
        1,
        [
          [0, [0, 0, 0]],
          [2, [2, 4, -2]],
        ],
        { as: Hand },
      ),
    ).toEqual([1, 2, -1])
    expect(
      Animation.interpolate(
        1,
        [
          [0, 1],
          [2, 3],
        ],
        { as: Schema.Literals([1, 2, 3]) },
      ),
    ).toBe(1)
    // A whole number counts through each value.
    expect(
      Animation.interpolate(
        0.33,
        [
          [0, 0],
          [1, 10],
        ],
        { as: Schema.Int },
      ),
    ).toBe(3)
    // A record goes name by name, as a rig's rotations by joint.
    const Rotations = Schema.Record(Schema.String, Schema.Finite)
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, { elbow: 0, wrist: 0 }],
          [1, { elbow: 90, wrist: -40 }],
        ],
        { as: Rotations },
      ),
    ).toEqual({ elbow: 45, wrist: -20 })
  })

  it("takes a schema's own way between keys, past a check added after it", () => {
    const Zoom = Schema.Finite.pipe(
      Animation.overrideToInterpolator(() => (from: number, to: number, share: number) => from * (to / from) ** share),
    ).check(Schema.isGreaterThan(0))
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, 1],
          [1, 4],
        ],
        { as: Zoom },
      ),
    ).toBeCloseTo(2, 12)
    expect(Animation.toInterpolator(Zoom)(1, 4, 0.5)).toBeCloseTo(2, 12)
  })

  it("mixes two whole values by a weight: what eases part of the way, a choice from halfway", () => {
    const mix = Animation.toInterpolator(Face)
    const sad: Face = { ...rest, lid: 0.5, cheek: "#A0B0E8", farEye: "threeQuarter" }
    expect(mix(rest, sad, 0.4)).toMatchObject({ farEye: "full" })
    expect(mix(rest, sad, 0.5)).toMatchObject({ farEye: "threeQuarter" })
    expect(mix(rest, sad, 0.5).lid).toBeCloseTo(0.3, 12)
    expect(mix(rest, sad, 1)).toEqual(sad)
  })

  it("stops at a key where an easing would take a value past what its schema takes", () => {
    const Lid = Face.fields.lid
    expect(
      Animation.interpolate(
        0.2,
        [
          [0, 0],
          [1, 1, Easing.backOut],
        ],
        { as: Lid },
      ),
    ).toBeCloseTo(Easing.evaluate(Easing.backOut, 0.2), 12)
    expect(
      Animation.interpolate(
        0.7,
        [
          [0, 0],
          [1, 1, Easing.backOut],
        ],
        { as: Lid },
      ),
    ).toBe(1)
    expect(
      Animation.interpolate(0.7, [
        [0, 0],
        [1, 1, Easing.backOut],
      ]),
    ).toBeGreaterThan(1)
  })
})

describe("an overlay it can't read", () => {
  const Lit = Schema.Struct({ glow: Schema.Finite, eye: Schema.Literals(["open", "shut"]) })
  const under: typeof Lit.Type = { glow: 0, eye: "open" }

  it("is refused by the types, and says what's wrong when it gets through", () => {
    expect(
      mistake(() =>
        // @ts-expect-error a field the struct doesn't have
        Animation.overlay(under, 0, [[0, { glow: 0, glw: 1 }]], { as: Lit }),
      ),
    ).toBe("IllegalArgumentError: Animation.overlay: \"glw\" isn't one of the struct's fields, which are glow, eye")
    expect(
      mistake(() =>
        // @ts-expect-error a choice is one of its values
        Animation.overlay(under, 0, [[0, { eye: "opn" }]], { as: Lit }),
      ),
    ).toBe('IllegalArgumentError: Animation.overlay: the key at 0 sets eye to "opn", which isn\'t a value it takes')
    expect(
      mistake(() =>
        // @ts-expect-error a track has a key
        Animation.overlay(under, 0, [], { as: Lit }),
      ),
    ).toMatch(/takes a track with a point/)
    expect(
      mistake(() =>
        // @ts-expect-error the first key takes no easing
        Animation.overlay(under, 0, [[0, { glow: 1 }, Easing.easeIn]], { as: Lit }),
      ),
    ).toMatch(/first point takes no easing/)
    expect(mistake(() => Animation.overlay(under, 0, [[0, { glow: 1 }]], { as: Lit, weight: 2 }))).toBe(
      "IllegalArgumentError: Animation.overlay's weight is from 0 to 1, not 2",
    )
    expect(mistake(() => Animation.overlay(under, 0, [[0, { glow: 1 }]], { as: Lit, fadeIn: -1 }))).toBe(
      "IllegalArgumentError: Animation.overlay's fadeIn is at least 0, not -1",
    )
    expect(
      mistake(() =>
        // @ts-expect-error over the view's `now`, a fade is a span in words
        Animation.overlay(under, at(10), [["0 seconds", { glow: 1 }]], { as: Lit, fadeIn: 0.2 }),
      ),
    ).toMatch(/is a span in words/)
    expect(
      mistake(() =>
        Animation.interpolate(
          0.5,
          [
            [0, "red"],
            // @ts-expect-error a value of the schema
            [1, 2],
          ],
          { as: Scene.Color },
        ),
      ),
    ).toBe(
      "IllegalArgumentError: Animation.interpolate: the key at 1 sets its value to 2, which isn't a value it takes",
    )
  })
})
