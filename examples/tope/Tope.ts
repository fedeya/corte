import { Effect } from "effect"
import { Animation, Easing, Film, Space, Video } from "corte-video"

// Tope: parts attached where they meet and run to a stop. A printer feeds a smaller printer out of
// its slot, which nods forward on a hinge with its rear still caught and feeds the next; a lens
// runs its barrels out, each caught in the one before. Every part says two points, where it sits
// on its parent and which point of its own sits there, and how far it may slide or turn: resize a
// body, move a slot or lengthen a barrel and the rest follows, with no number worked out by hand.
//
//   bunx corte frame examples/tope/Tope.ts --at 3.2s --output out/tope.png
//   bunx corte render examples/tope/Tope.ts --output out/tope.mp4

const video = { width: 1280, height: 720, fps: 30 }
const look = {
  background: "#1B1F2A",
  light: { direction: [-0.5, 1, 0.7], shadow: { softness: 0.08 } },
  occlusion: { radius: 0.4 },
} as const

// A printer, in its own units: a body centred on its origin, the slot on its front, its rear.
const body = { width: 1.6, height: 0.7, depth: 1.2 } as const
const slot: Space.Vec3 = [0, 0.1, body.depth / 2]
const rear: Space.Vec3 = [0, 0, -body.depth / 2]
const smaller = 0.62
// From just inside the slot to 40% of it still inside, in the parent's units: its rear stays caught.
const stops = { min: -body.depth * smaller - 0.02, max: -0.4 * body.depth * smaller }

/** Where a printer sits on the one that feeds it, `run` of the way out, pitched as it goes. */
const fed = (run: number): Space.Placement => ({
  position: slot,
  anchor: rear,
  scale: smaller,
  // Driven a quarter past its stops: it rests on them, exactly, and `corte frame` says so.
  slide: { axis: [0, 0, 1], travel: stops.min + (stops.max - stops.min) * 1.25 * run, ...stops },
  // Nodding its front down round its rear, caught in the slot, as it comes out.
  hinge: { axis: [1, 0, 0], angle: 20 * run, min: 0, max: 16 },
})

const Printer = (h: Space.H, inside: Space.Content | null) =>
  h.group(
    h.box.geometry(body).material({ color: "#E6E1D6", roughness: 0.55 }),
    h.box
      .geometry({ width: body.width * 0.8, height: 0.08, depth: 0.02 })
      .position(slot)
      .material({ color: "#22242A", roughness: 0.9 }),
    h.box
      .geometry({ width: body.width * 0.6, height: 0.5, depth: 0.02 })
      .position([0, body.height / 2 + 0.2, -0.3])
      .rotation([-20, 0, 0])
      .material({ color: "#FFFFFF", roughness: 0.8 }),
    inside,
  )

const Jam = Space.view({
  name: "Jam",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // Each printer starts feeding the next as soon as it's out.
    const runs = [0, 1, 2].map((k) =>
      Animation.progress(
        now,
        { start: `${0.3 + 0.9 * k} seconds`, length: "1.1 seconds" },
        { easing: Easing.easeInOut },
      ),
    )
    const base: Space.Placement = { position: [-1.2, body.height / 2, -0.4], rotation: [0, 18, 0] }
    const chain = [base, ...runs.map(fed)]
    // The camera looks where the last printer's front is, through the same placements that draw it.
    const front = Space.placement(chain)([0, 0, body.depth / 2])
    // Each printer inside the group that places it on the one before.
    const nest = ([placement, ...rest]: ReadonlyArray<Space.Placement>): Space.Content | null =>
      placement === undefined ? null : h.group.placement(placement).children(Printer(h, nest(rest)))
    return h.world
      .camera({ position: [1.6, 1.5, 2.6], target: front, projection: { kind: "perspective", fov: 40 } })
      .environment(look)
      .children(
        h.box.geometry({ width: 80, height: 0.1, depth: 80 }).position([0, -0.05, 0]).material({ color: "#3A4152" }),
        nest(chain),
      )
  },
})

// A lens on a camera body, along the body's front: three barrels, each a cylinder centred on its
// origin, each caught by its base in the one before.
const barrels = [
  { radius: 0.44, height: 0.5, color: "#2A2C31" },
  { radius: 0.38, height: 0.5, color: "#33363C" },
  { radius: 0.32, height: 0.45, color: "#3D4047" },
] as const
const meshes = barrels.map(({ radius, height }) => Space.cylinder({ radius, height, segments: 64 }))
const glass = Space.cylinder({ radius: 0.27, height: 0.02, segments: 64 })

/** A barrel `zoom` of the way out of the barrel before it, its base on that one's base. */
const barrel = (index: number, zoom: number): Space.Placement => {
  const inner = barrels[index]
  const outer = barrels[index - 1]
  if (inner === undefined || outer === undefined) return {}
  return {
    position: [0, -outer.height / 2, 0],
    anchor: [0, -inner.height / 2, 0],
    // Out along the lens until a tenth of it is still inside the one before.
    slide: { axis: [0, 1, 0], travel: zoom * outer.height, min: 0, max: outer.height - 0.1 },
  }
}

const Lens = Space.view({
  name: "Lens",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const out = Animation.progress(now, { start: "0.3 seconds", length: "1.2 seconds" }, { easing: Easing.easeInOut })
    const back = Animation.progress(now, { start: "2 seconds", length: "0.9 seconds" }, { easing: Easing.easeInOut })
    // Wound past its stops, then halfway back.
    const zoom = 1.3 * out - 0.75 * back
    // The lens stands its +y along the body's front.
    const mount: Space.Placement = { position: [0, 0.1, 0.4 + barrels[0].height / 2], rotation: [90, 0, 0] }
    const placements = [mount, barrel(1, zoom), barrel(2, zoom)]
    const front = Space.placement(placements)([0, barrels[2].height / 2, 0])
    // Each barrel inside the one before, the glass on the last.
    const nest = (index: number): Space.Content | null => {
      const placement = placements[index]
      const mesh = meshes[index]
      if (placement === undefined || mesh === undefined) return null
      return h.group.placement(placement).children(
        h.mesh(mesh).material({ color: barrels[index]?.color ?? "#000000", roughness: 0.35, metalness: 0.6 }),
        index === placements.length - 1
          ? h
              .mesh(glass)
              .position([0, (barrels[2].height + 0.02) / 2, 0])
              .material({ color: "#6F8FB8", roughness: 0.05, metalness: 0.2 })
          : nest(index + 1),
      )
    }
    return h.world
      .camera({
        position: [2.6 - 0.8 * out, 1.4, 2.8 + 0.6 * out],
        target: front,
        projection: { kind: "perspective", fov: 38 },
      })
      .environment(look)
      .children(
        h.box.geometry({ width: 80, height: 0.1, depth: 80 }).position([0, -0.55, 0]).material({ color: "#3A4152" }),
        h.box.geometry({ width: 1.4, height: 0.9, depth: 0.8 }).position([0, 0, 0]).material({ color: "#C9C3B6" }),
        nest(0),
      )
  },
})

const JamShot = Video.view({
  name: "JamShot",
  view: (h) => h.space(Jam(h, {})).geometry({ width: "fill", height: "fill" }),
})
const LensShot = Video.view({
  name: "LensShot",
  view: (h) => h.space(Lens(h, {})).geometry({ width: "fill", height: "fill" }),
})

export default Film.entry(
  Film.make({
    video,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(JamShot, Effect.void, { length: "4.2 seconds" })
        yield* Film.shot(LensShot, Effect.void, { length: "3.4 seconds" })
      }),
  }),
)
