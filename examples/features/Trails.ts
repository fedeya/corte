// Two point clouds and three trails. Each frame samples the orbits independently.
import { Animation, Film, Sound, Space, Video } from "corte-video"
import { Effect, Predicate, Schema } from "effect"

const { sin, cos, PI } = Math
const h = Space.tags
const random = (i: number, k: number) => Animation.random(3841, i, k)
const point = h.sprite.geometry({ shape: "circle" })
// Linear light, as a cloud's colors are: the sRGB tints #acdbff, #ffc99c, #dfad7d and #a6dae8.
const linear = (hex: string) =>
  [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
const cloud = (count: number, place: (i: number) => { position: Space.Vec3; size: number; color: string }) => {
  const positions = new Float32Array(count * 3)
  const diameters = new Float32Array(count)
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const { position, size, color } = place(i)
    positions.set(position, i * 3)
    diameters[i] = size
    colors.set(linear(color), i * 3)
  }
  return h.points.geometry({ positions, diameters, colors })
}
const stars = cloud(4200, (i) => {
  const angle = random(i, 0) * PI * 2
  const y = random(i, 1) * 2 - 1
  const d = Math.sqrt(1 - y * y)
  return {
    position: [32 * d * cos(angle), 32 * y, 32 * d * sin(angle)],
    size: 0.029 + 0.096 * random(i, 2) ** 5,
    color: i % 3 ? "#acdbff" : "#ffc99c",
  }
})
const ring = cloud(3600, (i) => {
  const angle = random(i, 3) * PI * 2
  const d = 1.7 + 0.97 * random(i, 4) ** 1.6 + (i % 3 === 0 ? 0.54 : 0)
  const height = (random(i, 5) - 0.5) * 0.085
  return {
    position: [d * cos(angle), height, d * sin(angle)],
    size: 0.006 + 0.019 * random(i, 6) ** 4,
    color: i % 3 ? "#dfad7d" : "#a6dae8",
  }
})
const clouds = Space.shader("Clouds", {
  params: Schema.Struct({}),
  surface: `
    let p = input.localPosition;
    var band = p.y + 0.1*sin(2.0*p.x + p.z);
    for (var i = 0; i < 6; i++) {
      let n = exp2(f32(i));
      band += 0.035/n*sin(n*(4.0*p.x + 5.0*p.z + 9.0*band + 0.8*sin(7.0*band)));
    }
    let detail = cos(63.0*band + 2.0*sin(21.0*band));
    let mist = 0.54 + 0.19*sin(13.0*band) + 0.13*detail + 0.07*cos(176.0*band);
    let ice = mix(vec3f(0.008,0.02,0.06),vec3f(0.18,0.48,0.58),mist*mist);
    let daylight = smoothstep(-0.3,0.8,dot(input.worldNormal,normalize(vec3f(-1.,0.7,-0.33))));
    let rim = pow(1.-clamp(dot(input.worldNormal,input.viewDirection),0.,1.),3.);
    surface.color = ice;
    surface.emission = ice*0.052 + rim*mix(vec3f(0.01,0.06,0.11),vec3f(0.5,1.4,1.8),daylight);`,
})
const planet = h.sphere
  .geometry({ radius: 1.35, segments: 144, rings: 88 })
  .material({ roughness: 0.93 })
  .material(clouds.with({}))

const orbit = (t: number, i: number): Space.Vec3 => {
  const a = t * (1.46 + 0.23 * i) + i * 2.3
  const tilt = [0.48, -0.7, 0.16][i] ?? 0
  const r = 2.7 - 0.29 * i
  return [cos(a) * r, sin(a) * r * sin(tilt), sin(a) * r * cos(tilt)]
}
const halo = Space.shader("Halo", {
  params: Schema.Struct({}),
  composite: {
    alpha: "blend",
    wgsl: `
      let r = length(input.uv - 0.5);
      pixel.a = (1.0 - smoothstep(0.3,0.5,r)) * exp(-12.0*r);`,
  },
})
const comet = (now: Video.Now, i: number, color: string) => {
  const samples = Animation.emit(now, { during: {}, perSecond: 90, lifetime: "1.35 seconds" })
  const points = samples
    .filter(({ born }) => born.age < now.age)
    .map(({ born, life }) => {
      const heat = 1 - Animation.progress(life)
      return {
        position: orbit(born.age, i),
        width: 0.045 * heat,
        opacity: heat ** 0.78,
        tint: heat > 0.86 ? "white" : color,
      }
    })
  const position = orbit(now.age, i)
  points.push({ position, width: 0.045, opacity: 1, tint: "white" })
  return h.group(
    Predicate.isTupleOfAtLeast(points, 2) && h.ribbon.geometry({ width: 0.045, points }).material({ emission: 3 }),
    h.sprite.position(position).scale(1.25).material({ color, emission: 3 }).material(halo.with({})),
    point.position(position).scale(0.089).material({ color, emission: 5 }),
    h.pointLight.position(position).style({ color, range: 1.85, intensity: 2.1 }),
  )
}
const Orbits = Space.view({
  name: "Orbits",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = now.age
    const az = 0.29 * t - 0.67
    const d = 9.8 - 2.1 * sin((PI * t) / 8)
    return h.world
      .camera({
        position: [d * sin(az), 1.45 + 1.65 * cos(t * 0.82), d * cos(az)],
        projection: { kind: "perspective", fov: 36 },
      })
      .environment({
        background: "#030611",
        light: { direction: [-1, 0.7, -0.33], ambient: 0.075, color: "#c6e8ff" },
        tone: "neutral",
        bloom: { radius: 13, threshold: 0.88, strength: 0.54 },
      })
      .children(
        stars.material({ emission: 1.65 }),
        h
          .group(planet.rotation([0, 7 * t, 0]), ring.rotation([0, 16 * t, 0]).material({ emission: 0.55 }))
          .rotation([9, 0, -18]),
        comet(now, 0, "#ff692a"),
        comet(now, 1, "#50deff"),
        comet(now, 2, "#ffd986"),
      )
  },
})
const Shot = Video.view({ name: "Trails", view: (h) => h.space(Orbits(h, {})) })
const tones = [220, 329.63, 440, 493.88, 659.25, 493.88, 440, 329.63]
const score = Sound.synth("Chimes", {
  role: "music",
  length: "8 seconds",
  render: (t) => {
    const wave = (hz: number) => sin(2 * PI * t * hz)
    let mix = 0.13 * wave(55) + 0.08 * wave(82.407) + 0.05 * wave(110 + 0.19 * sin(t)) + 0.035 * wave(164.81)
    for (let j = 0; j < 21; j++) {
      const u = t - j * 0.375
      if (u < 0 || u > 2.5) continue
      const phase = 2 * PI * u * (tones[j % 8] ?? 220)
      mix +=
        0.16 *
        Math.min(1, u * 68) *
        Math.exp(-2.45 * u) *
        (sin(phase + 0.27 * sin(2.01 * phase)) + 0.18 * sin(phase * 3.004))
    }
    return mix * Math.min(1, t * 4, (8 - t) * 1.4)
  },
})
export default Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () =>
    Film.shot(
      Shot,
      Effect.gen(function* () {
        const music = yield* Sound.play(score)
        yield* Film.until(music.end)
      }),
    ),
}).pipe(Film.entry)
