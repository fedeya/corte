import { Easing, Animation, Cut, Moment, Space, Video } from "corte-video"
import { Option, Schema } from "effect"
import { mill } from "./act1.ts"
import { Fractal } from "./fractal.ts"
import { beatNow, filmTime, full, into, PampaView, pulse, TripView, Vignette } from "./look.ts"
import { Skin } from "./skin.ts"
import { Tele } from "./tele.ts"
import { avance } from "./timeline.ts"
import { acidSky, Bit, Manada, Muuu } from "./trip.ts"
import { air, type Entry, fenceAlong, groundAt, type Mesh, type Vec3, windmill } from "./world.ts"

// The peak. The windmill spins up until it's a turbine, the turbine says its name where it's heard,
// and every look of the trip comes back a beat at a time, until the turbine swallows all of it, on
// beat 36, and the picture goes white as the tape stops.

const radians = Math.PI / 180
const facing = mill.facing
const front: Vec3 = [Math.sin(facing * radians), 0, Math.cos(facing * radians)]
const side: Vec3 = [Math.cos(facing * radians), 0, -Math.sin(facing * radians)]
const hub: Vec3 = [mill.position[0] + front[0] * 0.55, 8.05, mill.position[2] + front[2] * 0.55]
const along = (from: Vec3, by: Vec3, distance: number): Vec3 => [
  from[0] + by[0] * distance,
  from[1] + by[1] * distance,
  from[2] + by[2] * distance,
]
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** How far the fan has turned: slow, then faster and faster. The shutter asks from a little before 0. */
const spinAt = (frame: number) => {
  const f = Math.max(0, frame)
  return f * 4 + 1.6 * f ** 2 + 0.004 * f ** 3.2
}

/** The beats the flashbacks come back on, and the one the turbine swallows the trip on. */
const montage = { from: 16, to: 36 }
const swallow = 36

/** The turbine at its `frame`, and its name since `drop`, the frame it's heard on. */
const turbineThings = (fps: number, frame: number, drop: number, kick: number, time: number): Array<Entry> => {
  const morph = Animation.progress(frame, { from: 60, to: 96, easing: Easing.easeInOut })
  const spin = spinAt(frame)
  const title = Animation.spring({ frame: frame - drop, fps, damping: 7, mass: 0.6 })
  const out: Array<Entry> = [
    {
      mesh: "turbine",
      position: hub,
      rotation: [0, facing, spin * 1.3],
      scale: Math.max(0.001, morph * 1.25),
      color: "#E9E4F2",
      material: { roughness: 0.12, metalness: 1 },
    },
    {
      mesh: "cowl",
      position: along(hub, front, -0.3),
      rotation: [0, facing, 0],
      scale: Math.max(0.001, morph * 1.25),
      color: "#B9B2C8",
      material: { roughness: 0.2, metalness: 1 },
    },
    {
      mesh: "ball",
      position: along(hub, front, 0.3),
      scale: 0.5 * morph,
      color: `hsl(${time * 210} 100% 60%)`,
      material: { emission: 3 + 4 * kick },
      shadow: false,
    },
  ]
  if (frame >= drop) {
    out.push({
      position: along([hub[0], hub[1] - 1.55, hub[2]], front, 5.2),
      rotation: [4 * Math.sin(frame / 9), facing + 4 * Math.sin(frame / 13), 2 * Math.sin(frame / 7)],
      scale: Math.max(0.001, 1.35 * title * (1 + 0.06 * kick)),
      things: [
        { mesh: "title", color: "#FFC93C", material: { roughness: 0.22, metalness: 1, emission: 0.08 + 0.35 * kick } },
      ],
    })
  }
  return out
}

const peakWorld = (
  fps: number,
  frame: number,
  drop: number,
  kick: number,
  time: number,
  camera: Space.Camera,
  blurOffset = 0,
): Space.World<Mesh> => {
  const f = frame + blurOffset
  const morph = Animation.progress(f, { from: 60, to: 96, easing: Easing.easeInOut })
  const tower = windmill({ ...mill, spin: spinAt(f) })
  return air(
    acidSky(1),
    camera,
    [
      groundAt("#C86FD8"),
      // A plain object, typed by a Schema: the rule takes it for a class instance.
      // oxlint-disable-next-line typescript/no-misused-spread
      morph >= 1 ? { ...tower, things: tower.things.filter((_, index) => index !== 1) } : tower,
      ...fenceAlong(-22, -60, 60),
      ...turbineThings(fps, f, drop, kick, time),
    ],
    {
      bloom: { strength: 1.2, threshold: 0.79, radius: 40 },
      lights: Array.from({ length: 4 }, (_, index) => ({
        kind: "point" as const,
        position: along(along(hub, front, 3), side, (index - 1.5) * 4),
        color: `hsl(${index * 90 + time * 270} 100% 60%)`,
        intensity: 2 + 6 * kick,
        range: 14,
      })),
    },
  )
}

/** The camera at the shot's `frame`, `swallowed` frames after the swallow. */
const cameraAt = (frame: number, swallowed: number, kick: number): Space.Camera => {
  const shake: Vec3 = [
    0.08 * kick * (Animation.random(5, Math.round(frame)) - 0.5),
    0.08 * kick * (Animation.random(6, Math.round(frame)) - 0.5),
    0,
  ]
  if (frame < 60) {
    const t = frame / 60
    return {
      position: along(along([hub[0], 1.4 + 2 * t, hub[2]], front, 10 - 3 * t), side, 2 - 2 * t),
      target: hub,
      projection: { kind: "perspective", fov: 50 },
    }
  }
  if (swallowed < 0) {
    const pull = Animation.progress(frame, { from: 60, to: 100, easing: Easing.easeInOut })
    const distance = lerp(7, 10.5, pull)
    const sway = 1.2 * Math.sin(frame / 25)
    const position = along(along([hub[0], hub[1] - 0.6, hub[2]], front, distance), side, sway)
    return {
      position: [position[0] + shake[0], position[1] + shake[1], position[2]],
      target: along([hub[0], hub[1] - 0.8, hub[2]], front, 2),
      projection: { kind: "perspective", fov: 48 },
    }
  }
  // Into the core.
  const t = Easing.evaluate(Easing.easeIn, Animation.progress(swallowed, { from: 0, to: 40, easing: Easing.easeOut }))
  return {
    position: along([hub[0], hub[1] - 0.6 * (1 - t), hub[2]], front, lerp(10.5, 0.6, t)),
    target: hub,
    up: [Math.sin(t * 6) * side[0], Math.cos(t * 6), Math.sin(t * 6) * side[2]],
    projection: { kind: "perspective", fov: 48 + 40 * t },
  }
}

/** The turbine and its name, with the fan blurred as it spins. */
const Peak = (h: Video.H, now: Video.Now, cut: Cut.Shape, drop: Moment.Moment) => {
  const { frame } = now
  const time = filmTime(now)
  const beat = beatNow(cut, now)
  const beats = beat.index + beat.phase
  const kick = pulse(cut, now, 5)
  const dropped = Video.since(now, drop)
  const swallowed = (beats - swallow) * beat.frames
  const camera = cameraAt(frame, swallowed, pulse(cut, now, 4))
  const world = Space.shutter({ samples: 5, open: 0.7 }, (offset) =>
    peakWorld(now.fps, frame, frame - dropped, kick, time, camera, offset),
  )
  const swirl = swallowed >= 0 ? 6 * Animation.progress(swallowed, { from: 0, to: 40, easing: Easing.easeIn }) ** 2 : 0
  return TripView(
    h,
    {
      t: time,
      swirl: swirl + (dropped >= 0 ? 0.15 * Math.sin(frame / 8) : 0),
      split: 0.004 + 0.012 * kick,
      acid: dropped >= 0 ? 0.08 + 0.25 * kick : 0.1,
      bands: 1.5,
      hue: time * 1.5,
      zoom: 1 + 0.07 * kick + 1.5 * (swirl / 6),
      kaleido: beats >= 28 && beats < swallow ? 8 : 0,
      spin: time,
    },
    [PampaView(h, world, [Skin(h, { frame, missing: 1, rainbow: 0.8, hue: time * 240, eyes: "spiral" })])],
  )
}

/** A look from earlier in the trip, and how far into its shot it's at its wildest, by the beat it comes back on. */
interface Flash {
  readonly view: typeof Manada | typeof Bit | typeof Muuu | typeof Tele | typeof Fractal
  readonly from: (beat: number) => number
}
const flashes: readonly [Flash, ...Array<Flash>] = [
  { view: Manada, from: (beat) => 300 + ((beat * 7) % 50) },
  { view: Bit, from: (beat) => 120 + ((beat * 13) % 100) },
  { view: Muuu, from: (beat) => 100 + ((beat * 11) % 120) },
  { view: Tele, from: (beat) => 40 + ((beat * 17) % 200) },
  { view: Fractal, from: (beat) => 150 + ((beat * 5) % 80) },
]

/** Every other beat of the montage, a look from earlier in the trip, drawn at a moment of its own shot. */
const Flashback = (h: Video.H, now: Video.Now, cut: Cut.Shape, index: number, age: number) => {
  const flash = flashes[Math.floor(index / 2) % flashes.length] ?? flashes[0]
  return Option.match(Cut.find(cut, flash.view), {
    onNone: () => h.group(),
    onSome: (shot) => {
      const then = into(shot, now.fps, (flash.from(index) + age) / now.fps)
      return Video.at(h, { key: `flash ${index}`, now: then }, () => flash.view(h, { key: `flash ${index}` }))
    },
  })
}

/** The peak: the windmill a turbine, its name where it's heard, the montage, and white. */
export const Turbina = Video.view({
  name: "Turbina",
  props: Schema.Struct({ drop: Moment.Moment }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const { drop } = h.props
    const now = h.reads.time
    const { cut } = h.reads
    const beat = beatNow(cut, now)
    const beats = beat.index + beat.phase
    if (beats >= 40) return h.rect.style({ fill: "#FFFFFF" }).geometry(full)
    const white = Animation.progress(beats, { from: 38.5, to: 40, easing: Easing.easeIn })
    const flash = beats >= montage.from && beats < montage.to && beat.index % 2 === 1
    const dropped = Video.since(now, drop)
    // A look from earlier in the trip is drawn as its own shot was: over the whole frame.
    return h.group
      .overlap({ fit: "expand" })
      .children(
        flash ? Flashback(h, now, cut, beat.index, beat.phase * beat.frames) : Peak(h, now, cut, drop),
        Vignette(h, 0.5),
        h.rect
          .style({ fill: "#FFFFFF", opacity: Math.max(white, dropped >= 0 && dropped < 2 ? 0.9 : 0) })
          .geometry(full),
      )
  },
})

/** The cold open: a bar of the peak, from beat `avance` of its shot, at the tempo it's in there. */
export const Avance = Video.view({
  name: "Avance",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    return Option.match(Cut.find(h.reads.cut, Turbina), {
      onNone: () => h.group(),
      onSome: ({ props, ...shot }) => {
        const beat = Option.match(Cut.beat(h.reads.cut, shot.start), { onNone: () => 0, onSome: ({ bpm }) => 60 / bpm })
        return Video.at(h, { key: "avance", now: into(shot, now.fps, avance * beat + now.frame / now.fps) }, () =>
          Turbina(h, { key: "avance", props }),
        )
      },
    })
  },
})
