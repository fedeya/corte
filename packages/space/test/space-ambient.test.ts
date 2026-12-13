import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { spaceReady } from "../../../tests/space-support.ts"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import {
  type Case,
  cameras,
  draw,
  inPicture,
  panelPoints,
  patches,
  reference,
  sample,
  type Vec3,
  world,
} from "../../../tests/fixtures/bounce-corner.ts"

// A white housing in shadow beside a red panel a spot lights: lit by its surroundings, the face toward the
// panel shows the panel's light, as much as the reference integrates over the panel, whether the
// camera sees the panel or not; none of it past a wall between them; and the things round it hide
// that much of the sky's light, no more.

const [width, height] = [320, 180]

/** The light the housing shows at `patch`, linear, as a white surface there would show it. */
const shown = (shot: Case, patch: keyof typeof patches = "face") =>
  Effect.gen(function* () {
    const camera = cameras[shot.framing ?? "wide"]
    const rgba = yield* draw(world(shot), width, height)
    const light = sample(rgba, width, height, camera, patches[patch].at)
    if (light === undefined) return yield* Effect.die(`the ${patch} patch is out of the picture`)
    return light
  })

/** The reference's light at `patch`, the sky's ambient light the panel leaves included. */
const expected = (shot: Case, patch: keyof typeof patches = "face"): Vec3 => {
  const { at, normal } = patches[patch]
  const { light, covered } = reference(shot, at, normal)
  const sky = (shot.ambient ?? 0) * (1 - covered)
  return [light[0] + sky, light[1] + sky, light[2] + sky]
}

/** Within 10% of `truth`, or 0.004 of it, an 8-bit step, where it's dark. */
const close = (light: Vec3, truth: Vec3) => {
  for (const channel of [0, 1, 2] as const) {
    expect(Math.abs(light[channel] - truth[channel])).toBeLessThanOrEqual(Math.max(0.1 * truth[channel], 0.004))
  }
}

it.effect.skipIf(!spaceReady)(
  "tints the face toward a lit panel with the panel's color, as much as the reference",
  () =>
    Effect.gen(function* () {
      for (const panel of ["red", "blue", "gray"] as const) {
        expect(yield* shown({ name: panel, panel })).toEqual([0, 0, 0])
        for (const patch of ["face", "low"] as const) {
          const shot: Case = { name: panel, panel, bounce: true }
          close(yield* shown(shot, patch), expected(shot, patch))
        }
      }
      // Red is red: the face shows twenty times more red than blue.
      const [r, , b] = yield* shown({ name: "red", panel: "red", bounce: true })
      expect(r).toBeGreaterThan(0.09)
      expect(r).toBeGreaterThan(20 * b)
      // The top, which doesn't face the panel, gets none of it.
      expect(yield* shown({ name: "red", panel: "red", bounce: true }, "top")).toEqual([0, 0, 0])
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "fades as the panel moves away, and none of it passes a wall or comes from a dark panel",
  () =>
    Effect.gen(function* () {
      const far: Case = { name: "far", panel: "red", away: 1.2, bounce: true }
      const farther = yield* shown(far)
      close(farther, expected(far))
      expect(farther[0]).toBeLessThan(0.4 * (yield* shown({ name: "near", panel: "red", bounce: true }))[0])
      const walled = yield* shown({ name: "blocked", panel: "red", blocked: true, bounce: true })
      expect(Math.max(...walled)).toBeLessThan(0.003)
      const dark = yield* shown({ name: "lamp off", panel: "red", lit: false, bounce: true })
      expect(Math.max(...dark)).toBeLessThan(0.002)
      // A card that shades half the panel from the lamp takes half its bounce away.
      const shaded: Case = { name: "shaded", panel: "red", shade: true, bounce: true }
      close(yield* shown(shaded), expected(shaded))
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("uses the tilted panel's own normal when it is translucent", () =>
  Effect.gen(function* () {
    const shot = world({ name: "translucent", panel: "red", bounce: true, lit: false })
    const bounced = (opacity: number) => {
      const things = shot.things.map((thing) =>
        "mesh" in thing ? { ...thing, material: { unlit: true, opacity } } : thing,
      )
      return Effect.map(draw({ ...shot, things }, width, height), (rgba) =>
        sample(rgba, width, height, cameras.wide, patches.face.at),
      )
    }
    const opaque = yield* bounced(1)
    const half = yield* bounced(0.5)
    expect(opaque?.[0]).toBeGreaterThan(0.04)
    expect(half?.[0]).toBeCloseTo((opaque?.[0] ?? 0) * 0.5, 2)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights the face whether the camera sees the panel or not", () =>
  Effect.gen(function* () {
    const shot: Case = { name: "close", panel: "red", framing: "close", bounce: true }
    expect(panelPoints(0).some((point) => inPicture(cameras.close, width, height, point))).toBe(false)
    const unseen = yield* shown(shot)
    close(unseen, expected(shot))
    const seen = yield* shown({ ...shot, framing: "wide" })
    expect(Math.abs(unseen[0] - seen[0])).toBeLessThan(0.006)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("hides as much of the sky's light as the panel covers, whatever the occlusion", () =>
  Effect.gen(function* () {
    const plain: Case = { name: "ambient", panel: "red", ambient: 0.15 }
    // Without it, the sky's light reaches the face whole, the panel's not at all.
    expect((yield* shown(plain))[1]).toBeCloseTo(0.15, 2)
    const lit: Case = { ...plain, bounce: true }
    const both = yield* shown(lit)
    close(both, expected(lit))
    expect(both[1]).toBeLessThan(0.125)
    // The occlusion finds the panel too: the sky it hides isn't hidden twice, nor the panel's light.
    const occluded = yield* shown({ ...lit, occlusion: 1.5 })
    for (const channel of [0, 1, 2] as const) expect(Math.abs(occluded[channel] - both[channel])).toBeLessThan(0.004)
    // The top, which sees nothing round it, keeps all of the sky's light.
    expect((yield* shown(lit, "top"))[1]).toBeCloseTo(0.15, 2)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shares what a group sees with its reflections", () =>
  Effect.gen(function* () {
    const alone = yield* shown({ name: "bounce", panel: "red", bounce: true })
    const both = yield* shown({ name: "both", panel: "red", bounce: true, reflects: true })
    for (const channel of [0, 1, 2] as const) expect(Math.abs(alone[channel] - both[channel])).toBeLessThan(0.004)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a frame the same alone, out of order and four at a time", () =>
  Effect.gen(function* () {
    const shot = (k: number): Case => ({ name: "", panel: "red", away: k * 0.15, bounce: true })
    const inOrder = yield* Effect.forEach([0, 1, 2, 3, 4, 5, 6, 7], (k) => draw(world(shot(k)), width, height))
    const order = [5, 2, 7, 0, 3, 6, 1, 4]
    const shuffled = yield* Effect.forEach(order, (k) => draw(world(shot(k)), width, height), { concurrency: 4 })
    for (const [at, k] of order.entries()) expect(shuffled[at]).toEqual(inOrder[k])
  }).pipe(Effect.provide(services)),
)

/** The corner's world with the housing's group holding `things`, lit as `ambient` says. */
const housed = (things: ReadonlyArray<Space.Thing | Space.Group>, ambient?: Space.Ambient): Space.World => {
  const corner = world({ name: "", panel: "red" })
  const [, ...rest] = corner.things
  return { ...corner, things: [{ ...(ambient === undefined ? {} : { ambient }), things }, ...rest] }
}

it.effect.skipIf(!spaceReady)("leaves a thing that says the sky, and the group's own things, unlit by each other", () =>
  Effect.gen(function* () {
    const box: Space.Thing = { mesh: "box", color: "#E0E0E0" }
    const face = (shot: Space.World) =>
      Effect.map(draw(shot, width, height), (rgba) => sample(rgba, width, height, cameras.wide, patches.face.at))
    const unlit = yield* face(housed([box]))
    expect(yield* face(housed([box], "sky"))).toEqual(unlit)
    // Inside a group lit by what's round it, a thing can say it's lit by the sky alone.
    expect(yield* face(housed([{ ...box, ambient: "sky" }], "surroundings"))).toEqual(unlit)
    expect(yield* face(housed([{ things: [box], ambient: "sky" }], "surroundings"))).toEqual(unlit)
    // A thing can say it's lit by what's round it on its own, as a group does.
    const lit = yield* face(housed([{ ...box, ambient: "surroundings" }]))
    expect(lit?.[0]).toBeGreaterThan(0.09)
    // A named surface says it as a thing does, and wins over the thing.
    const shell: Space.Thing = { mesh: "shell", color: "#E0E0E0" }
    const surface = yield* face(housed([{ ...shell, materials: { Shell: { ambient: "surroundings" } } }]))
    expect(surface?.[0]).toBeCloseTo(lit?.[0] ?? 0, 2)
    expect(
      yield* face(housed([{ ...shell, ambient: "surroundings", materials: { Shell: { ambient: "sky" } } }])),
    ).toEqual(unlit)
    // The panel inside the housing's group is one of its own things: it doesn't light it.
    const corner = world({ name: "", panel: "red" })
    const [, ...others] = corner.things
    const together = yield* face({ ...corner, things: [{ ambient: "surroundings", things: [box, ...others] }] })
    expect(together).toEqual(unlit)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("is said on a view's group, and `corte frame` says what lights it", () =>
  Effect.gen(function* () {
    const Corner = Space.view({
      name: "Corner",
      view: (h) =>
        h.world
          .camera(cameras.wide)
          .environment({ light: false, background: "#000000" })
          .children(
            h.group.ambient("surroundings").children(h.box.material({ color: "#E0E0E0" })),
            h.group.children(
              h.box
                .position([1.4, -0.3, 0])
                .rotation([0, 0, 45])
                .scale([1.2, 0.02, 1.2])
                .material({ color: "#D02010" }),
            ),
            h.spotLight
              .position([1.4, 3.2, 0])
              .target({ world: [1.4, -0.3, 0] })
              .style({ color: "#FFFFFF", intensity: 3, range: 8, angle: 24, shadow: true }),
          ),
    })
    const Shot = Video.view({ name: "Shot", view: (h) => h.space(Corner(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width, height, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((node) => node.ambient ?? [])).toEqual([
      { at: "things[0]", from: "surroundings", copies: 1, things: 1 },
    ])
    const frame = yield* (yield* skiaOver(film.assets)).look(scene)
    const point = Space.project(cameras.wide, { x: 0, y: 0, width, height }, patches.face.at)
    const [r = 0, g = 0, b = 0] = frame.at(Math.round(point?.x ?? 0), Math.round(point?.y ?? 0))
    // The face toward the card shows its red, though the spot misses the housing.
    expect(r).toBeGreaterThan(60)
    expect(r).toBeGreaterThan(4 * Math.max(g, b))
  }).pipe(Effect.provide(services)),
)
