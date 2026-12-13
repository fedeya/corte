// A portable radio on smoked glass. The dial and its reflection share one clock.
import { Assets, Film, Sound, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

const floor = { rotation: [-90, 0, 0] } satisfies Space.Placement
const mirror = Space.pass("Glass", { mirror: { placements: [floor] } })
const Glass = Space.shader("Glass", {
  params: Schema.Struct({ strength: Schema.Finite }),
  inputs: { room: "passColor", z: "passDepth" },
  surface: `
  let uv = input.screenUV;
  let depth = sample_z(uv);
  let travel = max(0.0, depth.r - input.depth);
  let width = mix(0.003, min(0.006, 0.0012 * travel), depth.a);
  var reflection = vec4f(0.0);
  for (var i = 0; i < 16; i++) {
    let a = f32(i) * 2.399963;
    let offset = vec2f(cos(a) * 0.56, sin(a)) * sqrt(f32(i)/16.0);
    let c = sample_room(uv + offset * width);
    reflection += vec4f(c.rgb * c.a, c.a) / 16.0;
  }
  let halo = exp(-2.2 * length(input.worldPosition.xz * vec2f(0.18,0.22)));
  let backdrop = mix(vec3f(0.011,0.018,0.032),vec3f(0.132,0.26,0.34),1.0-smoothstep(-4.0,0.3,input.worldPosition.z));
  let base = (backdrop + vec3f(0.15,0.16,0.18)*halo) * (1.0 - 0.7*length(uv-0.5));
  surface.color = base * (1.0-reflection.a*params.strength);
  surface.emission = reflection.rgb*params.strength;`,
})
const Grille = Space.shader("Grille", {
  params: Schema.Struct({}),
  surface: `
  let cell = input.localPosition.xz * 18.0;
  let grid = vec2f(cell.x + 0.5*(floor(cell.y) % 2.0),cell.y);
  let q = fract(grid)-0.5;
  let light = smoothstep(-0.22,0.32,dot(q,vec2f(0.6,-0.8)));
  let hole = 1.0-smoothstep(0.295,0.365,length(q));
  surface.color = mix(vec3f(0.012+0.047*light),vec3f(0.001),hole);`,
})
const enamel = { color: "#FF4714", roughness: 0.32, coat: { strength: 0.35, roughness: 0.22 } }
const rubber = { color: "#131C24", roughness: 0.58 }
const silver = { color: "#E9E1CE", metalness: 0.63, roughness: 0.28 }
const led = { color: "#FFE598", emission: 2.2 }
const Stage = Space.view({
  name: "Receiver",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const phase = (t * Math.PI) / 4
    const orbit = 0.52 * Math.sin(phase - 0.86)
    const distance = 9.5 - 0.48 * Math.sin(phase)
    const box = (size: Space.Vec3, position: Space.Vec3, radius: number) =>
      h.box.geometry({ width: size[0], height: size[1], depth: size[2], radius, segments: 7 }).position(position)
    const dial = (x: number, y: number, z: number, radius: number, depth: number) =>
      h.cylinder.geometry({ radius, height: depth, segments: 112 }).position([x, y, z]).rotation([90, 0, 0])
    const station = 0.5 + 0.38 * Math.sin(phase * 2)
    const radio = h
      .group(
        box([3.44, 1.98, 1.12], [0, 1.11, 0], 0.21).material(enamel),
        ...[-1, 1].map((x) => box([0.52, 0.16, 0.74], [x * 1.15, 0.08, 0], 0.06).material(rubber)),
        dial(-0.65, 1.1, 0.555, 0.84, 0.048).material({ color: "#9D2410" }),
        dial(-0.65, 1.1, 0.583, 0.815, 0.06).material(rubber),
        dial(-0.65, 1.1, 0.619, 0.751, 0.018).material({ color: "#46494D", metalness: 0.55, roughness: 0.27 }),
        dial(-0.65, 1.1, 0.635, 0.735, 0.032).material(Grille.with({})),
        box([1.12, 0.355, 0.085], [0.875, 1.61, 0.569], 0.041).material(rubber),
        ...Array.from({ length: 25 }, (_, i) =>
          box([0.009, i % 4 === 0 ? 0.15 : 0.07, 0.008], [0.411 + i * 0.0387, 1.64, 0.616], 0).material({
            color: "#DDD7C3",
          }),
        ),
        box([0.018, 0.25, 0.012], [0.405 + station * 0.95, 1.61, 0.625], 0).material(led),
        box([0.93, 0.008, 0.008], [0.875, 1.511, 0.619], 0).material(silver),
        dial(0.685, 0.87, 0.562, 0.39, 0.052).material({ color: "#8D2614" }),
        dial(0.685, 0.87, 0.64, 0.357, 0.16).material(rubber),
        dial(0.685, 0.87, 0.725, 0.304, 0.042).material(silver),
        h
          .group(box([0.024, 0.126, 0.008], [0, 0.21, 0], 0).material(rubber))
          .rotation([0, 0, 132 - 264 * station])
          .position([0.685, 0.87, 0.752]),
        dial(1.302, 0.94, 0.605, 0.118, 0.112).material(rubber),
        dial(1.302, 0.94, 0.666, 0.079, 0.012).material(led),
        ...[0, 1, 2].map((i) =>
          box([0.21, 0.11, 0.33], [0.59 + 0.29 * i, 2.118, 0.1], 0.035).material(i === 2 ? silver : rubber),
        ),
        ...Array.from({ length: 11 }, (_, i) =>
          box([0.046, 0.02, 0.46], [-1.18 + i * 0.107, 2.095, 0], 0.009).material({ color: "#822111" }),
        ),
      )
      .rotation([0, 13 * Math.sin(phase + 0.38), 0])
      .position([0.27 * Math.sin(phase), 0, 0])
    return h.world
      .camera({
        position: [distance * Math.sin(orbit), 4.08 + 0.46 * Math.cos(phase), distance * Math.cos(orbit)],
        target: [0, 0.16, 0],
        projection: { kind: "perspective", fov: 28 },
      })
      .environment({
        light: { direction: [-0.6, 1, 0.75], ambient: 0.42, shadow: { softness: 0.04 } },
        tone: "neutral",
        occlusion: { radius: 0.21, strength: 0.86 },
        bloom: { threshold: 1.2, strength: 0.25, radius: 12 },
      })
      .children(
        radio,
        h.pointLight.position([3, 4, -2]).style({ color: "#FFF0CF", range: 9, intensity: 2.8 }),
        h.plane
          .geometry({ width: 220, height: 220 })
          .placement(floor)
          .shadow(false)
          .material(Glass.with({ strength: 0.45 }, { room: mirror.color, z: mirror.depth })),
      )
  },
})
const Shot = Video.view({ name: "OnAir", view: (h) => h.space(Stage(h, {})) })
const music = Sound.synth("Tuning", {
  role: "music",
  length: "8 seconds",
  render: (t) => {
    const beat = Math.floor(t * 4)
    const wave = (hz: number, u: number) => Math.sin(2 * Math.PI * u * hz)
    let mix = 0
    for (let i = Math.max(0, beat - 5); i <= beat; i++) {
      const u = t - i / 4
      const f = [220, 329.63, 440, 554.37, 493.88, 329.63, 277.18, 329.63][i % 8] ?? 220
      mix += 0.092 * wave(f * (i % 16 < 8 ? 1 : 0.89), u) * Math.exp(-5 * u) * Math.min(1, u * 90)
      if (i % 2 === 0) mix += 0.104 * wave(65 + 22 * Math.exp(-12 * u), u) * Math.exp(-7 * u)
    }
    return mix * Math.min(1, t * 12, (8 - t) * 4)
  },
})
export default Film.make({
  video: { width: 1920, height: 1080, fps: 24 },
  defaultFont: Assets.font("Inter", new URL("../hello-video/assets/Inter-SemiBold.otf", import.meta.url)),
  timeline: () =>
    Film.shot(
      Shot,
      Effect.gen(function* () {
        const tune = yield* Sound.play(music)
        yield* Film.until(tune.end)
      }),
    ),
}).pipe(Film.entry)
