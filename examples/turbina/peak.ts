import { Easing, Animation, Cut, Moment, Space, Video } from "corte-video"
import { Option, Schema } from "effect"
import { Bungee } from "./fonts.ts"
import { mill } from "./act1.ts"
import { Fractal } from "./fractal.ts"
import { beatNow, filmTime, frames, full, into, PampaView, pulse, TripView, Vignette } from "./look.ts"
import { Skin } from "./skin.ts"
import { Tele } from "./tele.ts"
import { avance } from "./timeline.ts"
import { acidSky, Bit, Manada, Muuu } from "./trip.ts"
import { air, models, type Entry, fenceAlong, groundAt, type Vec3, windmill } from "./world.ts"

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

/**
 * How far the fan has turned, in degrees, `seconds` into the shot: a third of a turn a second as it
 * starts, then faster and faster, five turns in its first second and hundreds a second by its
 * last.
 */
const spinAt = (seconds: number) => {
  const s = Math.max(0, seconds)
  return 360 * (s / 3 + 4 * s ** 2 + 0.6 * s ** 3.2)
}

/** The beats the flashbacks come back on, the one the turbine swallows the trip on, and the one it's all white by. */
const montage = { from: 16, to: 36 }
const swallow = 36
const white = 40

/** How the turbine's name lands: a third past its size, and back, ringing. */
const slam = Easing.spring({ overshoot: 0.31 })

/** The turbine `seconds` into its shot, and its name, `dropped` seconds since it's heard. */
const turbineThings = (seconds: number, dropped: number, kick: number, time: number): Array<Entry> => {
  // The windmill becomes the turbine from two seconds in.
  const morph = Animation.progress(seconds, { from: 2, to: 3.2 }, { easing: Easing.easeInOut })
  const spin = spinAt(seconds)
  const title = Animation.progress(dropped, { from: 0, to: 0.85 }, { easing: slam })
  const out: Array<Entry> = [
    Space.tags
      .mesh(models.turbine)
      .position(hub)
      .rotation([0, facing, spin * 1.3])
      .scale(Math.max(0.001, morph * 1.25))
      .material({ color: "#E9E4F2", roughness: 0.12, metalness: 1 }),
    Space.tags
      .mesh(models.cowl)
      .position(along(hub, front, -0.3))
      .rotation([0, facing, 0])
      .scale(Math.max(0.001, morph * 1.25))
      .material({ color: "#B9B2C8", roughness: 0.2, metalness: 1 }),
    Space.tags
      .mesh(models.ball)
      .position(along(hub, front, 0.3))
      .scale(0.5 * morph)
      .shadow(false)
      .material({ color: `hsl(${time * 210} 100% 60%)`, emission: 3 + 4 * kick }),
  ]
  if (dropped >= 0) {
    out.push(
      Space.tags.group
        .position(along([hub[0], hub[1] - 1.55, hub[2]], front, 5.2))
        .rotation([4 * Math.sin(seconds / 0.3), facing + 4 * Math.sin(seconds * 2.3), 2 * Math.sin(seconds * 4.3)])
        .scale(Math.max(0.001, 1.35 * title * (1 + 0.06 * kick)))
        .children(
          Space.tags.text
            .geometry({ font: Bungee, depth: 0.32, spacing: 0.02 })
            .material({ color: "#FFC93C", roughness: 0.22, metalness: 1, emission: 0.08 + 0.35 * kick })
            .children("TURBINA"),
        ),
    )
  }
  return out
}

/** The peak's world `seconds` into its shot, `dropped` seconds since the turbine's name is heard. */
const peakWorld = (seconds: number, dropped: number, kick: number, time: number, camera: Space.Camera) => {
  const morph = Animation.progress(seconds, { from: 2, to: 3.2 }, { easing: Easing.easeInOut })
  const tower = windmill({ ...mill, spin: spinAt(seconds), fan: morph < 1 })
  return air(
    acidSky(1),
    camera,
    [groundAt("#C86FD8"), tower, ...fenceAlong(-22, -60, 60), ...turbineThings(seconds, dropped, kick, time)],
    {
      bloom: { strength: 1.2, threshold: 0.79, radius: 40 },
      lights: Array.from({ length: 4 }, (_, index) =>
        Space.tags.pointLight
          .position(along(along(hub, front, 3), side, (index - 1.5) * 4))
          .style({ color: `hsl(${index * 90 + time * 270} 100% 60%)`, intensity: 2 + 6 * kick, range: 14 }),
      ),
    },
  )
}

/**
 * The camera at `now` of the shot, the music `beats` in: up to the turbine, back from it until its
 * name lands, at `drop`, round it until the swallow, then into it.
 */
const cameraAt = (now: Video.Now, beats: number, kick: number, drop: Moment.Moment): Space.Camera => {
  // A shake that changes on every frame.
  const frame = Math.round(Video.frame(now))
  const shake: Vec3 = [
    0.08 * kick * (Animation.random(5, frame) - 0.5),
    0.08 * kick * (Animation.random(6, frame) - 0.5),
    0,
  ]
  if (now.age < 2) {
    const t = now.age / 2
    return {
      position: along(along([hub[0], 1.4 + 2 * t, hub[2]], front, 10 - 3 * t), side, 2 - 2 * t),
      target: hub,
      projection: { kind: "perspective", fov: 50 },
    }
  }
  if (beats < swallow) {
    const pull = Animation.progress(now, { start: "2 seconds", end: drop }, { easing: Easing.easeInOut })
    const distance = lerp(7, 10.5, pull)
    const sway = 1.2 * Math.sin(now.age * 1.2)
    const position = along(along([hub[0], hub[1] - 0.6, hub[2]], front, distance), side, sway)
    return {
      position: [position[0] + shake[0], position[1] + shake[1], position[2]],
      target: along([hub[0], hub[1] - 0.8, hub[2]], front, 2),
      projection: { kind: "perspective", fov: 48 },
    }
  }
  // Into the core, over the four beats to white.
  const t = Easing.evaluate(
    Easing.easeIn,
    Animation.progress(beats, { from: swallow, to: white }, { easing: Easing.easeOut }),
  )
  return {
    position: along([hub[0], hub[1] - 0.6 * (1 - t), hub[2]], front, lerp(10.5, 0.6, t)),
    target: hub,
    up: [Math.sin(t * 6) * side[0], Math.cos(t * 6), Math.sin(t * 6) * side[2]],
    projection: { kind: "perspective", fov: 48 + 40 * t },
  }
}

const Turbine = Space.view({
  name: "Turbine",
  props: Schema.Struct({ drop: Moment.Moment, kick: Schema.Finite, time: Schema.Finite, camera: Space.Camera }),
  reads: { time: Video.Time },
  view: (h) =>
    peakWorld(h.reads.time.age, Video.since(h.reads.time, h.props.drop), h.props.kick, h.props.time, h.props.camera),
})

/** The turbine and its name, with the fan blurred as it spins. */
const Peak = (h: Video.H, now: Video.Now, cut: Cut.Shape, drop: Moment.Moment) => {
  const time = filmTime(now)
  const beat = beatNow(cut, now)
  const beats = beat.index + beat.phase
  const kick = pulse(cut, now, 0.15)
  const dropped = Video.since(now, drop)
  // The camera shakes on the beat, for less than the lights flash.
  const camera = cameraAt(now, beats, pulse(cut, now, 0.1), drop)
  const world = Turbine(h, { props: { drop, kick, time, camera } })
  const swirl =
    beats >= swallow ? 6 * Animation.progress(beats, { from: swallow, to: white }, { easing: Easing.easeIn }) ** 2 : 0
  return TripView(
    h,
    {
      t: time,
      swirl: swirl + (dropped >= 0 ? 0.15 * Math.sin(now.age * 3.75) : 0),
      split: 0.004 + 0.012 * kick,
      acid: dropped >= 0 ? 0.08 + 0.25 * kick : 0.1,
      bands: 1.5,
      hue: time * 1.5,
      zoom: 1 + 0.07 * kick + 1.5 * (swirl / 6),
      kaleido: beats >= 28 && beats < swallow ? 8 : 0,
      spin: time,
    },
    [
      PampaView(h, world, {
        skin: Skin(h, { seconds: now.age, missing: 1, rainbow: 0.8, hue: time * 240, eyes: "spiral" }),
      }).shutter({ samples: 5, open: 0.7 }),
    ],
  )
}

/**
 * A look from earlier in the trip, and how many seconds into its shot it's at its wildest: a
 * different moment for each beat it comes back on.
 *
 * These are exact on purpose, in thirtieths of a second and, for Muuu and Tele, from a third of
 * one: each look strobes, snaps and loops on its own beat, so a moment a hair earlier or later is
 * another picture.
 */
interface Flash {
  readonly view: typeof Manada | typeof Bit | typeof Muuu | typeof Tele | typeof Fractal
  readonly from: (beat: number) => number
}
const flashes: readonly [Flash, ...Array<Flash>] = [
  { view: Manada, from: (beat) => 10 + ((beat * 7) % 50) / 30 },
  { view: Bit, from: (beat) => 4 + ((beat * 13) % 100) / 30 },
  { view: Muuu, from: (beat) => 10 / 3 + ((beat * 11) % 120) / 30 },
  { view: Tele, from: (beat) => 4 / 3 + ((beat * 17) % 200) / 30 },
  { view: Fractal, from: (beat) => 5 + ((beat * 5) % 80) / 30 },
]

/**
 * Every other beat of the montage, a look from earlier in the trip, drawn at a moment of its own
 * shot, `since` seconds into the beat.
 */
const Flashback = (h: Video.H, now: Video.Now, cut: Cut.Shape, index: number, since: number) => {
  const flash = flashes[Math.floor(index / 2) % flashes.length] ?? flashes[0]
  return Option.match(Cut.find(cut, flash.view), {
    onNone: () => h.group(),
    onSome: (shot) => {
      const then = into(shot, now.fps, flash.from(index) + since)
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
    if (beats >= white) return h.rect.style({ fill: "#FFFFFF" }).geometry(full)
    const whiting = Animation.progress(beats, { from: 38.5, to: white }, { easing: Easing.easeIn })
    const flash = beats >= montage.from && beats < montage.to && beat.index % 2 === 1
    // A look from earlier in the trip is drawn as its own shot was: over the whole frame.
    return h.group.overlap({ fit: "expand" }).children(
      flash ? Flashback(h, now, cut, beat.index, beat.phase * beat.seconds) : Peak(h, now, cut, drop),
      Vignette(h, 0.5),
      // White as the tape stops, and a flash of it, two frames, as the name lands.
      h.rect
        .style({
          fill: "#FFFFFF",
          opacity: Math.max(whiting, Video.within(now, { start: drop, length: frames(now, 2) }) ? 0.9 : 0),
        })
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
        return Video.at(h, { key: "avance", now: into(shot, now.fps, avance * beat + now.age) }, () =>
          Turbina(h, { key: "avance", props }),
        )
      },
    })
  },
})
