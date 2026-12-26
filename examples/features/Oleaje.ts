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

// Where the camera aims the pointer, in the picture: a slow sweep across the water, right to left.
export const aim = (seconds: number) => ({ x: 860 - 190 * seconds, y: 282 + 24 * Math.sin(2.2 * seconds) })

const tags = Space.tags

const Boat = tags.group(
  tags.mesh(models.block).position([0, 0.12, 0]).scale([0.55, 0.26, 1.3]).material({ color: hull, roughness: 0.5 }),
  tags.mesh(models.block).position([0, 0.36, -0.15]).scale([0.4, 0.26, 0.45]).material({ color: foam, roughness: 0.6 }),
  tags.mesh(models.post).position([0, 0.75, 0.15]).scale([0.04, 1, 0.04]).material({ color: "#3B2F2A" }),
)

const Buoy = tags.group(
  tags.mesh(models.post).position([0, 0.2, 0]).scale([0.22, 0.5, 0.22]).material({ color: hull, roughness: 0.4 }),
  tags.mesh(models.post).position([0, 0.5, 0]).scale([0.16, 0.12, 0.16]).material({ color: foam, roughness: 0.4 }),
)

// Everything on the water at a moment, and where the pointer lands: the 3D view draws it, and the
// picture over it labels what the pointer is on.
export const sea = (seconds: number) => {
  // The water, as the renderer draws it: bent by the swell, and the whole sea turning.
  const water = tags.group
    .key("sea")
    .rotation([0, 9 * seconds, 0])
    .children(
      tags.plane
        .key("water")
        .geometry({ width: 36, height: 36, resolution })
        .rotation([-90, 0, 0])
        .deform(Swell.with({ seconds }))
        .material({ color: deep, roughness: 0.18 }),
    )
  // The same parts, asked where they are: what a line straight down from above a point meets.
  const surfaces = Result.getOrThrow(Space.hittable(water))
  const below = (x: number, z: number) =>
    Option.getOrThrow(Space.hit(surfaces, { origin: [x, 10, z], direction: [0, -1, 0] }))
  // The boat runs a circle; its bow faces the water a little ahead, its deck the water's normal.
  const heading = 0.45 * seconds
  const keel = below(3 * Math.cos(heading), 3 * Math.sin(heading) - 0.5)
  const bow = below(3 * Math.cos(heading + 0.12), 3 * Math.sin(heading + 0.12) - 0.5)
  const boat = tags.group.key("boat").position(keel.point).target(bow.point).up(keel.normal).children(Boat)
  const buoys = tags.instances
    .key("buoys")
    .placements(
      [
        [-4.2, 2.2],
        [-2.7, 2.4],
        [3.6, 3.6],
      ].map(([x = 0, z = 0]) => {
        const hit = below(x, z)
        return { position: hit.point, rotation: Space.along(hit.normal) }
      }),
    )
    .children(Buoy)
  // The pointer: where the camera's ray through the aimed point of the picture first meets the
  // water, the boat or a buoy.
  const all = Result.getOrThrow(Space.hittable([water, boat, buoys]))
  const pointer = Space.hit(all, Space.ray(camera, picture, aim(seconds)))
  return { parts: [water, boat, buoys], pointer }
}

const Sea = Space.view({
  name: "Sea",
  reads: { time: Video.Time },
  view: (h) => {
    const { parts, pointer } = sea(h.reads.time.age)
    return h.world
      .camera(camera)
      .environment({
        light: { direction: [-0.5, 0.9, 0.4], ambient: 0.12, sky: "#BFD9E6", ground: deep, shadow: true },
        background: "#CFE3EA",
        fog: { color: "#CFE3EA", near: 8, far: 24 },
        tone: "agx",
      })
      .children(
        parts,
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
    const seconds = h.reads.time.age
    const at = aim(seconds)
    // What the pointer is on, by the key of the part it met.
    const on = Option.match(sea(seconds).pointer, {
      onNone: () => "sky",
      onSome: (hit) =>
        hit.keys.includes("boat") ? "boat" : hit.keys.includes("buoys") ? `buoy ${hit.rows[0]?.index}` : "water",
    })
    return h.group(
      h.space(Sea(h, {})).geometry({ at: { x: 0, y: 0 }, width: picture.width, height: picture.height }),
      // Where the pointer was aimed, over the picture: the disc it lands on sits in its middle.
      h.ellipse
        .geometry({ at, anchor: "center", width: 34, height: 34 })
        .style({ stroke: { paint: "#1B1B1B", width: 2 } }),
      h.label
        .geometry({ at: { x: at.x + 24, y: at.y - 30 } })
        .style({ fontSize: 18, fill: "#1B1B1B" })
        .children(on),
    )
  },
})

export default Film.entry(Film.make({ video, timeline: () => Film.shot(Shot, Effect.void, { length: "4 seconds" }) }))
