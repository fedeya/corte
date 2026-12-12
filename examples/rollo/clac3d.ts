import { Space, type Video } from "corte-video"
import { color } from "./look.ts"

// Clac in three dimensions: a clapperboard is a box, so it takes one. The slate is a rounded box
// with its drawn face on the front, the clap sticks are striped boxes, the limbs rubber hoses,
// and the gloves and shoes balls of white. Toon-shaded with an inked outline, so it is the same
// cartoon, only now it has a back.

export const Clac3D = Space.make("Clac3D", {
  meshes: {
    slate: Space.box({ width: 3.3, height: 2.6, depth: 0.7, radius: 0.14 }),
    face: Space.plane({ width: 3.0, height: 2.3 }),
    stick: Space.box({ width: 3.5, height: 0.48, depth: 0.74, radius: 0.08 }),
    hinge: Space.cylinder({ radius: 0.26, height: 0.84 }),
    limb: Space.cylinder({ radius: 0.17, height: 1, segments: 20 }),
    ball: Space.sphere({ radius: 0.5 }),
    floor: Space.plane({ width: 200, height: 200 }),
  },
  textures: {
    face: Space.image(new URL("./assets/space/face.png", import.meta.url)),
    stick: Space.image(new URL("./assets/space/stick.png", import.meta.url)),
  },
})

type Vec3 = readonly [number, number, number]
type Thing = Space.Content<typeof Clac3D>

const toon = { toon: 3, roughness: 0.6 } as const
const ink = "#1A1816"

/** A hose from `a` to `b`: a cylinder stood between them. */
const hose = (a: Vec3, b: Vec3): Thing => {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = Math.hypot(dx, dy)
  return Clac3D.mesh
    .source("limb")
    .position([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])
    .rotation([0, 0, (-Math.atan2(dx, dy) * 180) / Math.PI])
    .scale([1, length, 1])
    .material({ color: ink, ...toon })
}

/** Clac's things, its feet on the floor at the origin, the clap stick open `jaw` degrees. */
const clacThings = (jaw: number, bob: number): ReadonlyArray<Thing> => {
  const lift = bob * 0.06
  const body: ReadonlyArray<Thing> = [
    Clac3D.mesh
      .source("slate")
      .position([0, 2.95, 0])
      .material({ color: "#2A2824", ...toon }),
    Clac3D.mesh.source("face").position([0, 2.95, 0.36]).material({ texture: "face", unlit: true }),
    Clac3D.mesh.source("stick").position([0.05, 4.5, 0]).material({ texture: "stick", unlit: true }),
    Clac3D.group
      .position([-1.62, 4.74, 0])
      .rotation([0, 0, jaw])
      .children(
        Clac3D.mesh.source("stick").position([1.7, 0.24, 0]).material({ texture: "stick", unlit: true }),
        // The beret rides on the clap stick: it lifts when the jaw opens.
        Clac3D.mesh
          .source("ball")
          .position([1.75, 0.62, 0])
          .rotation([0, 0, -6])
          .scale([2.0, 0.62, 1.8])
          .material({ color: ink, ...toon }),
        Clac3D.mesh
          .source("limb")
          .position([1.8, 1.0, 0])
          .rotation([0, 0, 18])
          .scale([0.5, 0.35, 0.5])
          .material({ color: ink, ...toon }),
      ),
    Clac3D.mesh
      .source("hinge")
      .position([-1.62, 4.74, 0])
      .rotation([90, 0, 0])
      .material({ color: color.paper, ...toon }),
    // Arms akimbo: shoulder to elbow to the glove on the hip.
    hose([-1.6, 3.4, 0], [-2.35, 2.6, 0]),
    hose([-2.35, 2.6, 0], [-1.75, 2.0, 0.1]),
    hose([1.6, 3.4, 0], [2.35, 2.6, 0]),
    hose([2.35, 2.6, 0], [1.75, 2.0, 0.1]),
    Clac3D.mesh
      .source("ball")
      .position([-1.75, 1.95, 0.2])
      .scale([0.85, 0.85, 0.75])
      .material({ color: color.paper, ...toon }),
    Clac3D.mesh
      .source("ball")
      .position([1.75, 1.95, 0.2])
      .scale([0.85, 0.85, 0.75])
      .material({ color: color.paper, ...toon }),
  ]
  return [
    Clac3D.group.position([0, lift, 0]).children(body),
    hose([-0.6, 1.7, 0], [-0.7, 0.35, 0]),
    hose([0.6, 1.7, 0], [0.7, 0.35, 0]),
    Clac3D.mesh
      .source("ball")
      .position([-0.85, 0.3, 0.35])
      .scale([1.25, 0.62, 1.7])
      .material({ color: color.paper, ...toon }),
    Clac3D.mesh
      .source("ball")
      .position([0.85, 0.3, 0.35])
      .scale([1.25, 0.62, 1.7])
      .material({ color: color.paper, ...toon }),
  ]
}

/** The 3D shot: Clac on the boards, the camera going round from the front, where it looks flat. */
export const Clac3DShot = (
  h: Video.H,
  turn: number,
  rise: number,
  jaw: number,
  bob: number,
  /** How much the lens takes in, top to bottom, in degrees: more on a tall frame, to keep Clac's sides. */
  fov = 24,
) => {
  const angle = (turn * Math.PI) / 180
  const radius = 20
  return h.space
    .source(
      Clac3D.world
        .camera({
          position: [Math.sin(angle) * radius, 2.7 + rise, Math.cos(angle) * radius],
          target: [0, 2.9, 0],
          projection: { kind: "perspective", fov },
        })
        .environment({
          light: { direction: [-0.5, 0.9, 0.8], ambient: 0.17, shadow: { softness: 0.08 } },
          background: color.light,
          outline: { color: ink, width: 3.2, depth: 0.02, normal: 0.5 },
        })
        .children(
          Clac3D.mesh.source("floor").rotation([-90, 0, 0]).shadow(false).material({ color: color.mid, toon: 2 }),
          ...clacThings(jaw, bob),
        ),
    )
    .geometry({ width: "fill", height: "fill" })
}
