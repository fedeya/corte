import { Film, Space, Video } from "corte-video"
import { Schema } from "effect"
import { many, regular } from "./art.ts"
import { pontoon } from "./Car.ts"
import { performance } from "./Fingering.ts"
import { palmSections } from "./Hands.ts"

// A revision study of the lofted surfaces. Each panel shows a section-built mesh as it is and
// revised by one argument: the coupe's front fender broadened, the left wrist rolled, and a bottle
// whose square base rounds into its neck. A checker shows how the texture runs over each surface,
// and a lamp circles them so the highlight crosses every seam.

const g = Space.tags
const Checker = Space.shader("Checker", {
  params: Schema.Struct({ round: Schema.Finite, along: Schema.Finite }),
  surface: Space.wgsl`
    let cell = floor(input.uv.x * params.round) + floor(input.uv.y * params.along);
    let odd = step(0.5, fract(cell * 0.5));
    surface.color = mix(vec3f(0.92, 0.9, 0.84), vec3f(0.08, 0.1, 0.14), odd);`,
})
const finish = { color: "#ffffff", roughness: 0.22, metalness: 0.1 }

const fenders = [pontoon(1), pontoon(1, 0.3)]

// The left hand on the take's tenth frame, rolled as played and with half a radian more roll,
// each centered on its own palm.
const pose = performance(10, false).left
const palms = [pose.roll * 0.036, pose.roll * 0.036 + 0.5].map((roll) => {
  const sections = palmSections(pose, false, roll)
  const middle = sections[4]?.[0] ?? [0, 0, 0]
  return sections.map((section) =>
    section.map(([x, y, z]) => [x - middle[0] + 0.39, y - middle[1], z - middle[2]] as const),
  )
})

// A bottle 1.7 tall: square at its base, rounding into a round neck. Each section repeats the
// points at the square's corners, so they stay sharp; on the round neck the repeats don't show.
const round = 48 // a multiple of 8, so a point lands on each corner
const bottleSection = (height: number, width: number, squareness: number) =>
  many(round, (i) => {
    const angle = (i / round) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const square = 1 / Math.max(Math.abs(x), Math.abs(z))
    const reach = width * (1 + (square - 1) * squareness)
    return [x * reach, height, z * reach] as const
  }).flatMap((point, i) => (i % (round / 4) === round / 8 ? [point, point] : [point]))
const bottle = Space.loft({
  sections: [
    bottleSection(0, 0.4, 1),
    bottleSection(0.9, 0.4, 1),
    bottleSection(1.15, 0.33, 0.5),
    bottleSection(1.35, 0.16, 0),
    bottleSection(1.7, 0.13, 0),
  ],
  repeat: [8, 6],
})

/** A world of `parts` seen from `camera`, lit by a lamp that circles them once over the shot. */
const stage = (
  h: Video.H,
  turn: number,
  camera: { readonly position: Space.Vec3; readonly target: Space.Vec3; readonly height: number },
  parts: ReadonlyArray<Space.Content>,
) => {
  const angle = turn * Math.PI * 2
  return h
    .space(
      g.world
        .camera({
          position: camera.position,
          target: camera.target,
          projection: { kind: "orthographic", height: camera.height },
        })
        .environment({ background: "#20242c", light: { direction: [-0.4, 1, 0.6], ambient: 0.18 } })
        .children(
          ...parts,
          g.pointLight
            .position([
              camera.target[0] + 3 * Math.cos(angle),
              camera.target[1] + 2.4,
              camera.target[2] + 3 * Math.sin(angle),
            ])
            .style({ color: "#fff3e0", intensity: 6, range: 9 }),
        ),
    )
    .geometry({ width: "fill", height: "fill" })
}

const Panel = (h: Video.H, title: string, world: Video.Content) =>
  h.group
    .column({ gap: 8 })
    .geometry({ width: "fill", height: "fill" })
    .children(h.label.style({ fontSize: 22, fill: "#e8e4da" }).children(title), world)

const Study = Video.view({
  name: "LoftStudy",
  reads: { time: Video.Time },
  view: (h) => {
    const turn = h.reads.time.age / 4
    return h.group
      .row({ gap: 16, padding: 24 })
      .style({ fill: "#14171d" })
      .geometry({ width: "fill", height: "fill" })
      .children(
        Panel(
          h,
          "Fender: as built, front widened 0.3",
          stage(
            h,
            turn,
            { position: [6.5, 6, 0], target: [0.75, 0.5, 0], height: 5.4 },
            fenders.map((mesh, index) =>
              g
                .mesh(mesh)
                .position([index * 1.5, 0, 0])
                .material(finish)
                .material(Checker.with({ round: 12, along: 16 })),
            ),
          ),
        ),
        Panel(
          h,
          "Palm: as played, wrist rolled +0.5",
          stage(
            h,
            turn,
            { position: [0, 2.2, -3], target: [0, 0, 0.15], height: 2.2 },
            palms.map((sections, index) =>
              g.loft
                .geometry({ sections, repeat: [12, 8] })
                .position([0.525 - index * 1.05, 0, 0])
                .material(finish)
                .material(Checker.with({ round: 1, along: 1 })),
            ),
          ),
        ),
        Panel(
          h,
          "Bottle: square base to round neck",
          stage(h, turn, { position: [2.6, 1.6, 3.4], target: [0, 0.8, 0], height: 2.3 }, [
            g
              .mesh(bottle)
              .material(finish)
              .material(Checker.with({ round: 1, along: 1 })),
          ]),
        ),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 720, fps: 30 },
    defaultFont: regular,
    timeline: () => Film.shot(Study, { length: "4 seconds" }),
  }),
)
