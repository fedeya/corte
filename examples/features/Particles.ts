import { Animation, Film, Path, Points, Scene, Text, Video } from "corte-video"
import { Array as Arr, Duration, Effect, Result, Schema } from "effect"
import { assets } from "../hello-video/settings.ts"

const video = { width: 1280, height: 720, fps: 30 }
const { random } = Animation
const { sin, cos, PI } = Math
const smooth = (value: number) => {
  const t = Math.min(1, Math.max(0, value))
  return t * t * (3 - 2 * t)
}

const route = Schema.decodeSync(Path.Path)(
  "M640 360 C840 180 937 101 1060 179 C1284 321 1062 777 640 360 C218 -57 -4 399 220 541 C343 619 440 540 640 360 Z",
)
// Each birth has a fixed place on the loop. Measure those places once for all the frames.
const perSecond = 1600
const lap = 6 * perSecond
const positions = Points.along(route, { spacing: Path.length(route) / lap })
const glow = Scene.Gradient.Radial({
  center: { x: "50%", y: "50%" },
  radius: 48,
  stops: [
    { offset: 0, color: "white" },
    { offset: 0.25, color: "white", opacity: 0.45 },
    { offset: 0.6, color: "white", opacity: 0.08 },
    { offset: 1, color: "white", opacity: 0 },
  ],
})

// Sample the moving source at birth. Later motion depends only on that birth and the current time.
const Trail = Video.view({
  name: "Trail",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const copies: Array<Scene.Placement> = []
    const births = Animation.emit(now, {
      during: {},
      perSecond,
      lifetime: { max: "3 seconds", duration: ({ id }) => Duration.seconds(1.4 + 1.6 * random(14, id)) },
    })
    for (const side of [0, 1]) {
      const color = side === 0 ? "#ff5314" : "#194aff"
      const bright = side === 0 ? "#ffdf77" : "#50ffff"
      for (const { id, born, life } of births) {
        const p = Arr.getUnsafe(positions, (id + (side * lap) / 2) % lap)
        const v = p.tangent
        const t = life.age
        const fade = 1 - Animation.progress(life)
        const turn = ((id % 9) * 2 * PI) / 9 + born.age * 8 + t * 5
        const spread = 20 * (1 - Math.exp(-5 * t))
        const across = spread * sin(turn) + t * (random(54, id, side) - 0.5) * (random(38, id) < 0.76 ? 38 : 310)
        const along = spread * cos(turn) + t * (random(8, id, side) - 0.5) * 106
        const x = p.x - v.y * across + v.x * along
        const y = p.y + v.x * across + v.y * along + 28 * t * t
        if (id % 4 === 0) copies.push({ x, y, texture: "glow", tint: color, opacity: fade * 0.14, scale: 0.55 })
        const streak = id % 11 === 0
        copies.push({
          x,
          y,
          texture: streak ? "streak" : "dot",
          tint: random(1, id) < fade ? bright : color,
          rotation: (Math.atan2(v.y, v.x) * 180) / PI,
          scale: streak ? fade : (0.15 + 0.55 * random(21, id) ** 3) * (0.4 + 0.6 * fade),
          opacity: fade,
        })
      }
      const head = Path.sample(route, (now.age / 6 + side / 2) % 1).position
      copies.push(
        { ...head, texture: "glow", scale: 3, tint: color, opacity: 0.42 },
        { ...head, texture: "glow", scale: 1.3, tint: bright },
        { ...head, texture: "dot", scale: 2 },
      )
    }
    return h.group.style({ fill: "#030720" }).children(
      h.instances
        .placements(copies)
        .style({ blendCopies: "plus" })
        .children(
          h.texture
            .name("glow")
            .geometry({ width: 96, height: 96 })
            .children(h.rect.style({ fill: glow })),
          h.texture
            .name("dot")
            .geometry({ width: 8, height: 8 })
            .children(h.ellipse.style({ fill: "white" })),
          h.texture
            .name("streak")
            .geometry({ width: 28, height: 2 })
            .children(h.ellipse.style({ fill: "white" })),
        ),
    )
  },
})

// Pair dots from left to right. The same grid runs through all the glyphs, leaving counters open.
const Letters = Video.view({
  name: "Letters",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const ink = (word: string) => {
      const layout = Result.getOrThrow(Text.layout(word, { fonts: h.reads.fonts, fontSize: 370 }))
      return layout.clusters
        .flatMap(({ outline }) => Points.inside(outline, { spacing: 3 }))
        .map(({ x, y }) => ({ x: x + (video.width - layout.width) / 2, y: y + (video.height - layout.height) / 2 }))
        .sort((a, b) => a.x - b.x || a.y - b.y)
    }
    const from = ink("corte")
    const to = ink("ritmo")
    const count = Math.max(from.length, to.length)
    const copies = Array.from({ length: count }, (_, id) => {
      const a = Arr.getUnsafe(from, Math.floor((id * from.length) / count))
      const b = Arr.getUnsafe(to, Math.floor((id * to.length) / count))
      const t = smooth((h.reads.time.age - 0.6 - a.x / 1400 - random(3, id) * 0.2) / 1.8)
      const drift = sin(PI * t)
      const angle = 3.2 * PI * t + a.x / 320 + a.y / 360
      const wave = angle + 1.1 * sin(a.y * 0.013) + 0.7 * random(4, id)
      return {
        x: a.x + (b.x - a.x) * t + drift * (128 * cos(wave) + 96 * (random(6, id) - 0.5) + 44 * sin(4 * angle)),
        y: a.y + (b.y - a.y) * t + drift * (158 * sin(wave) + 158 * (random(11, id) - 0.5) + 45 * cos(3 * angle)),
        tint: random(32, id) < drift ? (id % 2 === 0 ? "#ff4490" : "#b090ff") : t < 0.5 ? "#eeff78" : "#ff865c",
        rotation: (drift * angle * 180) / PI,
        scale: 1 - drift * random(13, id) * 0.5,
      }
    })
    return h.group.style({ fill: "#170f24" }).children(
      h.instances.placements(copies).children(
        h.texture
          .name("ink")
          .geometry({ width: 4, height: 4 })
          .children(h.rect.style({ fill: "white" })),
      ),
    )
  },
})

// A regular field can use exactly the same drawing operation without any births or lifetimes.
const field = Points.grid({ columns: 33, rows: 21, spacing: 44 })
const Garden = Video.view({
  name: "Garden",
  reads: { time: Video.Time },
  view: (h) => {
    const phase = (h.reads.time.age * PI) / 2
    const copies = field.map(({ id, x, y }) => {
      const dx = x - 726 + (Math.floor(id / 33) % 2) * 22
      const dy = (y - 462) * 0.88
      const radius = Math.hypot(dx, dy)
      const beat = 1 + 0.05 * sin(phase * 5)
      const u = dx / (237 * beat)
      const v = -(dy + 24) / (223 * beat)
      const heart = (u * u + v * v - 1) ** 3 - u * u * v ** 3 < 0
      const wave = 0.5 + 0.5 * sin(radius * 0.022 - phase * 3)
      const bloom = smooth(0.5 - cos(phase) + (radius - 330) * 0.001)
      const size = (12 + 32 * wave) * (1 - bloom) + (heart ? 45 : 12 + 6 * wave) * bloom
      return {
        x: 640 + dx,
        y: 360 + dy,
        scale: size / 64,
        rotation: phase * 60 + wave * 90 + radius,
        tint: random(2, id) < bloom ? (heart ? "#ed2832" : "#ffa67c") : wave > 0.5 ? "#4324be" : "#997eff",
      }
    })
    return h.group.style({ fill: "#ffeac8" }).children(
      h.instances.placements(copies).children(
        h.texture
          .name("flower")
          .geometry({ width: 64, height: 64 })
          .children(
            h.path
              .source(
                "M32 19 C42 -14 78 24 45 32 C78 42 42 78 32 45 C22 78 -14 42 19 32 C-14 22 22 -14 32 19 Z M39 32 A7 7 0 1 0 25 32 A7 7 0 1 0 39 32 Z",
              )
              .style({ fill: "white" }),
          ),
      ),
    )
  },
})

export default Film.entry(
  Film.make({
    video,
    assets,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Trail, Effect.void, { length: "6 seconds" })
        yield* Film.shot(Letters, Effect.void, { length: "4 seconds" })
        yield* Film.shot(Garden, Effect.void, { length: "4 seconds" })
      }),
  }),
)
