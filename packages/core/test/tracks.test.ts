import { describe, expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Array, Schema, Struct } from "effect"
import { Animation, Easing, Moment, Scene, Video } from "corte-video"

// The controls of a head: how far it's turned, where its jaw is, which far eye is drawn, whether
// its ear shows, how shut its lids are, the color of its cheeks, and how many freckles it has.
const Face = Schema.Struct({
  yaw: Schema.Finite,
  jaw: Scene.Translation,
  farEye: Schema.Literals(["full", "threeQuarter", "none"]),
  ear: Schema.Boolean,
  lid: Schema.Finite,
  cheek: Scene.Color,
  freckles: Schema.Int,
})
type Face = typeof Face.Type
const rest: Face = { yaw: 0, jaw: { x: 0, y: 0 }, farEye: "full", ear: false, lid: 0.15, cheek: "#E8B0A0", freckles: 0 }

// A turn keyed at the head's yaw, held at its ends, read over a face.
const turn = (face: Face) =>
  Animation.interpolate(
    Math.min(0, Math.max(-1, face.yaw)),
    [
      [-1, { jaw: { x: -40, y: 6 }, farEye: "none", ear: true }],
      [-0.5, { jaw: { x: -22, y: 3 }, farEye: "threeQuarter" }],
      [0, { jaw: { x: 0, y: 0 }, farEye: "full", ear: false }],
    ],
    { as: Face, under: face },
  )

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

describe("a layer of a struct", () => {
  it("eases what moves and holds what's chosen, each field along the keys that set it", () => {
    const pose = turn({ ...rest, yaw: -0.75 })
    expect(pose).toEqual({ ...rest, yaw: -0.75, jaw: { x: -31, y: 4.5 }, farEye: "none", ear: true })
    expectTypeOf(pose).toEqualTypeOf<Face>()
    // A choice changes at its key, while the jaw goes on easing to the next.
    expect(turn({ ...rest, yaw: -0.5 }).farEye).toBe("threeQuarter")
    expect(turn({ ...rest, yaw: -0.25 })).toMatchObject({ jaw: { x: -11, y: 1.5 }, farEye: "threeQuarter", ear: true })
    // Past its last key a field holds it.
    expect(turn({ ...rest, yaw: 0.5 })).toMatchObject({ jaw: { x: 0, y: 0 }, farEye: "full", ear: false })
  })

  it("changes nothing before a field's first key, eases from what's under it and gives it back", () => {
    const Brow = Face.mapFields(Struct.assign({ brow: Schema.Finite }))
    // An idle that blinks at 0.52 seconds, and a glance from an alarm at 0.6 that blinks too.
    const idle = (t: number) =>
      Animation.interpolate(
        t,
        [
          [0.5, { lid: Animation.under }],
          [0.52, { lid: 1 }],
          [0.56, { lid: Animation.under }],
        ],
        { as: Brow, under: { ...rest, brow: 0 } },
      )
    const glance = (t: number) =>
      Animation.interpolate(
        t - 0.6,
        [
          [0, { yaw: Animation.under }],
          [0.1, { lid: Animation.under }],
          [0.15, { lid: 1 }],
          [0.25, { lid: Animation.under }],
          [0.35, { brow: 1 }],
          [0.9, { yaw: -0.6 }, Easing.easeInOut],
        ],
        { as: Brow, under: idle(t) },
      )
    // Before the glance, the idle shows through it: its blink, and the brow it keys later.
    expect(glance(0.52)).toMatchObject({ lid: 1, brow: 0, yaw: 0 })
    expect(glance(0.56).lid).toBe(0.15)
    expect(glance(0.75).lid).toBeCloseTo(1, 12)
    expect(glance(0.9).lid).toBe(0.15)
    // The brow, keyed once, comes in at its key and holds: nothing raises it before.
    expect([0.9, 0.95, 1.5].map((t) => glance(t).brow)).toEqual([0, 1, 1])
    // The yaw eases from the idle's from its first key.
    expect(glance(0.6).yaw).toBe(0)
    expect(glance(0.6 + 0.45).yaw).toBeCloseTo(-0.6 * Easing.evaluate(Easing.easeInOut, 0.5), 12)
    // A field no key sets is the one underneath: a new rest pose shows through without a jump.
    expect(
      Animation.interpolate(
        0.1,
        [
          [0, { lid: Animation.under }],
          [0.2, { lid: 1 }],
        ],
        { as: Face, under: { ...rest, lid: 0.35, cheek: "#FFFFFF" } },
      ),
    ).toEqual({ ...rest, lid: 0.675, cheek: "#FFFFFF" })
  })

  it("gives back every field it keys at a whole key at `under`", () => {
    const shrug = (t: number) =>
      Animation.interpolate(
        t,
        [
          [0, Animation.under],
          [0.3, { yaw: 0.2, lid: 0.5, farEye: "threeQuarter" }],
          [0.8, Animation.under],
        ],
        { as: Face, under: rest },
      )
    expect(shrug(0.3)).toMatchObject({ yaw: 0.2, lid: 0.5, farEye: "threeQuarter" })
    expect(shrug(0.55).farEye).toBe("threeQuarter")
    expect(shrug(0.55).yaw).toBeCloseTo(0.1, 12)
    expect(shrug(0.55).lid).toBeCloseTo(0.325, 12)
    expect(shrug(0.8)).toEqual(rest)
  })

  it("lets one field drive others: the glance's yaw poses the jaw and the eye", () => {
    const acted = Animation.interpolate(
      0.6,
      [
        [0, { yaw: 0 }],
        [0.9, { yaw: -0.9 }],
      ],
      { as: Face, under: rest },
    )
    // At a yaw of -0.6 the far eye is still the one keyed at -1: a choice holds from its key up.
    expect(turn(acted)).toMatchObject({ farEye: "none", ear: true })
    expect(turn(acted).yaw).toBeCloseTo(-0.6, 12)
    expect(turn(acted).jaw.x).toBeCloseTo(-25.6, 12)
  })

  it("goes from color to color through OKLab, and counts a whole number through each value", () => {
    const flush = (t: number) =>
      Animation.interpolate(
        t,
        [
          [0, { cheek: "#FF0000", freckles: 0 }],
          [1, { cheek: "blue", freckles: 10 }],
        ],
        { as: Face, under: rest },
      )
    // OKLab's midpoint of red and blue is a violet lighter than sRGB's #800080.
    expect(flush(0.5)).toMatchObject({ cheek: "#8C53A2", freckles: 5 })
    expect(flush(0.33).freckles).toBe(3)
    // At a key, each field is as the key wrote it.
    expect(flush(1)).toMatchObject({ cheek: "blue", freckles: 10 })
  })

  it("is read the same way at the film's marks, with the view's `now`", () => {
    const on = Moment.makeUnsafe("1 second")
    const Sign = Schema.Struct({ lit: Schema.Boolean, glow: Schema.Finite })
    // The light comes on at a mark and glows up after it.
    const sign = (now: Video.Now) =>
      Animation.interpolate(
        now,
        [
          [on, { lit: true, glow: 0 }],
          ["2 seconds", { glow: 1 }],
        ],
        { as: Sign, under: { lit: false, glow: 0 } },
      )
    expect([29, 30, 45, 60].map((frame) => sign(at(frame)))).toEqual([
      { lit: false, glow: 0 },
      { lit: true, glow: 0 },
      { lit: true, glow: 0.5 },
      { lit: true, glow: 1 },
    ])
  })

  it("goes name by name through a record, as a rig's rotations by joint", () => {
    const Rig = Schema.Struct({ rotations: Schema.Record(Schema.String, Schema.Finite) })
    const wave = Animation.interpolate(
      0.5,
      [
        [0, { rotations: { elbow: 0, wrist: 0 } }],
        [1, { rotations: { elbow: 90, wrist: -40 } }],
      ],
      { as: Rig, under: { rotations: {} } },
    )
    expect(wave).toEqual({ rotations: { elbow: 45, wrist: -20 } })
  })

  it("takes keys from data, decoded with the struct's fields made optional", () => {
    const Mouth = Schema.Struct({ mouth: Schema.Literals(["rest", "open", "closed", "round"]), jaw: Schema.Finite })
    const cues = Schema.decodeSync(Animation.Track(Mouth.mapFields(Struct.map(Schema.optionalKey))))([
      [0, { mouth: "open" }],
      [0.34, { mouth: "closed" }],
      [0.38, { mouth: "round", jaw: 0.6 }],
    ])
    const said = (t: number) => Animation.interpolate(t, cues, { as: Mouth, under: { mouth: "rest", jaw: 0.2 } })
    expect([0.1, 0.35, 0.5].map(said)).toEqual([
      { mouth: "open", jaw: 0.2 },
      { mouth: "closed", jaw: 0.2 },
      { mouth: "round", jaw: 0.6 },
    ])
    expectTypeOf(said(0)).toEqualTypeOf<typeof Mouth.Type>()
    // Or mapped with Effect's Array.map, typed as keys of the struct.
    const keys = Array.map(cues, ([start, key]): Animation.Point<number, Animation.Key<typeof Mouth>> => [start, key])
    expect(Animation.interpolate(0.35, keys, { as: Mouth, under: { mouth: "rest", jaw: 0 } }).mouth).toBe("closed")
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
    // A point is a whole value: no pose under it.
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
    // In a struct too.
    const Shot = Schema.Struct({ zoom: Zoom })
    expect(
      Animation.interpolate(
        0.5,
        [
          [0, { zoom: 1 }],
          [1, { zoom: 4 }],
        ],
        { as: Shot, under: { zoom: 1 } },
      ).zoom,
    ).toBeCloseTo(2, 12)
  })

  it("mixes two whole values with the schema's own way, as a weight between two faces", () => {
    const mix = Animation.toInterpolator(Face)
    const sad: Face = { ...rest, lid: 0.55, cheek: "#A0B0E8", farEye: "threeQuarter" }
    expect(mix(rest, sad, 0.5)).toMatchObject({ farEye: "full" })
    expect(mix(rest, sad, 0.5).lid).toBeCloseTo(0.35, 12)
    expect(mix(rest, sad, 1)).toEqual(sad)
  })

  it("stops at a key where an easing would take a value past what its schema takes", () => {
    const Lid = Schema.Struct({ lid: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })) })
    const shut = (t: number) =>
      Animation.interpolate(
        t,
        [
          [0, { lid: 0 }],
          [1, { lid: 1 }, Easing.backOut],
        ],
        { as: Lid, under: { lid: 0 } },
      )
    expect(shut(0.2).lid).toBeCloseTo(Easing.evaluate(Easing.backOut, 0.2), 12)
    expect(shut(0.7).lid).toBe(1)
    // Where the schema takes the overshoot, the easing keeps it.
    expect(
      Animation.interpolate(
        0.7,
        [
          [0, 0],
          [1, 1, Easing.backOut],
        ],
        { as: Schema.Finite },
      ),
    ).toBeGreaterThan(1)
  })
})

describe("a track it can't read", () => {
  const Lit = Schema.Struct({ glow: Schema.Finite, eye: Schema.Literals(["open", "shut"]) })
  const under: typeof Lit.Type = { glow: 0, eye: "open" }

  it("is refused by the types, and says what's wrong when it gets through", () => {
    expect(
      mistake(() =>
        // @ts-expect-error a field the struct doesn't have
        Animation.interpolate(0, [[0, { glow: 0, glw: 1 }]], { as: Lit, under }),
      ),
    ).toBe("IllegalArgumentError: Animation.interpolate: \"glw\" isn't one of the struct's fields, which are glow, eye")
    expect(
      mistake(() =>
        // @ts-expect-error a choice is one of its values
        Animation.interpolate(0, [[0, { eye: "opn" }]], { as: Lit, under }),
      ),
    ).toBe('IllegalArgumentError: Animation.interpolate: the key at 0 sets eye to "opn", which isn\'t a value it takes')
    expect(
      mistake(() =>
        // @ts-expect-error a key that sets some fields is read under a pose
        Animation.interpolate(0, [[0, { glow: 1 }]], { as: Lit }),
      ),
    ).toBe(
      'IllegalArgumentError: Animation.interpolate: the key at 0 sets its value to {"glow":1}, which isn\'t a value it takes',
    )
    expect(
      mistake(() =>
        // @ts-expect-error the first key takes no easing
        Animation.interpolate(0, [[0, { glow: 1 }, Easing.easeIn]], { as: Lit, under }),
      ),
    ).toBe(
      "IllegalArgumentError: Animation.interpolate's first point takes no easing: an easing eases the way to its point, so put it on the next",
    )
    expect(
      mistake(() =>
        // @ts-expect-error a track read with `now` is keyed at marks or spans in words
        Animation.interpolate(
          at(10),
          [
            [0, { glow: 0 }],
            [1, { glow: 1 }],
          ],
          { as: Lit, under },
        ),
      ),
    ).toMatch(/takes points at the film's marks or at spans in words/)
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
