import { Film, Space, Video } from "corte-video"
import { regular } from "./art.ts"

// A housing as a revisable part. It's lofted as its outside skin, open at its base, and .wall
// gives it a wall inside that skin with a lip along the open edge. Ribs inside it are boxes cut to
// the skin with h.intersect and joined to the wall with h.union, and h.subtract cuts a slot
// through its front, the slot's faces painted as the cutter is. The study shows it as modeled,
// revised (broader, with a wall twice as thick and a wider slot), the revised one cut through its
// middle by h.intersect with a box painted red, and a turned cup with a glazed outside and a raw
// inside, all under a low sun that rakes across them so any crack, step or uneven wall would show.

const g = Space.tags

/** A housing's outside skin, `width` across at its base: a skirt, then a dome to a point. */
const skin = (width: number) => {
  const round = 64 // a multiple of 4, so a point lands where the section goes
  const ring = (y: number, scale: number) =>
    Array.from({ length: round }, (_, i) => {
      const angle = (i / round) * Math.PI * 2
      const [x, z] = [Math.cos(angle), Math.sin(angle)]
      // A superellipse: a rectangle with round corners, smooth all the way round.
      const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
      return [x * reach * width, y, z * reach * 0.36] as const
    })
  const rings = 16
  return [
    ring(0, 1),
    ...Array.from({ length: rings + 1 }, (_, k) => {
      const turn = (k / rings) * (Math.PI / 2)
      return ring(0.12 + 0.3 * Math.sin(turn), k === rings ? 0 : Math.cos(turn) ** 0.6)
    }),
  ]
}

const plastic = { color: "#d9d3c7", roughness: 0.42 }
const lip = { color: "#e8603c", roughness: 0.5 }

interface Revision {
  readonly width: number
  readonly thickness: number
  /** The slot through the front: how wide and how tall, and how high its middle is. */
  readonly slot: { readonly width: number; readonly height: number; readonly at: number }
  /** Where each rib stands across the housing, as a share of its half width. */
  readonly ribs: ReadonlyArray<number>
}

const housing = ({ width, thickness, slot, ribs }: Revision) => {
  const sections = skin(width)
  const wall = g.loft.geometry({ sections, caps: false }).wall({ thickness, names: { rim: "Lip" } })
  // Ribs stand inside: boxes across the full depth, trimmed to the skin, so a broader housing or
  // a thicker wall keeps them touching it, and joined to the wall.
  const rib = (across: number) =>
    g.box.geometry({ width: 0.012, height: 0.5, depth: 1 }).position([across * width, 0.27, 0])
  const trimmed = g.intersect(g.union(ribs.map(rib)), g.loft.geometry({ sections, caps: true }))
  // The slot goes through the front wall only: a cutter that starts inside the housing.
  const cutter = g.box
    .geometry({ width: slot.width, height: slot.height, depth: 0.3 })
    .position([0, slot.at, 0.3])
    .material(lip)
  return g.subtract(g.union(wall, trimmed), cutter).material(plastic).materials({ Lip: lip })
}

const original: Revision = {
  width: 0.6,
  thickness: 0.018,
  slot: { width: 0.24, height: 0.03, at: 0.2 },
  ribs: [-0.5, 0.5],
}
const revised: Revision = {
  width: 0.75,
  thickness: 0.036,
  slot: { width: 0.4, height: 0.04, at: 0.2 },
  ribs: [-0.6, -0.2, 0.2, 0.6],
}

/** The revised housing's half in front of the plane z = 0: the box's red paints the section. */
const section = g.intersect(
  housing(revised),
  g.box
    .geometry({ width: 4, height: 2, depth: 2 })
    .position([0, 0.5, 1])
    .material({ color: "#c8202a", roughness: 0.6 }),
)

/** A turned cup, open at its rim: a glazed outside and a raw inside, the rim bare. */
const cup = g.lathe
  .geometry({
    profile: [
      [0, 0],
      [0.15, 0],
      [0.18, 0.025],
      [0.205, 0.14],
      [0.225, 0.3],
      [0.24, 0.4],
    ],
    segments: 64,
  })
  .wall({ thickness: 0.016, names: { back: "Inside", rim: "Lip" } })

const stage = (
  h: Video.H,
  title: string,
  camera: { readonly position: Space.Vec3; readonly height: number },
  parts: ReadonlyArray<Space.Content>,
) =>
  h.group
    .column({ gap: 8 })
    .geometry({ width: "fill", height: "fill" })
    .children(
      h.label.style({ fontSize: 22, fill: "#e8e4da" }).children(title),
      h
        .space(
          g.world
            .camera({
              position: camera.position,
              target: [0, 0.18, 0],
              projection: { kind: "orthographic", height: camera.height },
            })
            .environment({
              background: "#1a1d24",
              // A low sun from the side: it rakes across the surfaces.
              light: { direction: [-1, 0.16, 0.35], ambient: 0.12, shadow: { softness: 0.01 } },
            })
            .children(...parts),
        )
        .geometry({ width: "fill", height: "fill" }),
    )

const Study = Video.view({
  name: "ShellStudy",
  reads: { time: Video.Time },
  view: (h) => {
    // The camera drifts round a little over the shot, so the raking light crosses every face.
    const turn = 0.75 + (h.reads.time.age / 4) * 0.3
    // From a little below, to see into the open base, along the lip and through the slot.
    const below = { position: [2 * Math.cos(turn), -0.55, 2 * Math.sin(turn)] as const, height: 1.45 }
    return h.group
      .row({ gap: 16, padding: 24 })
      .style({ fill: "#14171d" })
      .geometry({ width: "fill", height: "fill" })
      .children(
        stage(h, `As modeled: wall ${original.thickness}, slot ${original.slot.width}`, below, [housing(original)]),
        stage(h, `Revised: wall ${revised.thickness}, slot ${revised.slot.width}`, below, [housing(revised)]),
        // Facing the cut, from inside: the wall, the ribs and the slot through the front.
        stage(h, "Section through its middle", { position: [0.6 * Math.cos(turn), 0.3, -2], height: 1.6 }, [section]),
        stage(
          h,
          "A cup: glazed out, raw in",
          { position: [2 * Math.cos(turn), 1.1, 2 * Math.sin(turn)], height: 0.75 },
          [
            cup
              .material({ color: "#2f5d8a", roughness: 0.15 })
              .materials({ Inside: { color: "#c9b79c", roughness: 0.85 }, Lip: { color: "#c9b79c", roughness: 0.85 } }),
          ],
        ),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 600, fps: 30 },
    defaultFont: regular,
    timeline: () => Film.shot(Study, { length: "4 seconds" }),
  }),
)
