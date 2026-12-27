// The wick stops emitting at 1.5 s. Particles already in the air keep their birth times,
// so the same ribbon of smoke rises whether the shot is played forward or opened halfway.
import { Animation, Film, Space, Video } from "corte-video"
import { Duration, Schema } from "effect"

const h = Space.tags
const cutoff = 1.5
const lifetime = 2.25
const rate = 12_000
const unit = (v: number) => Math.max(0, Math.min(1, v))
const smooth = (x: number) => unit(x) ** 2 * (3 - 2 * unit(x))

// A translucent flame on a card. Only the flame and its warm light follow the cutoff.
const fire = Space.shader("Wick", {
  params: Schema.Struct({ time: Schema.Finite, lean: Schema.Finite }),
  composite: {
    alpha: "blend",
    wgsl: Space.wgsl`
    let t=params.time;
    let y=1.-input.uv.y;
    let bend=params.lean*y*y + 0.036*sin(9.*y-10.*t)*y;
    let x=(input.uv.x-.5)-bend;
    let width=.26*pow(max(0.,sin(3.14159265*pow(y,.65))),.68)*(1.-.68*y);
    let r=abs(x)/max(width,.0001);
    let core=1.-smoothstep(.08,.75,r);
    let foot=1.-smoothstep(.05,.25,y);
    let shell=smoothstep(.1,.55,r);
    let color=mix(vec3f(3.7,.35,.009),vec3f(10.,4.75,.79),core);
    let fuel=mix(color,vec3f(.1,.46,2.4)*(.05+shell),foot);
    let alpha=(1.-smoothstep(.70,1.1,r))*smoothstep(0.,.08,y)*(1.-smoothstep(.80,1.,y));
    pixel=vec4f(fuel,alpha);`,
  },
})
const wax = Space.shader("Wax", {
  params: Schema.Struct({ heat: Schema.Finite }),
  vertex: {
    maxDisplacement: () => 0.09,
    wgsl: Space.wgsl`
   let p=vertex.position;
   let a=atan2(p.z,p.x+0.000001);
   vertex.position.y+=smoothstep(.34,.57,length(p.xz))*smoothstep(-.31,0.,p.y)*(.028*sin(4.*a)+.011*sin(9.*a)+.016*sin(3.*a));`,
  },

  surface: Space.wgsl`
   let p=input.localPosition;
   let k=sin(p.x*71.+sin(p.z*34.))*sin(39.*p.z+6.*p.y);
   let seam=sin(178.*p.y+sin(2.*p.x+1.25*sin(6.*p.y)));
   surface.color *= 1.+.032*k+.012*seam;
   surface.emission += vec3f(1.6,.43,.072)*params.heat*exp(min(0.,6.*p.y-1.9*length(p.xz))); `,
})
const background = Space.shader("Dusk", {
  surface: Space.wgsl`
   let p=input.worldPosition.xy;
   let pool=exp(-.64*dot(p-vec2f(-.85,1.6),p-vec2f(-.85,1.6)));
   let warmth=exp(-2.*dot(p-vec2f(1.3,0.),p-vec2f(1.3,0.)));
   surface.color=vec3f(.001,.0015,.003)+vec3f(.006,.019,.037)*pool+vec3f(.014,.005,.002)*warmth;`,
})
const wick = h.cylinder
  .geometry({ radius: 0.019, height: 0.175, segments: 24 })
  .position([-0.01, 0.055, 0])
  .rotation([0, 0, 9])
  .material({ color: "#281716" })
const tip = h.sphere.geometry({ radius: 0.022 }).position([-0.024, 0.144, 0])

// Vary the launch at birth. The same draft bends successive flights into a plume.
const puff = Space.particles({
  seed: 749,
  from: { box: [0.011, 0.016, 0.013] },
  spread: 3.8,
  placement: () => ({ position: [-0.024, 0.16, 0] }),
  velocity: ({ born, id }) => {
    const t = born.age
    return [
      0.14 +
        0.145 * Math.sin(9 * t) +
        0.092 * Math.sin(18 * t) +
        0.055 * Math.sin(36 * t) +
        0.09 * ((id % 3) - 1) * Math.sin(7 * t),
      0.88 + 0.17 * Math.sin(11 * t) + 0.1 * Animation.random(749, id),
      0.105 * Math.cos(13 * t),
    ]
  },
  acceleration: [0.07, 0.08, 0],
})
// Closing the window stops new births. Animation.emit still returns every living particle.
function smoke(now: Video.Now) {
  const births = Animation.emit(now, {
    during: { start: Duration.seconds(cutoff - 0.85), length: "0.85 seconds" },
    perSecond: rate,
    lifetime: Duration.seconds(lifetime),
  })
  if (births.length === 0) return []
  const particles = puff(births)
  const positions = new Float32Array(particles.length * 3)
  for (const [i, p] of particles.entries()) positions.set(p.position, 3 * i)
  const grid = Space.density(Space.list(positions, { size: 3 }), {
    radius: 0.046,
    cellSize: 0.014,
    particleVolume: 0.01 / rate,
  })
  // As the last flights disperse, reduce both optical coefficients together.
  const fade = 1 - smooth((now.age - cutoff) / lifetime)
  if (fade <= 0) return []
  return [
    h
      .volume(grid)
      .medium({
        scattering: { distance: 0.58 / fade, tint: "#CBD8EF", forward: 0.37 },
        absorption: { color: "#ABB6CF", distance: 0.91 / fade },
      }),
  ]
}

const Candle = Space.view({
  name: "Wick",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = now.age
    const breath = smooth((t - cutoff + 0.41) / 0.37)
    const flame = smooth((cutoff - t) / 0.22)
    const heat = flame * (0.84 + 0.12 * Animation.noise(12 * t, 13))
    const height = (0.88 + 0.16 * Animation.noise(8 * t, 5)) * flame
    return h.world
      .camera({
        position: [0.15, 1.38, 6],
        target: [0.15, 0.75, 0],
        projection: { kind: "orthographic", height: 3.34 },
      })
      .environment({
        light: false,
        background: "#020305",
        tone: "agx",
        bloom: { threshold: 0.84, radius: 10, strength: 0.18 },
      })
      .children(
        h.plane
          .geometry({ width: 9, height: 9 })
          .position([0, 0, -3])
          .material({ unlit: true })
          .material(background.with()),
        h.pointLight.position([-1.25, 2.8, -1.6]).style({ range: 7, intensity: 5.1, color: "#C8E0FF", shadow: false }),
        h.pointLight.position([2, 0.8, 2]).style({ range: 6, intensity: 0.56, color: "#94AADE", shadow: false }),
        h.pointLight
          .position([0.02, 0.28, 0.05])
          .style({ range: 1.65, intensity: 5.5 * heat, color: "#FFAC49", shadow: false }),
        h.lathe
          .geometry({
            profile: [
              [0, -1],
              [0.57, -1],
              [0.57, -0.05],
              [0.565, 0.01],
              [0.54, 0.045],
              [0.505, 0.054],
              [0.477, 0.042],
              [0.405, 0.009],
              [0.28, -0.011],
              [0, -0.018],
            ],
          })
          .material({ color: "#E3CCAB", roughness: 0.53 })
          .material(wax.with({ heat })),
        h.cylinder
          .geometry({ radius: 0.32, height: 0.018, segments: 80 })
          .position([0, -0.008, 0])
          .material({ color: "#B28D5E", roughness: 0.18 }),
        ...(
          [
            [-0.4, 0.28, 0.028],
            [-0.343, 0.166, 0.02],
            [0.26, 0.45, 0.035],
            [0.31, 0.2, 0.022],
            [0.428, 0.12, 0.032],
          ] as const
        ).map(([x, length, r]) =>
          h.lathe
            .geometry({
              profile: [
                [0, -length],
                [r * 0.76, -length + 0.012],
                [r, -length + 0.036],
                [r * 0.77, -length + 0.067],
                [r * 0.8, -length * 0.43],
                [r * 1.45, -0.04],
                [r * 1.9, -0.014],
                [r * 1.5, 0.006],
                [0, 0.009],
              ],
            })
            .position([x, 0, Math.sqrt(0.56 * 0.56 - x * x)])
            .material({ color: "#E3CCAB", roughness: 0.4 })
            .material(wax.with({ heat })),
        ),
        wick,
        tip.material({ color: "#AC2B08", emission: 8 * Math.exp(-3 * Math.max(0, t - cutoff)) }),
        ...(height > 0.002
          ? [
              h.sprite
                .position([-0.024, 0.093 + height * 0.5, 0.025])
                .scale([0.52 * Math.sqrt(flame), height, 1])
                .material({ unlit: true })
                .material(fire.with({ time: t, lean: 0.045 * Animation.noise(6 * t, 85) + 0.39 * breath })),
            ]
          : []),
        ...smoke(now),
      )
  },
})
const Shot = Video.view({ name: "LastLight", view: (h) => h.space(Candle(h, {})) })
export default Film.entry(
  Film.make({ video: { width: 640, height: 800, fps: 24 }, timeline: () => Film.shot(Shot, { length: "4 seconds" }) }),
)
