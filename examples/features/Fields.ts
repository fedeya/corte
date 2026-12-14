import { Assets, Film, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

// One seeded field, written once, drives the roughness of a steel plate in the
// first shot and the shimmer of hot air in the second. Each program combines
// two scales of it at coordinates of its own.
const hash = Space.wgsl(`fn hash(cell: vec3i, seed: u32) -> f32 {
  // Integer arithmetic gives the same value on every GPU.
  let h = bitcast<vec3u>(cell) * vec3u(1597334673u, 3812015801u, 2798796415u);
  return f32(((h.x ^ h.y ^ h.z ^ (seed * 2654435769u)) * 747796405u) >> 8u) / 16777216.0;
}`)
// Value noise from 0 to 1, smooth across lattice cells one unit wide.
const noise = Space.wgsl(
  `fn noise(p: vec3f, seed: u32) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  let x00 = mix(hash(i, seed), hash(i + vec3i(1, 0, 0), seed), s.x);
  let x10 = mix(hash(i + vec3i(0, 1, 0), seed), hash(i + vec3i(1, 1, 0), seed), s.x);
  let x01 = mix(hash(i + vec3i(0, 0, 1), seed), hash(i + vec3i(1, 0, 1), seed), s.x);
  let x11 = mix(hash(i + vec3i(0, 1, 1), seed), hash(i + vec3i(1, 1, 1), seed), s.x);
  return mix(mix(x00, x10, s.y), mix(x01, x11, s.y), s.z);
}`,
  { uses: { hash } },
)
const seed = 7

// Wide patches follow the plate in world space. Fine grain follows its UVs.
const Steel = Space.shader("Steel", {
  params: Schema.Struct({ seed: Schema.Int, patches: Schema.Finite, grain: Schema.Finite }),
  uses: { noise },
  surface: `
    let s = u32(params.seed);
    let wide = noise(input.worldPosition * params.patches, s);
    // Procedural detail isn't filtered: fade the grain where a pixel spans a cell,
    // or it swims as the camera moves.
    let cells = input.uv * params.grain;
    let blur = smoothstep(0.35, 0.9, max(length(dpdx(cells)), length(dpdy(cells))));
    let fine = mix(noise(vec3f(cells, 0.5), s + 1u), 0.5, blur);
    let field = 0.7 * wide + 0.3 * fine;
    surface.roughness = mix(0.06, 0.78, smoothstep(0.25, 0.75, field));`,
})

// The same field, drifting up with time, bends the picture behind it.
// Distant surfaces shimmer most.
const Heat = Space.post("Heat", {
  params: Schema.Struct({ seed: Schema.Int, time: Schema.Finite, amount: Schema.Finite }),
  uses: { noise },
  wgsl: `
    let uv = input.screenUV;
    let s = u32(params.seed);
    let rise = vec2f(0.0, params.time * 0.9);
    let wide = noise(vec3f(uv * vec2f(7.0, 19.0) + rise, params.time * 0.6), s);
    let fine = noise(vec3f(uv * vec2f(23.0, 61.0) + 2.0 * rise, params.time * 1.3), s + 1u);
    let z = depthAt(uv);
    let far = select(1.0, smoothstep(12.0, 60.0, z.distance), z.hit);
    let bend = (0.7 * wide + 0.3 * fine - 0.5) * params.amount * far;
    pixel = colorAt(uv + vec2f(bend, 0.35 * bend));`,
})

const Plate = Space.view({
  name: "Plate",
  props: Schema.Struct({ field: Schema.Boolean }),
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const sweep = -4.6 + 2.3 * t
    return h.world
      .camera({
        position: [0.9 - 0.25 * t, 3.3, 6.4],
        target: [0, 0.2, 0],
        projection: { kind: "perspective", fov: 38 },
      })
      .environment({
        light: { direction: [-0.4, 1, 0.5], ambient: 0.05, shadow: { softness: 0.03 } },
        sky: { kind: "gradient", zenith: "#1d2a40", horizon: "#cfd8e6", ground: "#0b0d12" },
        tone: "agx",
      })
      .children(
        h.box
          .geometry({ width: 9, height: 0.12, depth: 5.4 })
          .material({ color: "#b9bec7", metalness: 1, roughness: 0.4 })
          .material(h.props.field ? Steel.with({ seed, patches: 0.9, grain: 36 }) : { shader: null }),
        h.sphere
          .geometry({ radius: 0.9 })
          .position([1.6, 0.96, -0.6])
          .material({ color: "#b9bec7", metalness: 1, roughness: 0.4 })
          .material(h.props.field ? Steel.with({ seed, patches: 2.4, grain: 40 }) : { shader: null }),
        h.pointLight.position([sweep, 1.4, 1.2]).style({ color: "#fff2dc", intensity: 40, range: 12 }),
        h.pointLight.position([-sweep, 2.2, -2.4]).style({ color: "#9fc4ff", intensity: 18, range: 12 }),
      )
  },
})

const Road = Space.view({
  name: "Road",
  props: Schema.Struct({ field: Schema.Boolean }),
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const posts = Array.from({ length: 14 }, (_, i) => i)
    return h.world
      .camera({ position: [0, 1.1, 6 - 0.6 * t], target: [0, 1.4, -40], projection: { kind: "perspective", fov: 34 } })
      .environment({
        background: "#f1c58f",
        light: { direction: [0.3, 0.5, -1], ambient: 0.35 },
        fog: { near: 20, far: 90, color: "#f1c58f" },
        tone: "agx",
      })
      .post(h.props.field ? Heat.with({ seed, time: t, amount: 0.007 }) : undefined)
      .children(
        h.box
          .geometry({ width: 7, height: 0.1, depth: 140 })
          .position([0, -0.05, -60])
          .material({ color: "#2a2a2e", roughness: 0.9 }),
        h.box
          .geometry({ width: 0.25, height: 0.02, depth: 140 })
          .position([0, 0.01, -60])
          .material({ color: "#f6e7b0", roughness: 0.6 }),
        ...posts.flatMap((i) =>
          [-1, 1].map((side) =>
            h.box
              .geometry({ width: 0.18, height: 3.4, depth: 0.18 })
              .position([side * 4.2, 1.7, 2 - 9 * i])
              .material({ color: side < 0 ? "#3a2f2a" : "#57301f", roughness: 0.7 }),
          ),
        ),
        h.box
          .geometry({ width: 60, height: 9, depth: 1 })
          .position([0, 4.5, -120])
          .material({ color: "#8f6a52", roughness: 1 }),
      )
  },
})

const caption = (h: Video.H, text: string) =>
  h.label
    .geometry({ at: { x: 96, y: 960 }, width: 1400 })
    .style({ fontSize: 34, fill: "#f4f1ea" })
    .children(text)

export const film = Film.make({
  video: { width: 1920, height: 1080, fps: 24 },
  // --input '{"field":false}' drops both programs to measure what the field costs.
  props: Schema.Struct({ field: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))) }),
  defaultFont: Assets.font("Inter", new URL("../hello-video/assets/Inter-SemiBold.otf", import.meta.url)),
  timeline: ({ field }) =>
    Effect.gen(function* () {
      const Steelwork = Video.view({
        name: "Steelwork",
        view: (h) =>
          h.group
            .geometry({ width: 1920, height: 1080 })
            .children(
              h.space(Plate(h, { props: { field } })).geometry({ width: 1920, height: 1080 }),
              caption(h, "noise( ) → surface.roughness"),
            ),
      })
      const Mirage = Video.view({
        name: "Mirage",
        view: (h) =>
          h.group
            .geometry({ width: 1920, height: 1080 })
            .children(
              h.space(Road(h, { props: { field } })).geometry({ width: 1920, height: 1080 }),
              caption(h, "noise( ) → Space.post displacement"),
            ),
      })
      yield* Film.shot(Steelwork, { length: "4 seconds" })
      yield* Film.shot(Mirage, { length: "4 seconds" })
    }),
})
export default Film.entry(film)
