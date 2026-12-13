import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { shutter, spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// A chrome ball and a lacquered panel on a turntable in a studio, a glowing card going round
// them: the ball and the panel show the card wherever it is, behind the camera too, as sharp as
// each surface is smooth, and the studio's sky where the card isn't.

const meshes = {
  ball: Space.sphere({ segments: 96, rings: 48 }),
  box: Space.box(),
  wall: Space.plane({ width: 10, height: 10 }),
}
const World = spaceSource("Reflections", { meshes, textures: {} })

const width = 192
const height = 128

type Vec3 = readonly [number, number, number]

const camera: Space.Camera = { position: [0, 0, 4], target: [0, 0, 0], projection: { kind: "perspective", fov: 32 } }
const sky: Space.Sky = { kind: "gradient", zenith: "#3A4A60", horizon: "#9AA6B4", ground: "#20242A", shown: false }

/** A card glowing red, facing the middle, at `at`. */
const card = (at: Vec3, color = "#FF2A1A"): Space.Thing => ({
  mesh: "box",
  position: at,
  scale: [0.9, 0.9, 0.05],
  target: [0, 0, 0],
  color,
  material: { unlit: true, emission: 3 },
})

const ball = (material: Space.Thing["material"] = { metalness: 1, roughness: 0.02 }): Space.Thing => ({
  mesh: "ball",
  scale: 1.6,
  color: "#E8ECF0",
  material,
})

const world = (shot: {
  readonly things: ReadonlyArray<Space.Thing | Space.Group>
  readonly reflections?: "sky" | "surroundings"
  readonly around?: ReadonlyArray<Space.Thing | Space.Group>
  readonly camera?: Space.Camera
}): Space.World => ({
  camera: shot.camera ?? camera,
  sky,
  background: "#000000",
  light: { direction: [-0.4, 1, 0.5], ambient: 0.2 },
  things: [
    { ...(shot.reflections ? { reflections: shot.reflections } : {}), things: shot.things },
    ...(shot.around ?? []),
  ],
})

const drawn = (shot: Space.World | Space.Exposures) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    return canvas.rgba
  })

/** How red a pixel is over the others, from 0 to 255. */
const redness = (rgba: Uint8Array, x: number, y: number) => {
  const at = (y * width + x) * 4
  return (rgba[at] ?? 0) - Math.max(rgba[at + 1] ?? 0, rgba[at + 2] ?? 0)
}

/** Where the red within `round` pixels of the middle is, its weighted column, how much there is and its most. */
const red = (rgba: Uint8Array, round = 40) => {
  let [sum, weighted, peak] = [0, 0, 0]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // The ball is 44 pixels round in the middle of the picture: by default only what's on it.
      if (Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) > round) continue
      const r = Math.max(0, redness(rgba, x, y) - 8)
      sum += r
      weighted += r * x
      peak = Math.max(peak, r)
    }
  }
  return { amount: sum, column: sum === 0 ? Number.NaN : weighted / sum, peak }
}

/** Whether two pictures differ by at most `tolerance` in any channel. */
const near = (a: Uint8Array, b: Uint8Array, tolerance = 1) =>
  a.every((value, index) => Math.abs(value - (b[index] ?? 0)) <= tolerance)

// Behind the camera and to each side, out of its picture.
const behindLeft: Vec3 = [-1.4, 0.2, 6]
const behindRight: Vec3 = [1.4, 0.2, 6]

it.effect.skipIf(!spaceReady)("reflects a card behind the camera, and follows it when it moves", () =>
  Effect.gen(function* () {
    // The card is out of the picture: with the sky's reflections the ball shows no red at all.
    const plain = red(yield* drawn(world({ things: [ball()], around: [card(behindLeft)], reflections: "sky" })))
    expect(plain.amount).toBe(0)
    const lit = yield* drawn(world({ things: [ball()], around: [card(behindLeft)], reflections: "surroundings" }))
    const left = red(lit)
    const single = yield* drawn(
      world({ things: [{ ...ball(), reflections: "surroundings" }], around: [card(behindLeft)] }),
    )
    expect(single).toEqual(lit)
    const right = red(
      yield* drawn(world({ things: [ball()], around: [card(behindRight)], reflections: "surroundings" })),
    )
    expect(left.peak).toBeGreaterThan(60)
    expect(right.peak).toBeGreaterThan(60)
    // A card behind the camera on its left shows on the ball's left, as in a mirror.
    expect(left.column).toBeLessThan(width / 2 - 4)
    expect(right.column).toBeGreaterThan(width / 2 + 4)
    // Recolored, the reflection is recolored: green instead of red.
    const green = yield* drawn(
      world({ things: [ball()], around: [card(behindLeft, "#1AFF2A")], reflections: "surroundings" }),
    )
    expect(red(green).amount).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows the sky where nothing is round it, and never itself", () =>
  Effect.gen(function* () {
    // Alone, the ball reflects the sky as it would without its surroundings: it doesn't see itself.
    const alone = yield* drawn(world({ things: [ball()], reflections: "surroundings" }))
    const sky = yield* drawn(world({ things: [ball()], reflections: "sky" }))
    expect(near(alone, sky)).toBe(true)
    // Removing the card takes its reflection away with it.
    const removed = yield* drawn(world({ things: [ball()], around: [], reflections: "surroundings" }))
    expect(near(removed, sky)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("blurs what's round it as rough as the base and the coat are, each on its own", () =>
  Effect.gen(function* () {
    const shot = (material: Space.Thing["material"]) =>
      drawn(world({ things: [ball(material)], around: [card(behindLeft)], reflections: "surroundings" }))
    const smooth = red(yield* shot({ metalness: 1, roughness: 0.02 }))
    const rough = red(yield* shot({ metalness: 1, roughness: 0.4 }))
    // As rough, the card spreads: its brightest is dimmer.
    expect(rough.peak).toBeLessThan(smooth.peak * 0.8)
    expect(rough.amount).toBeGreaterThan(0)
    // A matte ball under a smooth coat shows the card in the coat; without a coat, nothing.
    const beside = (material: Space.Thing["material"]) =>
      drawn(world({ things: [ball(material)], around: [card([-1.25, 0, 0.6])], reflections: "surroundings" }))
    const coated = red(yield* beside({ matte: true, coat: { roughness: 0.03 } }))
    const bare = red(yield* beside({ matte: true }))
    const hazy = red(yield* beside({ matte: true, coat: { roughness: 0.35 } }))
    expect(bare.amount).toBe(0)
    expect(coated.peak).toBeGreaterThan(20)
    expect(hazy.peak).toBeLessThan(coated.peak)
    // The coat's roughness doesn't blur the base's reflection, nor the base's the coat's.
    const sharpUnderHazy = red(yield* shot({ metalness: 1, roughness: 0.02, coat: { roughness: 0.6, strength: 0.2 } }))
    expect(sharpUnderHazy.peak).toBeGreaterThan(rough.peak)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("sees a near card where it is from each point, not from the middle", () =>
  Effect.gen(function* () {
    // A card close beside the ball: from the middle it's to the left, from the ball's right side
    // it's behind the ball. The parallax search puts it on the ball's left half only.
    const close = red(
      yield* drawn(world({ things: [ball()], around: [card([-1.25, 0, 0.6])], reflections: "surroundings" })),
    )
    expect(close.peak).toBeGreaterThan(60)
    expect(close.column).toBeLessThan(width / 2)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws the same moment the same, alone or among others, under a shutter", () =>
  Effect.gen(function* () {
    const at = (offset: number, from = camera) =>
      world({ things: [ball()], around: [card([-1.4 + offset, 0.2, 6])], reflections: "surroundings", camera: from })
    // Two camera angles and two moments, drawn in one order and then in another, and at once.
    const side: Space.Camera = { ...camera, position: [2.5, 0.8, 3] }
    const shots = [at(0), at(0.7, side), at(0.7), at(0, side)]
    const first: Array<Uint8Array> = []
    for (const shot of shots) first.push(yield* drawn(shot))
    const shuffled = [3, 1, 0, 2]
    for (const index of shuffled) {
      expect(Buffer.from(yield* drawn(shots[index] ?? at(0))).equals(Buffer.from(first[index] ?? []))).toBe(true)
    }
    const together = yield* Effect.forEach(shots, drawn, { concurrency: "unbounded" })
    together.forEach((rgba, index) => expect(Buffer.from(rgba).equals(Buffer.from(first[index] ?? []))).toBe(true))
    const blurred = yield* drawn(shutter({ samples: 4, open: 1 }, at))
    const again = yield* drawn(shutter({ samples: 4, open: 1 }, at))
    expect(Buffer.from(again).equals(Buffer.from(blurred))).toBe(true)
    // Its reflection is spread along the card's travel.
    expect(red(blurred).amount).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reflects what's round each group once, never a reflection of a reflection", () =>
  Effect.gen(function* () {
    // Two balls that both reflect what's round them: each shows the other, which shows the sky.
    const pair = (reflections: "sky" | "surroundings") =>
      drawn({
        ...world({ things: [], reflections }),
        things: [
          { reflections, position: [-0.9, 0, 0], scale: 0.5, things: [ball()] },
          { reflections, position: [0.9, 0, 0], scale: 0.5, things: [ball()] },
          card(behindLeft),
        ],
      })
    const both = red(yield* pair("surroundings"), Infinity)
    expect(both.amount).toBeGreaterThan(0)
    expect(red(yield* pair("sky"), Infinity).amount).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lets the nearest group that says decide, and leaves its parts out all the same", () =>
  Effect.gen(function* () {
    // The ball says it reflects the sky inside a group that reflects its surroundings: it shows
    // no card. A second ball beside it, in the outer group, doesn't see it either: one object.
    const nested = (inner: "sky" | "surroundings") =>
      drawn({
        ...world({ things: [] }),
        things: [
          {
            reflections: "surroundings",
            things: [
              { reflections: inner, things: [ball()] },
              { position: [0, -1.4, 0], scale: 0.4, things: [ball()] },
            ],
          },
          card(behindLeft),
        ],
      })
    expect(red(yield* nested("sky")).amount).toBe(0)
    expect(red(yield* nested("surroundings")).peak).toBeGreaterThan(60)
    // Without the outer group, the inner one's "sky" is what everything does by default.
    const alone = yield* drawn(
      world({ things: [{ reflections: "sky", things: [ball()] }], around: [card(behindLeft)] }),
    )
    expect(red(alone).amount).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reflects from where each copy is, the other copies included", () =>
  Effect.gen(function* () {
    // Two copies of a ball, the left one red: the right copy shows the left, and not itself.
    const copies = (reflections: "sky" | "surroundings"): Space.World => ({
      ...world({ things: [] }),
      things: [
        {
          reflections,
          placements: [{ position: [-0.9, 0, 0], tint: "#FF2A1A" }, { position: [0.9, 0, 0] }],
          things: [{ ...ball(), scale: 0.8 }],
        },
      ],
    })
    // Only the right copy's half of the picture: its red is the left copy, reflected.
    const right = (rgba: Uint8Array) => {
      let amount = 0
      for (let y = 0; y < height; y++) {
        for (let x = width / 2 + 8; x < width; x++) amount += Math.max(0, redness(rgba, x, y) - 8)
      }
      return amount
    }
    expect(right(yield* drawn(copies("sky")))).toBe(0)
    expect(right(yield* drawn(copies("surroundings")))).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("takes h.group.reflections in a view, a planar mirror beside it", () =>
  Effect.gen(function* () {
    // A floor that mirrors the ball as the wet road does: its own view, read by its shader. The
    // ball shows the card behind the camera and the floor, which shows the ball as the sky lights it.
    const mirror = Space.pass("Floor", { mirror: "surface" })
    const shine = Space.shader("Shine", {
      params: Schema.Struct({}),
      inputs: { seen: "passColor" },
      surface: "surface.color=mix(surface.color, sample_seen(input.screenUV).rgb, 0.6);",
    })
    const Studio = Space.view({
      name: "Studio",
      view: (h) =>
        h.world
          .camera(camera)
          .environment({ sky, background: "#000000" })
          .children(
            h.group
              .reflections("surroundings")
              .children(h.sphere.scale(1.6).material({ color: "#E8ECF0", metalness: 1, roughness: 0.02 })),
            h.box
              .position(behindLeft)
              .scale([0.9, 0.9, 0.05])
              .target([0, 0, 0])
              .material({ color: "#FF2A1A", unlit: true, emission: 3 }),
            h.plane
              .position([0, -1.1, 0])
              .rotation([-90, 0, 0])
              .scale(6)
              .material({ color: "#303030", unlit: true })
              .material(shine.with({}, { seen: mirror.color })),
          ),
    })
    const Shot = Video.view({ name: "Shot", view: (h) => h.space(Studio(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width, height, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    // What `corte frame` says: the ball's group reflects its surroundings, and leaves out its one thing.
    expect(layout.flatMap((node) => node.reflections ?? [])).toEqual([
      { at: "things[0]", reflects: "surroundings", copies: 1, things: 1 },
    ])
    const frame = yield* (yield* skiaOver(film.assets)).look(scene)
    let reddest = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r = 0, g = 0, b = 0] = frame.at(x, y)
        reddest = Math.max(reddest, r - Math.max(g, b))
      }
    }
    expect(reddest).toBeGreaterThan(60)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows shadows on a card behind the camera in a chrome ball", () =>
  Effect.gen(function* () {
    for (const kind of ["point", "spot", "sun"] as const) {
      // The card and blocker are behind the eye. The only way to see their shadow is in the ball.
      const draw = (cast: boolean) =>
        drawn({
          camera,
          light: kind === "sun" ? { direction: [1, 0, -1], ambient: 0, shadow: { softness: 0 } } : false,
          lights:
            kind === "point"
              ? [{ kind, position: [3, 0, 3], color: "white", intensity: 3, range: 10, shadow: true }]
              : kind === "spot"
                ? [
                    {
                      kind,
                      position: [3, 0, 3],
                      target: [0, 0, 6],
                      angle: 70,
                      color: "white",
                      intensity: 3,
                      range: 10,
                      shadow: true,
                    },
                  ]
                : [],
          background: "#000000",
          things: [
            { reflections: "surroundings", things: [ball()] },
            { mesh: "box", position: [0, 0, 6], scale: [3, 3, 0.04], color: "#FF0000", shadow: false },
            { mesh: "box", position: [1.5, 0, 4.5], scale: 0.85, color: "#000000", shadow: cast },
          ],
        })
      const bright = redness(yield* draw(false), width / 2, height / 2)
      const dark = redness(yield* draw(true), width / 2, height / 2)
      expect(bright).toBeGreaterThan(dark + 40)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows a mirror's base in local reflections without a second camera bounce", () =>
  Effect.gen(function* () {
    // Only the chrome ball can see the mirror behind the eye. Its capture must
    // not paste the main camera's reflected image onto the back wall.
    const render = (strength: number) =>
      drawn(
        world({
          things: [ball()],
          reflections: "surroundings",
          around: [
            {
              mesh: "wall",
              position: [0, 0, 6],
              rotation: [0, 180, 0],
              color: "blue",
              material: { unlit: true },
              reflections: { kind: "mirror", strength },
            },
            { ...card([0, 0, -3]), scale: 4 },
          ],
        }),
      )
    const plain = yield* render(0)
    const mirror = yield* render(1)
    expect(near(plain, mirror)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a group's local lighting when a mirror fades to zero", () =>
  Effect.gen(function* () {
    const wall: Space.Thing = { mesh: "wall", material: { metalness: 1, roughness: 0.03 } }
    const render = (surface: Space.Thing) =>
      drawn(world({ things: [surface], reflections: "surroundings", around: [card([0, 0, 6])] }))
    const base = yield* render(wall)
    expect(red(base).peak).toBeGreaterThan(60)
    expect(near(base, yield* render({ ...wall, reflections: { kind: "mirror", strength: 0 } }))).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("composites overlapping panes from the cube face, even behind the main camera", () =>
  Effect.gen(function* () {
    // The eye looks down -Z. The ball sees the panes behind the eye along +Z.
    const pane = (z: number, color: string): Space.Thing => ({
      mesh: "wall",
      position: [0, 0, z],
      rotation: [0, 180, 0],
      color,
      material: { unlit: true, opacity: 0.8 },
    })
    const render = (front: string, back: string) =>
      drawn(world({ things: [ball()], reflections: "surroundings", around: [pane(6, front), pane(7, back)] }))
    const redFront = yield* render("red", "blue")
    const blueFront = yield* render("blue", "red")
    const center = (width * (height / 2) + width / 2) * 4
    const difference = (image: Uint8Array) => (image[center] ?? 0) - (image[center + 2] ?? 0)
    expect(difference(redFront)).toBeGreaterThan(50)
    expect(difference(blueFront)).toBeLessThan(-50)

    // A transmitting pane has to read the white layer after it has been drawn.
    const glass = { ...pane(6, "red"), material: { transmission: 1, roughness: 0, ior: 1.5 } }
    const tinted = yield* drawn(
      world({ things: [ball()], reflections: "surroundings", around: [glass, pane(7, "white")] }),
    )
    expect(difference(tinted)).toBeGreaterThan(50)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("limits the reflection of a small card to the rays that reach it", () =>
  Effect.gen(function* () {
    const straight: Space.Camera = { position: [0, 0, 4], projection: { kind: "orthographic", height: 4, near: 0.01 } }
    for (const opacity of [1, 0.8]) {
      const image = yield* drawn(
        world({
          camera: straight,
          reflections: "surroundings",
          things: [{ mesh: "wall", material: { metalness: 1, roughness: 0.02 } }],
          around: [
            {
              mesh: "wall",
              position: [0, 0, 6],
              rotation: [0, 180, 0],
              scale: 0.1,
              color: "red",
              material: { unlit: true, opacity },
            },
          ],
        }),
      )
      expect(redness(image, 96, 64)).toBeGreaterThan(80)
      expect(redness(image, 105, 64)).toBeGreaterThan(80)
      expect(redness(image, 122, 64)).toBeLessThan(5)
      expect(redness(image, 154, 64)).toBeLessThan(5)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("replaces the entire lit base including the coat at full mirror strength", () =>
  Effect.gen(function* () {
    const render = (strength: number) =>
      drawn({
        camera,
        light: false,
        sky: { kind: "gradient", zenith: "white", horizon: "white", ground: "white" },
        things: [
          {
            mesh: "wall",
            material: { metalness: 1, roughness: 0.04, coat: { strength: 1, roughness: 0.02 } },
            reflections: { kind: "mirror", strength },
          },
          { mesh: "wall", position: [0, 0, 6], rotation: [0, 180, 0], color: "black", material: { unlit: true } },
        ],
      })
    const center = (width * (height / 2) + width / 2) * 4
    expect((yield* render(0))[center]).toBeGreaterThan(200)
    expect((yield* render(1))[center]).toBeLessThan(3)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("skips unused captures when every child selects the sky", () =>
  Effect.gen(function* () {
    const placements = Array.from({ length: 22 }, (_, i) => ({ position: [i * 2, 0, 0] satisfies Vec3 }))
    const image = yield* drawn({
      ...world({ things: [] }),
      things: [{ placements, reflections: "surroundings", things: [{ ...ball(), reflections: "sky" }] }],
    })
    const skyOnly = yield* drawn({ ...world({ things: [] }), things: [{ placements, things: [ball()] }] })
    expect(near(image, skyOnly)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("finds a distant off-axis card at the same position across world scales", () =>
  Effect.gen(function* () {
    for (const size of [1, 0.0005]) {
      const image = yield* drawn(
        world({
          camera: {
            position: [0, 0, 4 * size],
            projection: { kind: "orthographic", height: 4 * size, near: 0.01 * size },
          },
          reflections: "surroundings",
          things: [{ mesh: "wall", scale: size, material: { metalness: 1, roughness: 0.02 } }],
          around: [
            {
              mesh: "wall",
              position: [0.25 * size, 0, 6 * size],
              rotation: [0, 180, 0],
              scale: 0.02 * size,
              color: "red",
              material: { unlit: true },
            },
          ],
        }),
      )
      expect(redness(image, 104, 64), `scale ${size}`).toBeGreaterThan(60)
      expect(redness(image, 88, 64), `scale ${size}`).toBeLessThan(5)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("skips captures for unlit materials even in a reflective group", () =>
  Effect.gen(function* () {
    const placements = Array.from({ length: 22 }, (_, i) => ({ position: [i * 2, 0, 0] satisfies Vec3 }))
    const things = [ball({ unlit: true })]
    const image = yield* drawn({
      ...world({ things: [] }),
      things: [{ placements, reflections: "surroundings", things }],
    })
    const skyOnly = yield* drawn({ ...world({ things: [] }), things: [{ placements, things }] })
    expect(near(image, skyOnly)).toBe(true)
  }).pipe(Effect.provide(services)),
)
