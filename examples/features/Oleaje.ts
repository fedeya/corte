import { Deform, Film, Space, Video } from "corte-video"
import { Effect, Option, Result, Schema } from "effect"

// A swell under a turning sky of sea: the water bends with a field and the whole sea turns, and
// a boat, three buoys and a pointer ride it where it is at each frame. Nothing here measures the
// waves by hand: each rider asks the surface the renderer draws where it meets a line straight
// down, and which way it faces there. The pointer is the camera's ray through a moving point of
// the picture, drawn on the water where it lands and over the picture where it was aimed.

const video = { width: 960, height: 540, fps: 24 }
const picture = { x: 0, y: 0, width: video.width, height: video.height }
const camera: Space.Camera = {
  position: [0, 4.6, 9.5],
  target: [0, 0, 0.6],
  projection: { kind: "perspective", fov: 42 },
}
const deep = "#0E3A4C"
const foam = "#F4EBDD"
const hull = "#D9532C"

// How high the water stands over each point of the sea's own plane, at a moment.
const Swell = Deform.field("Swell", {
  params: Schema.Struct({ seconds: Schema.Finite }),
  map: ([x, y, z], { seconds: t }) => [
    x,
    y,
    z +
      0.32 * Math.sin(0.8 * x + 1.5 * t) +
      0.2 * Math.sin(0.9 * y - 1.1 * t) +
      0.09 * Math.sin(1.9 * (x + y) + 2.3 * t),
  ],
})
const resolution = Deform.Resolution.make({ columns: 120, rows: 120 })

const models = { block: Space.box({ radius: 0.05 }), post: Space.cylinder({ segments: 20 }) }

// Where the camera aims the pointer, in the picture: a slow figure across the water.
export const aim = (seconds: number) => ({
  x: picture.width / 2 + 280 * Math.sin(0.8 * seconds),
  y: 330 + 60 * Math.sin(1.6 * seconds),
})

const Boat = (h: Space.H) =>
  h.group(
    h.mesh(models.block).position([0, 0.12, 0]).scale([0.55, 0.26, 1.3]).material({ color: hull, roughness: 0.5 }),
    h.mesh(models.block).position([0, 0.36, -0.15]).scale([0.4, 0.26, 0.45]).material({ color: foam, roughness: 0.6 }),
    h.mesh(models.post).position([0, 0.75, 0.15]).scale([0.04, 1, 0.04]).material({ color: "#3B2F2A" }),
  )

const Buoy = (h: Space.H) =>
  h.group(
    h.mesh(models.post).position([0, 0.2, 0]).scale([0.22, 0.5, 0.22]).material({ color: hull, roughness: 0.4 }),
    h.mesh(models.post).position([0, 0.5, 0]).scale([0.16, 0.12, 0.16]).material({ color: foam, roughness: 0.4 }),
  )

const Sea = Space.view({
  name: "Sea",
  reads: { time: Video.Time },
  view: (h) => {
    const seconds = h.reads.time.age
    // The water, as the renderer draws it: bent by the swell, and the whole sea turning.
    const water = h.group
      .key("sea")
      .rotation([0, 9 * seconds, 0])
      .children(
        h.plane
          .key("water")
          .geometry({ width: 36, height: 36, resolution })
          .rotation([-90, 0, 0])
          .deform(Swell.with({ seconds }))
          .material({ color: deep, roughness: 0.18 }),
      )
    // The same parts, asked where they are: what a line straight down from above a point meets.
    const surfaces = Result.getOrThrow(Space.surfaces(water))
    const below = (x: number, z: number) =>
      Option.getOrThrow(Space.hit(surfaces, { origin: [x, 10, z], direction: [0, -1, 0] }))
    // The boat runs a circle; its bow faces the water a little ahead, its deck the water's normal.
    const heading = 0.45 * seconds
    const keel = below(3 * Math.cos(heading), 3 * Math.sin(heading) - 0.5)
    const bow = below(3 * Math.cos(heading + 0.12), 3 * Math.sin(heading + 0.12) - 0.5)
    const buoys = [
      [-4.2, 2.2],
      [-2.2, 4.4],
      [3.6, 3.6],
    ].map(([x = 0, z = 0]) => {
      const hit = below(x, z)
      return { position: hit.point, rotation: Space.along(hit.normal) }
    })
    // The pointer: where the camera's ray through the aimed point of the picture lands.
    const pointer = Space.hit(surfaces, Space.ray(camera, picture, aim(seconds)))
    return h.world
      .camera(camera)
      .environment({
        light: { direction: [-0.5, 0.9, 0.4], ambient: 0.12, sky: "#BFD9E6", ground: deep, shadow: true },
        background: "#CFE3EA",
        fog: { color: "#CFE3EA", near: 8, far: 24 },
        tone: "agx",
      })
      .children(
        water,
        h.group.key("boat").position(keel.point).target(bow.point).up(keel.normal).children(Boat(h)),
        h.instances.key("buoys").placements(buoys).children(Buoy(h)),
        Option.match(pointer, {
          onNone: () => null,
          onSome: (hit) =>
            h
              .mesh(models.post)
              .key("pointer")
              .position(hit.point)
              .rotation(Space.along(hit.normal))
              .scale([0.32, 0.03, 0.32])
              .material({ color: "#FFE14D", emission: 1.5, unlit: true }),
        }),
      )
  },
})

const Shot = Video.view({
  name: "Shot",
  reads: { time: Video.Time },
  view: (h) => {
    const at = aim(h.reads.time.age)
    return h.group(
      h.space(Sea(h, {})).geometry({ at: { x: 0, y: 0 }, width: picture.width, height: picture.height }),
      // Where the pointer was aimed, over the picture: the disc on the water sits in its middle.
      h.ellipse
        .geometry({ at, anchor: "center", width: 34, height: 34 })
        .style({ stroke: { paint: "#1B1B1B", width: 2 } }),
    )
  },
})

export default Film.entry(Film.make({ video, timeline: () => Film.shot(Shot, Effect.void, { length: "4 seconds" }) }))
