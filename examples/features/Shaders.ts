import { Assets, Deform, Film, Sound, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

// Three chapters of Space.shader, six seconds each, over a synthesized score: a hologram whose
// color changes with the camera's angle, a flag that folds in the wind with its shadow following
// every fold, and a dissolve whose edge glows as the cutout erases the shadow too.

const Hologram = Space.shader("Hologram", {
  params: Schema.Struct({ time: Schema.Finite, ink: Schema.String }),
  surface: Space.wgsl`
    let grazing = pow(1.0 - abs(dot(surface.normal, input.viewDirection)), 2.1);
    let phase = input.worldPosition.y * 132.0 - params.time * 6.0;
    let line = smoothstep(0.12, 0.92, cos(phase));
    let scan = exp(-18.0 * pow(abs(input.worldPosition.y - 2.35 - 2.0*sin(params.time*1.7)),2.0));
    let hue = 0.5 + 0.5 * sin(input.localPosition.y * 2.1 + 3.8 * input.viewDirection.x + 1.9 * surface.normal.x);
    let light = mix(vec3f(0.25,0.045,1.0),params.ink,hue);
    surface.color = light * 0.055;
    surface.emission = light * ((0.12 + 0.44*line) * (0.68+0.72*hue) + 3.6*grazing + 0.7*scan)
      + vec3f(0.29,0.76,1.0) * (grazing + scan) * line;`,
})
const Wind = Space.shader("Wind", {
  params: Schema.Struct({ time: Schema.Finite, amplitude: Schema.Finite }),
  vertex: {
    maxDisplacement: ({ amplitude }) => 0.28 + 1.5 * Math.abs(amplitude),
    wgsl: Space.wgsl`
      let u = vertex.uv.x;
      let p = vertex.position;
      let a = params.amplitude;
      let w = 3.95*p.x - params.time*5.3 + 0.74*p.y;
      let v = 7.3*p.x + 1.9*p.y - params.time*8.2;
      let wave = sin(w) + 0.20*sin(v);
      vertex.position.z += a*u*wave;
      vertex.position.x -= 0.6*a*u*u;
      vertex.position.y -= 0.28*u*u + 0.11*a*u*cos(w);
      let dx = a*(wave/3.9 + u*(3.95*cos(w)+1.46*cos(v)));
      let dy = a*u*(0.74*cos(w)+0.38*cos(v));
      vertex.normal = normalize(vec3f(-dx,-dy,1.0));`,
  },
  surface: Space.wgsl`
    let uv = input.uv;
    let p = (uv-vec2f(0.5))*vec2f(1.56,1.0);
    let d = length(p);
    let border = min(0.78-abs(p.x),0.5-abs(p.y));
    let disk = 1.0-smoothstep(0.212,0.216,d);
    let outer = smoothstep(0.233,0.237,d)*(1.0-smoothstep(0.337,0.341,d));
    let ray = smoothstep(0.0,0.13,cos(atan2(p.y,p.x)*32.0));
    let trim = smoothstep(0.017,0.020,border)*(1.0-smoothstep(0.03,0.033,border));
    let pattern = max(max(outer*ray, disk), trim);
    surface.color = mix(vec3f(0.89,0.035,0.009),vec3f(1.0,0.805,0.48),pattern);
    surface.emission += surface.color * 0.095;`,
})
const edge = Space.wgsl`
  let p = input.localPosition;
  let field = p.x + 0.38*p.y + 0.19*sin(6.0*p.y+4.0*p.z)*sin(5.0*p.x-2.0*p.z)
    + 0.12*sin(13.0*p.y+17.0*p.z)*cos(9.0*p.x) + 0.06*sin(34.0*p.z+21.0*p.x)*cos(29.0*p.y);
  let d = field - params.threshold;`
const Dissolve = Space.shader("Dissolve", {
  params: Schema.Struct({ threshold: Schema.Finite }),
  cutout: Space.wgsl`${edge} if (d < 0.0) { discard; }`,
  surface: Space.wgsl`${edge}
    let fire = exp(-24.0*abs(d));
    surface.emission += vec3f(7.1,0.85,0.035)*fire + vec3f(3.0,3.2,1.3)*fire*fire;
    surface.color *= 1.0-0.85*exp(-8.0*abs(d));`,
})

const knot = Space.tube({
  points: Array.from({ length: 420 }, (_, i) => {
    const t = (2 * Math.PI * i) / 420
    return [
      0.62 * (Math.sin(t) + 2 * Math.sin(2 * t)),
      0.62 * (Math.cos(t) - 2 * Math.cos(2 * t)),
      0.72 * Math.sin(3 * t),
    ] as const
  }),
  radius: 0.37,
  segments: 64,
  closed: true,
})
const flag = Space.plane({ width: 3.9, height: 2.5, resolution: Deform.Resolution.make({ columns: 144, rows: 72 }) })
const ground = Space.plane({ width: 120, height: 120 })
const Stage = Space.view({
  name: "ShaderStage",
  reads: { time: Video.Time },
  view: (h) => {
    const age = h.reads.time.age
    const t = age % 6
    const wind = age >= 6 && age < 12
    const hologram = age < 6
    const floor = hologram ? "#0D1734" : wind ? "#F5D9AF" : "#9DABD4"
    const theta = hologram ? -0.84 + (1.7 * t) / 6 : wind ? -0.4 + (0.57 * t) / 6 : -0.15 + (0.35 * t) / 6
    const dx = 1.55 * Math.cos(theta),
      dz = -1.55 * Math.sin(theta)
    const y = wind ? 2.1 : 2.04
    const target = [-dx, y, -dz] as const
    const material = hologram
      ? Hologram.with({ time: t, ink: "#00FAFA" })
      : Dissolve.with({ threshold: -2.6 * Math.cos(2 * Math.PI * Math.min(1, Math.max(0, (t - 0.25) / 5.5))) })
    const shape = h
      .mesh(knot)
      .position([0, 2.49 + 0.09 * Math.sin(2 * t), 0])
      .rotation([7, 8 * Math.sin(t), -8 + 5 * t])
      .material({ color: "#153A8E", roughness: 0.32, metalness: 0.28 })
      .material(material)
    return h.world
      .camera({
        position: [target[0] + 10 * Math.sin(theta), wind ? 5.75 : 5.15, target[2] + 10 * Math.cos(theta)],
        target,
        projection: { kind: "perspective", fov: wind ? 32 : 33.5 },
      })
      .environment({
        background: floor,
        light: { direction: [-0.64, 1, 0.68], ambient: wind ? 0.48 : 0.39, shadow: { softness: 0.045 } },
        fog: { near: 11, far: 21, color: floor },
        bloom: { threshold: 1.0, strength: hologram ? 0.46 : 0.72, radius: 32 },
        tone: "neutral",
        occlusion: { radius: 0.32, strength: 0.8 },
      })
      .children(
        h.mesh(ground).rotation([-90, 0, 0]).shadow(false).material({ color: floor }),
        wind
          ? h.group(
              h.cylinder
                .geometry({ radius: 0.047, height: 4.65, segments: 32 })
                .position([-1.96, 2.325, 0])
                .material({ color: "#352225", roughness: 0.3 }),
              h.cylinder
                .geometry({ radius: 0.32, height: 0.14, segments: 64 })
                .position([-1.96, 0.07, 0])
                .material({ color: "#352225", roughness: 0.38 }),
              h.sphere
                .geometry({ radius: 0.09 })
                .position([-1.96, 4.67, 0])
                .material({ color: "#FCB95E", roughness: 0.25, metalness: 0.55 }),
              h
                .mesh(flag)
                .position([0, 3.05, 0])
                .material(Wind.with({ time: t, amplitude: 0.52 + 0.14 * Math.sin(2.9 * t) })),
            )
          : shape,
        ...(hologram
          ? [
              h.cylinder
                .geometry({ radius: 2.26, height: 0.16, segments: 144 })
                .position([0, 0.08, 0])
                .material({ color: "#162847", roughness: 0.3 }),
              h.cylinder
                .geometry({ radius: 2.23, height: 0.022, segments: 144 })
                .position([0, 0.153, 0])
                .material({ color: "#45DCFF", emission: 2.5 }),
              h.cylinder
                .geometry({ radius: 2.19, height: 0.042, segments: 144 })
                .position([0, 0.173, 0])
                .material({ color: "#102442", roughness: 0.38 }),
            ]
          : []),
      )
  },
})
const chapters = [
  ["Holograma", "El color cambia con el ángulo", "de la cámara.", "surface", "#67F6FF", "#F4FAFF", "#BDCEE7"],
  ["Viento", "La tela se dobla y su sombra", "sigue cada pliegue.", "vertex", "#B82A12", "#30171A", "#573429"],
  [
    "Disolución",
    "El borde emite luz. El recorte",
    "también borra la sombra.",
    "cutout  +  surface",
    "#FFE6A2",
    "#101B39",
    "#192747",
  ],
] as const
const Shot = Video.view({
  name: "Showcase",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const i = Math.min(2, Math.floor(t / 6))
    const [title, first, second, code, accent, ink, dim] = chapters[i] ?? chapters[0]
    const start = Math.pow(Math.max(0, 1 - (t % 6) / 0.55), 3)
    const label = (text: string, x: number, y: number, fontSize: number, fill: string) =>
      h.label.geometry({ at: { x, y }, width: 850 }).style({ fontSize, fill }).children(text)
    const line = (x: number, y: number, width: number, height: number, fill: string) =>
      h.rect.geometry({ at: { x, y }, width, height }).style({ fill })
    return h.group.geometry({ width: 1920, height: 1080 }).children(
      h.space(Stage(h, {})).geometry({ width: 1920, height: 1080 }),
      line(108, 93, 10, 32, accent),
      label("corte   /   Space.shader", 138, 87, 33, ink),
      label("0" + (i + 1) + "    /    03", 108, 322, 28, dim),
      label(title, 100 + 26 * start, 379, 103, ink),
      label(first, 108, 538, 39, dim),
      label(second, 108, 591, 39, dim),
      label(code, 108, 919, 31, ink),
      [0, 1, 2].map((j) => line(108 + 172 * j, 986, 156, 5, dim)),
      line(108 + 172 * i, 984, Math.max(1, (156 * (t % 6)) / 6), 9, accent),
    )
  },
})
// A new chord every six seconds. A quiet answering note follows each attack.
const chords = [
  [110, 164.81, 220, 277.18, 329.63, 493.88],
  [87.31, 130.81, 220, 261.63, 329.63, 440],
  [73.42, 110, 220, 293.66, 369.99, 493.88],
]
const notes = [2, 4, 5, 3, 4, 2, 3, 1]
const score = Sound.synth("Light on the move", {
  role: "music",
  length: "18 seconds",
  render: (t) => {
    const phase = 2 * Math.PI
    let mix = 0
    for (const [i, chord] of chords.entries()) {
      const age = t - 6 * i
      if (age < 0 || age > 7) continue
      const swell = Math.min(1, age * 2.4, 7 - age)
      for (const [j, hz] of chord.entries()) {
        mix += (j < 2 ? 0.058 : 0.022) * swell * Math.sin(phase * hz * age + 0.4 * Math.sin(1.8 * t + j))
      }
      for (const [beat, note] of notes.entries()) {
        const time = age - beat * 0.75
        if (time < 0 || time > 2.5) continue
        const hz = (chord[note] ?? 220) * (i === 1 ? 1 : 2)
        const strike = (u: number) => {
          if (u < 0) return 0
          const a = phase * hz * u
          return Math.sin(a + Math.sin(2.01 * a) * Math.exp(-10 * u)) * Math.exp(-3.6 * u) * Math.min(1, u * 120)
        }
        mix += 0.135 * (strike(time) + 0.26 * strike(time - 0.375)) * Math.min(1, 7 - age)
      }
    }
    return mix * Math.min(1, 18 - t)
  },
})

export default Film.make({
  video: { width: 1920, height: 1080, fps: 24 },
  defaultFont: Assets.font("Inter", new URL("../hello-video/assets/Inter-SemiBold.otf", import.meta.url)),
  timeline: () =>
    Film.shot(
      Shot,
      Effect.gen(function* () {
        const music = yield* Sound.play(score)
        yield* Film.until(music.end)
      }),
    ),
}).pipe(Film.entry)
