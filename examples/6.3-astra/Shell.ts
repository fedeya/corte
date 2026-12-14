import { Result } from "effect"
import { Film, Space, Video } from "corte-video"
import { regular } from "./art.ts"

// A wall for a modeled surface. A housing is lofted as its outside skin, open at its base, and
// .wall gives it a wall inside that skin with a rim along the open edge. The study shows
// it as modeled, revised (broader, with a wall twice as thick), cut through its middle, and a
// second piece, a turned cup with a glazed outside and a raw inside, all under a low sun that
// rakes across them so any crack, step or uneven wall would show.

const g = Space.tags

/** A housing's outside skin, `width` across at its base: a skirt, then a dome to a point. */
const skin = (width: number) => {
  const round = 64 // a multiple of 4, so a point lands where the cut goes
  const ring = (y: number, scale: number) =>
    Array.from({ length: round }, (_, i) => {
      const angle = (i / round) * Math.PI * 2
      const [x, z] = [Math.cos(angle), Math.sin(angle)]
      // A superellipse: a rectangle with round corners, smooth all the way round.
      const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
      return [x * reach * width, y, z * reach * 0.36] as const
    })
  const rings = 16
  return {
    sections: [
      ring(0, 1),
      ...Array.from({ length: rings + 1 }, (_, k) => {
        const turn = (k / rings) * (Math.PI / 2)
        return ring(0.12 + 0.3 * Math.sin(turn), k === rings ? 0 : Math.cos(turn) ** 0.6)
      }),
    ],
    caps: false,
  } as const
}

const housing = (width: number, thickness: number) => {
  const geometry = skin(width)
  const wall = { thickness, names: { rim: "Lip" } } as const
  return { geometry, wall, part: g.loft.geometry(geometry).wall(wall) }
}
const original = housing(0.6, 0.018)
const revised = housing(0.75, 0.036)

/**
 * The half of a solid in front of the plane z = 0, and the section the plane cuts, as a flat
 * polygon facing +z. The housing's corners sit on the plane, so its triangles fall on one side
 * or the other.
 */
const cut = (solid: Space.Mesh) => {
  const z = (index: number) => solid.positions[index * 3 + 2] ?? 0
  const kept: Array<number> = []
  const edges = new Map<string, readonly [number, number]>()
  const label = (index: number) =>
    [0, 1].map((axis) => Math.round((solid.positions[index * 3 + axis] ?? 0) * 1e6)).join()
  for (let index = 0; index < solid.triangles.length; index += 3) {
    const corners = [0, 1, 2].map((corner) => solid.triangles[index + corner] ?? 0)
    if (corners.reduce((sum, corner) => sum + z(corner), 0) < 0) continue
    kept.push(...corners)
    // Edges of the kept half that lie on the plane outline the section.
    corners.forEach((from, corner) => {
      const to = corners[(corner + 1) % 3] ?? from
      if (Math.abs(z(from)) < 1e-6 && Math.abs(z(to)) < 1e-6) edges.set(label(from), [from, to])
    })
  }
  // Walk the outline from edge to edge, as the kept half's triangles run it.
  const [start] = edges.values()
  const outline: Array<readonly [number, number]> = []
  for (let at = start; at !== undefined && outline.length <= edges.size;) {
    const [from, to] = at
    outline.push([solid.positions[from * 3] ?? 0, solid.positions[from * 3 + 1] ?? 0])
    at = edges.get(label(to))
    if (at === start) break
  }
  const { surfaces: _, ...plain } = solid
  const half: Space.Mesh = { ...plain, triangles: Uint32Array.from(kept) }
  return { half, section: Space.extrude({ shape: outline, depth: 0.0004 }) }
}
// The cut needs the actual triangles, so build the same wall as a mesh.
const { half, section } = cut(Result.getOrThrow(Space.thicken(Space.loft(original.geometry), original.wall)))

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

const plastic = { color: "#d9d3c7", roughness: 0.42 }
const lip = { color: "#e8603c", roughness: 0.5 }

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
    // From a little below, to see into the open base and along the lip.
    const below = { position: [2 * Math.cos(turn), -0.55, 2 * Math.sin(turn)] as const, height: 1.45 }
    return h.group
      .row({ gap: 16, padding: 24 })
      .style({ fill: "#14171d" })
      .geometry({ width: "fill", height: "fill" })
      .children(
        stage(h, `As modeled: wall ${original.wall.thickness}`, below, [
          original.part.material(plastic).materials({ Lip: lip }),
        ]),
        stage(h, `Revised: broader, wall ${revised.wall.thickness}`, below, [
          revised.part.material(plastic).materials({ Lip: lip }),
        ]),
        // Facing the cut.
        stage(h, "Section through its middle", { position: [0.6 * Math.cos(turn), 0.3, -2], height: 1.6 }, [
          g.mesh(half).material(plastic),
          g.mesh(section).material(lip),
        ]),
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
