// A meadow at the edge of a wood in a gusty evening wind: two hundred thousand blades of grass,
// thirty thousand flowers and fifteen hundred trees, every one of them leaning as each gust rolls
// over it. Where each stands, how it's turned, how big it grows and how the wind bends it are
// worked out on the GPU at each frame from its index, the time and a seed, and the GPU places the
// copies from them: no frame builds a row for a blade in JavaScript, and nothing is read back.
// Each flower and each tree also chooses on the GPU how much of itself to draw: the ones near the
// camera in full, the far ones as a few triangles that look the same from there.
import { Film, Space, Video } from "corte-video"
import { Schema } from "effect"

const { sin } = Math

// Shared by every plant: where on a square as many copies across as fit `width` units a copy
// stands, shaken off its grid cell, and how far a gust that rolls in from the west leans it there.
const plant = `
  let side = u32(ceil(sqrt(f32(input.count))));
  let cell = vec2f(f32(input.index % side), f32(input.index / side));
  let jitter = vec2f(random(input.index, seed), random(input.index, seed + 1u));
  let at = ((cell + jitter) / f32(side) - 0.5) * params.width;
  let gust = 0.5 + 0.5 * sin(at.x * 0.25 + at.y * 0.08 - params.time * 1.6);
  let flutter = sin(at.y * 1.7 + params.time * 6.0 + random(input.index, seed + 2u) * 6.2831853);
  let lean = params.lean * (gust * gust + 0.15 * flutter);
`
const Params = Schema.Struct({ time: Schema.Finite, width: Schema.Finite, lean: Schema.Finite, seed: Schema.Finite })
const area = (width: number) => ({ low: [-width / 2, 0, -width / 2], high: [width / 2, 0, width / 2] })

// Grass and flowers: a blade or a stem stands where it grows, turned its own way, and leans east
// with the wind, round its foot. A flower's head takes a color of its own.
const Meadow = Space.compute("Meadow", {
  params: Params,
  outputs: {
    position: { size: 3, bounds: ({ width }) => area(width) },
    rotation: { size: 3 },
    scale: { size: 1, bounds: { low: [0.5], high: [1.5] } },
    tint: { size: 3 },
  },
  wgsl: `
    let seed = u32(params.seed);
    ${plant}
    output.position = vec3f(at.x, 0.0, at.y);
    output.rotation = vec3f(0.0, random(input.index, seed + 3u) * 360.0, -lean);
    output.scale = 0.5 + random(input.index, seed + 4u);
    let hue = random(input.index, seed + 5u);
    let yellow = vec3f(1.0, 0.85, 0.2);
    let white = vec3f(0.95, 0.95, 1.0);
    let violet = vec3f(0.75, 0.25, 0.9);
    output.tint = select(select(yellow, white, hue > 0.4), violet, hue > 0.75);`,
})

// Only the petals use the color. Each stem keeps its own material in the same batch.
const Petals = Space.shader("Petals", {
  params: Schema.Struct({}),
  attributes: { color: { step: "instance", size: 3 } },
  surface: "surface.color *= attributes.color;",
})

// Trees, in a wood on the north side: a trunk leans little, from its foot.
const Wood = Space.compute("Wood", {
  params: Params,
  outputs: {
    position: { size: 3, bounds: ({ width }) => ({ low: [-width / 2, 0, -width / 2], high: [width / 2, 0, -4] }) },
    rotation: { size: 3 },
    scale: { size: 3, bounds: { low: [0.6, 0.6, 0.6], high: [1.3, 1.8, 1.3] } },
    tint: { size: 3 },
  },
  wgsl: `
    let seed = u32(params.seed);
    ${plant}
    // Squeeze the square into the strip north of the meadow.
    output.position = vec3f(at.x, 0.0, -4.0 - (at.y / params.width + 0.5) * (params.width / 2.0 - 4.0));
    output.rotation = vec3f(0.0, random(input.index, seed + 3u) * 360.0, -lean);
    let size = 0.6 + 0.7 * random(input.index, seed + 4u);
    output.scale = vec3f(size, size * (1.0 + 0.4 * random(input.index, seed + 6u)), size);
    let shade = random(input.index, seed + 5u);
    output.tint = vec3f(0.7 + 0.4 * shade, 0.8 + 0.3 * shade, 0.6 + 0.2 * (1.0 - shade));`,
})

const Glade = Space.view({
  name: "Glade",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time.age
    const width = 60
    const grass = Meadow.with({ time, width, lean: 28, seed: 3 }, { count: 200_000 })
    const { tint: color, ...flowers } = Meadow.with({ time, width, lean: 22, seed: 9 }, { count: 30_000 })
    const trees = Wood.with({ time, width, lean: 4, seed: 17 }, { count: 1500 })
    const head = (ball: typeof h.sphere) =>
      ball
        .position([0, 0.62, 0])
        .scale(0.045)
        .material({ color: "#FFFFFF", roughness: 0.5 })
        .material(Petals.with({}, { color }))
    // A slow walk along the meadow, looking toward the wood.
    const walk = time * 0.9 - 4
    return h.world
      .camera({
        position: [walk, 1.4, 9 + 0.6 * sin(time * 0.4)],
        target: [walk * 0.6 + 2, 1.6, -6],
        projection: { kind: "perspective", fov: 48 },
      })
      .environment({
        sky: { kind: "gradient", zenith: "#2F4F7F", horizon: "#F5B26B", ground: "#2A3318", shown: true },
        light: { direction: [-1, 0.35, -0.6], color: "#FFC891", ambient: 0.25, shadow: { softness: 0.04 } },
        fog: { color: "#E7A86A", near: 12, far: 70 },
        tone: "agx",
        exposure: 0.25,
      })
      .children(
        h.plane
          .geometry({ width: 80, height: 80 })
          .rotation([-90, 0, 0])
          .material({ color: "#3B4A1F", roughness: 0.95 }),
        h.instances
          .placements({ position: grass.position, rotation: grass.rotation, scale: grass.scale })
          .children(
            h.plane
              .geometry({ width: 0.03, height: 0.45 })
              .position([0, 0.22, 0])
              .material({ color: "#6B8A2E", roughness: 0.7, doubleSided: true }),
          ),
        h.instances.placements(flowers).children(
          // Near, a stem and a round head; far, where a head is a few pixels, a head of a few faces.
          h.detail.levels([
            {
              pictureHeight: 8,
              children: h.group.children(
                h.cylinder.position([0, 0.3, 0]).scale([0.012, 0.6, 0.012]).material({ color: "#4F6B22" }),
                head(h.sphere),
              ),
            },
            { children: head(h.sphere.geometry({ segments: 6, rings: 4 })) },
          ]),
        ),
        h.instances.placements(trees).children(
          // A trunk and two crowns near; one rough crown where a tree is a dab of green.
          h.detail.levels([
            {
              pictureHeight: 20,
              children: h.group.children(
                h.cylinder
                  .position([0, 1.2, 0])
                  .scale([0.22, 2.4, 0.22])
                  .material({ color: "#4A3524", roughness: 0.9 }),
                h.sphere.position([0, 3.1, 0]).scale([1.6, 2.2, 1.6]).material({ color: "#3E5C22", roughness: 0.8 }),
                h.sphere
                  .position([0.4, 3.9, 0.2])
                  .scale([1.0, 1.3, 1.0])
                  .material({ color: "#4D6E28", roughness: 0.8 }),
              ),
            },
            {
              children: h.sphere
                .geometry({ segments: 8, rings: 5 })
                .position([0, 3.1, 0])
                .scale([1.6, 2.6, 1.6])
                .material({ color: "#3E5C22", roughness: 0.8 }),
            },
          ]),
        ),
      )
  },
})

const Shot = Video.view({ name: "Evening wind", view: (h) => h.space(Glade(h, {})) })

export default Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () => Film.shot(Shot, { length: "8 seconds" }),
}).pipe(Film.entry)
