// A murmuration of a million starlings over a field of grass, both worked out on the GPU at each
// frame from the time and a seed: the flock as a cloud of points, the grass as instanced blades
// a wind bends, lit by a low sun that throws their shadows. Nothing is read back, and no frame
// builds a number for each bird or each blade in JavaScript.
import { Animation, Film, Space, Video } from "corte-video"
import { Schema } from "effect"

const { sin, cos } = Math

// Each bird sits on a ribbon that folds through the sky: where along it from its index, how far
// across it from the seed, and the ribbon moves with time. Its color darkens where the flock is
// thick, as starlings do against the light.
const Flock = Space.compute("Flock", {
  params: Schema.Struct({ time: Schema.Finite, seed: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-9, 1.5, -9], high: [9, 8.5, 9] } },
    color: { size: 3, bounds: { low: [0, 0, 0], high: [0.05, 0.05, 0.05] } },
  },
  wgsl: `
    let seed = u32(params.seed);
    let u = random(input.index, seed);
    let spin = random(input.index, seed + 1u) * 6.2831853;
    let reach = sqrt(random(input.index, seed + 2u));
    let t = params.time * 0.35;
    let along = u * 6.2831853;
    let center = vec3f(
      5.5 * sin(along + t) + 1.2 * sin(3.0 * along - 2.0 * t),
      5.0 + 1.6 * sin(2.0 * along + 1.3 * t),
      4.0 * cos(along + 0.7 * t) * cos(t * 0.5));
    let thickness = 0.15 + 0.75 * (0.5 + 0.5 * sin(along * 2.0 + t * 1.7));
    let offset = vec3f(cos(spin), sin(spin), cos(spin * 1.7)) * thickness * reach;
    output.position = clamp(center + offset, vec3f(-9.0, 1.5, -9.0), vec3f(9.0, 8.5, 9.0));
    output.color = vec3f(0.004 + 0.03 * reach * thickness);`,
})

// The grass: each blade's foot is fixed, and the wind is a gust that rolls across the field. The
// blades are columns, a blade an element, which the GPU places the copies from.
const side = 160
const home = new Float32Array(side * side * 2)
const blades = {
  position: new Float32Array(side * side * 3),
  rotation: new Float32Array(side * side * 3),
  scale: new Float32Array(side * side),
}
for (let i = 0; i < side * side; i++) {
  const x = ((i % side) + Animation.random(31, i, 0)) / side
  const z = (Math.floor(i / side) + Animation.random(31, i, 1)) / side
  home.set([x * 16 - 8, z * 16 - 8], i * 2)
  blades.position.set([x * 16 - 8, 0.2, z * 16 - 8], i * 3)
  blades.rotation.set([0, Animation.random(31, i, 2) * 180, 0], i * 3)
  blades.scale[i] = 0.7 + 0.6 * Animation.random(31, i, 3)
}
const Wind = Space.compute("Wind", {
  params: Schema.Struct({ time: Schema.Finite }),
  attributes: { home: { size: 2 } },
  outputs: { bend: { size: 2, bounds: { low: [-0.2, -0.2], high: [0.2, 0.2] } } },
  wgsl: `
    let gust = sin(attributes.home.x * 0.6 - params.time * 2.2) * 0.5 + 0.5;
    let flutter = sin(attributes.home.y * 3.0 + params.time * 7.0) * 0.25;
    output.bend = vec2f(0.17 * gust + 0.03 * flutter, 0.04 * flutter);`,
})
// A blade bends more the higher up it goes: its tip moves by `bend`, its foot stays put.
const Sway = Space.shader("Sway", {
  params: Schema.Struct({}),
  attributes: { bend: { step: "instance", size: 2 } },
  vertex: {
    maxDisplacement: () => 0.2,
    wgsl: `
      let up = clamp(vertex.position.y / 0.4 + 0.5, 0.0, 1.0);
      vertex.position.x += attributes.bend.x * up * up;
      vertex.position.z += attributes.bend.y * up * up;`,
  },
})

const Field = Space.view({
  name: "Field",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const flock = Flock.with({ time: t, seed: 11 }, { count: 1_000_000 })
    const { bend } = Wind.with({ time: t }, { home })
    const orbit = 0.08 * t - 0.4
    return h.world
      .camera({
        position: [12 * sin(orbit), 2.4, 12 * cos(orbit)],
        target: [0, 3.4, 0],
        projection: { kind: "perspective", fov: 50 },
      })
      .environment({
        sky: { kind: "gradient", zenith: "#3B5D8A", horizon: "#F2A35E", ground: "#2E3A1E", shown: true },
        light: { direction: [-1, 0.22, -0.35], color: "#FFC58A", ambient: 0.2, shadow: { softness: 0.05 } },
        tone: "agx",
        exposure: 0.3,
      })
      .children(
        h.plane
          .geometry({ width: 20, height: 20 })
          .rotation([-90, 0, 0])
          .material({ color: "#3C4A22", roughness: 0.9 }),
        h.instances
          .placements(blades)
          .children(
            h.plane
              .geometry({ width: 0.035, height: 0.4 })
              .material({ color: "#5E7A2C", roughness: 0.7, doubleSided: true })
              .material(Sway.with({}, { bend })),
          ),
        h.points
          .geometry({ positions: flock.position, colors: flock.color, diameter: 0.014 })
          .material({ unlit: true }),
      )
  },
})

const Shot = Video.view({ name: "Murmuration", view: (h) => h.space(Field(h, {})) })

export default Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () => Film.shot(Shot, { length: "6 seconds" }),
}).pipe(Film.entry)
