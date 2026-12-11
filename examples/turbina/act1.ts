import { Easing, Animation, Moment, type Space, Video } from "corte-video"
import { Context, Layer, Schema } from "effect"
import { filmTime, frameBox, full, PampaView, Vignette } from "./look.ts"
import { Said, Walk } from "./script.ts"
import { glitching } from "./sounds.ts"
import { Skin, type Eyes } from "./skin.ts"
import { LowerThird } from "./text.ts"
import * as Wire from "./wire.ts"
import {
  air,
  cow,
  dawn,
  type Entry,
  fenceAlong,
  groundAt,
  heading,
  herd,
  morning,
  scatter,
  tankAt,
  type Vec3,
  windmill,
} from "./world.ts"
import { Mono } from "./fonts.ts"

// Act one: a nature documentary. The pampa at dawn, Spot, and what someone forgot to load.

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
]

export const mill = { position: [-7, 0, -12] as Vec3, facing: 25 }
/** The fan turns slowly in a dawn breeze, a fifth of a turn a second: at a time of the film, in seconds. */
export const spinAt = (seconds: number) => seconds * 72

// What doesn't move: placed once.
const grassNear = scatter([0, 0, 0], 34, 650, 1.1, 1)
const herdFar = herd(220, 26, 130)
const fence = fenceAlong(-22, -90, 90)
const tank = tankAt([-1.5, 0, -15])
/** A few cows near enough to see grazing, for "fifty-four million". */
const nearHerd = (frame: number): Array<Entry> =>
  Array.from({ length: 11 }, (_, index) => {
    const x = 18 + (Animation.random(71, index, 0) - 0.5) * 14
    const z = -11 + (Animation.random(71, index, 1) - 0.5) * 12
    return cow({
      position: [x, 0, z],
      heading: Animation.random(71, index, 2) * 360,
      graze: 7 + 4 * Math.sin(frame / (9 + index) + index),
    })
  })

/** The pampa round Spot: the windmill, the tank, the fence, the grass and the herd. */
export const landscape = (
  extra: ReadonlyArray<Entry>,
  {
    spin,
    ground = "#FFFFFF",
    clear = [],
  }: {
    /** How far the windmill has turned, in degrees. */
    readonly spin: number
    readonly ground?: string
    /** Places to keep the grass off, each with how far round it. */
    readonly clear?: ReadonlyArray<readonly [number, number, number]>
  },
): Array<Entry> => [
  groundAt(ground),
  windmill({ ...mill, spin }),
  ...tank,
  ...fence,
  ...(clear.length === 0
    ? grassNear
    : grassNear.filter((entry) => {
        const at = entry.position ?? [0, 0, 0]
        return clear.every(([x, z, radius]) => Math.hypot(at[0] - x, at[2] - z) > radius)
      })),
  ...herdFar,
  ...extra,
]

const perspective = (fov: number) => ({ kind: "perspective", fov }) as const

// ---------------------------------------------------------------------------------------------
// The pampas.

/** The pampa wide, then, half a second before its line, the herd up close. */
export const Pampas = Video.view({
  name: "Pampas",
  props: Schema.Struct({ herd: Said }),
  reads: { time: Video.Time },
  view: (h) => {
    const { herd } = h.props
    const now = h.reads.time
    const { frame } = now
    const hero = cow({ position: [0, 0, 0], heading: 120, graze: 7 + 3 * Math.sin(frame / 11), texture: "skin" })
    const close = Video.since(now, herd.start) + 15
    const wide = close < 0
    const t = wide ? Math.min(1, frame / 185) : close / 165
    const camera: Space.Camera = wide
      ? {
          position: lerp3([17, 1.6, 27], [11, 1.9, 17], Easing.evaluate(Easing.easeInOut, t)),
          target: lerp3([-5, 3, -14], [-6, 3.4, -14], t),
          projection: perspective(46),
        }
      : {
          position: lerp3([31, 1.25, 1], [29.5, 1.3, 0], t),
          target: lerp3([19, 0.8, -11], [18, 0.8, -11.5], t),
          projection: perspective(30),
          focus: { blur: 0.012 },
        }
    const world = air(
      dawn,
      camera,
      landscape([hero, ...(wide ? [] : nearHerd(frame))], { spin: spinAt(filmTime(now)) }),
    )
    return h.group(
      PampaView(h, world, [Skin(h, { frame })]),
      Vignette(h, 0.5),
      LowerThird(h, frame, { title: "THE PAMPAS", subtitle: "Buenos Aires Province, Argentina", from: 30, to: 172 }),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// Spot, and her triangles.

const spotSize = 1.75
const spotHeading = heading([0, 0, 0], [3, 0, 0.4])
const grazeAt = (frame: number) => 6 + 3.5 * Math.sin(frame / 9)
const blinkAt = (frame: number, at: ReadonlyArray<number>): Eyes =>
  at.some((start) => frame >= start && frame < start + 5) ? "closed" : "plain"

const spotCamera = (frame: number): Space.Camera => {
  const t = Math.min(1, frame / 380)
  return {
    position: lerp3([3.5, 1.3, 2.5], [2.85, 1.15, 1.85], Easing.evaluate(Easing.easeOut, t)),
    target: [0, 0.78, 0],
    projection: perspective(30),
  }
}

/** Spot's mesh, read from her file once, before the film is laid out: her shot passes it to her view. */
export class SpotMesh extends Context.Service<SpotMesh, Wire.Wire>()("turbina/SpotMesh") {
  static readonly layer = Layer.effect(
    SpotMesh,
    Wire.load(new URL("./assets/spot/spot_triangulated.obj", import.meta.url), spotSize),
  )
}

/** Spot, and her triangles, drawn over her while the narrator counts them, until she doesn't know. */
export const Spot = Video.view({
  name: "Spot",
  props: Schema.Struct({ mesh: Wire.Wire, triangles: Said, know: Said }),
  reads: { time: Video.Time },
  view: (h) => {
    const { mesh, triangles: counted, know } = h.props
    const now = h.reads.time
    const { frame } = now
    const counting = Video.since(now, counted.start)
    const lines =
      Animation.progress(counting, { from: 2, to: 10, easing: Easing.easeOut }) *
      (1 - Animation.progress(Video.since(now, know.start), { from: 18, to: 48, easing: Easing.easeOut }))
    const { d: wire, count: triangles } = lines > 0 ? wireAt(mesh, frame, counting) : { d: "", count: 0 }
    const hero = cow({ position: [0, 0, 0], heading: spotHeading, graze: grazeAt(frame), texture: "skin" })
    const world = air(morning, spotCamera(frame), landscape([hero], { spin: spinAt(filmTime(now)) }))
    const count = Math.round(5856 * Animation.progress(counting, { from: 4, to: 74, easing: Easing.easeOut }))
    return h.group(
      h.group
        .geometry(full)
        .style({ color: { brightness: 1 - 0.35 * lines } })
        .children(PampaView(h, world, [Skin(h, { frame, eyes: blinkAt(frame, [96, 300, 352]) })])),
      lines <= 0
        ? h.group()
        : h.group.style({ opacity: lines }).children(
            h.group
              .style({ blur: 5, opacity: 0.7 })
              .children(h.path.source(wire).style({ stroke: { color: "#38E8FF", width: 2.2 } })),
            h.path.source(wire).style({ stroke: { color: "#B9F7FF", width: 0.9 } }),
            h.group
              .column({ gap: 0, padding: { left: 120, top: 58 } })
              .style({ shadow: { x: 0, y: 0, blur: 14, color: "#38E8FF", opacity: 0.8 } })
              .children(
                h.label.style({ fontSize: 120, fill: "#E8FCFF", font: Mono }).children(count.toLocaleString("en-US")),
                h.label.style({ fontSize: 34, fill: "#9EEFFF", font: Mono, letterSpacing: 10 }).children("TRIANGLES"),
                h.label
                  .style({ fontSize: 24, fill: "#6FD3E6", font: Mono, letterSpacing: 4 })
                  .children(`${triangles} facing the camera`),
              ),
          ),
      Vignette(h, 0.4),
      LowerThird(h, frame, { title: "SPOT", subtitle: "Bos taurus triangulatus", from: 26, to: 140 }),
    )
  },
})

/** Spot's wire at a frame of her shot, `counting` frames since they're counted: her triangles that face the camera, swept in from the top. */
const wireAt = (mesh: Wire.Wire, frame: number, counting: number): Wire.Drawing => {
  const sweep = 1080 * Animation.progress(counting, { from: 2, to: 42, easing: Easing.easeInOut }) + 40
  return Wire.draw(
    mesh,
    spotCamera(frame),
    frameBox,
    { position: [0, 0, 0], rotation: [0, spotHeading, 0] },
    { rotation: [-grazeAt(frame), 0, 0] },
    sweep,
  )
}

// ---------------------------------------------------------------------------------------------
// The cube that isn't textured.

export const cubeAt: Vec3 = [1.7, 0.2, -1.3]

/** The missing texture, glowing and glitching where it sits. */
export const missing = (frame: number, at: Vec3 = cubeAt): Entry => {
  const glitch = glitching(frame)
  const jitter = glitch ? 0.04 * (Animation.random(89, frame) - 0.5) : 0
  return {
    mesh: "cube",
    position: [at[0] + jitter, at[1] + 0.03 * Math.sin(frame / 14), at[2]],
    rotation: [0, frame * 1.6, glitch ? 8 : 0],
    scale: glitch ? [1.15, 0.9, 1.1] : 1,
    color: "#FFFFFF",
    texture: "checker",
    // Unlit, as engines draw what they couldn't load: flat, the same in any light, and glowing.
    material: { unlit: true, emission: 0.15 + 0.35 * Math.abs(Math.sin(frame / 7)) + (glitch ? 0.6 : 0) },
  }
}

const startHeading = spotHeading
const towardCube = heading([0, 0, 0], cubeAt)

/**
 * Where Spot is in the cube shot, `now`: grazing until she notices the cube, `noticed` frames ago,
 * then turning, walking to it for as long as `walked` says, and putting her head down when told not
 * to, `told` frames ago.
 */
const spotWalk = (now: Video.Now, noticed: number, walked: typeof Walk.Type, told: number) => {
  const { frame } = now
  const turn = Animation.progress(noticed, { from: 7, to: 31, easing: Easing.easeInOut })
  const walk = Moment.progress(now.at, { from: walked.start, to: walked.end, easing: Easing.easeInOut })
  const distance = Math.hypot(cubeAt[0], cubeAt[2]) - 1.25
  const direction = [cubeAt[0], cubeAt[2]].map((value) => value / Math.hypot(cubeAt[0], cubeAt[2]))
  const step = Math.sin(frame / 4.5)
  const moving = walk > 0 && walk < 1
  return {
    position: [
      (direction[0] ?? 0) * distance * walk,
      moving ? 0.03 * Math.abs(step) : 0,
      (direction[1] ?? 0) * distance * walk,
    ] as Vec3,
    heading: lerp(startHeading, towardCube, turn),
    graze:
      noticed < 0
        ? grazeAt(frame)
        : told < 8
          ? lerp(grazeAt(frame - noticed), 0, Animation.progress(noticed, { from: 0, to: 12, easing: Easing.easeOut }))
          : lerp(0, 22, Animation.progress(told, { from: 8, to: 26, easing: Easing.easeIn })),
    roll: moving ? 2 * step : 0,
  }
}

/**
 * The cube, found by the camera where its hum starts: close on it, then wide as Spot notices it and
 * walks to it, then its own view of her face coming down, until the bite, and black.
 */
export const Cubo = Video.view({
  name: "Cubo",
  props: Schema.Struct({
    found: Moment.Moment,
    wide: Moment.Moment,
    walk: Walk,
    pov: Moment.Moment,
    dont: Said,
    bite: Moment.Moment,
  }),
  reads: { time: Video.Time },
  view: (h) => {
    const { found, wide, walk: walked, pov, dont, bite } = h.props
    const now = h.reads.time
    const { frame } = now
    if (Video.since(now, bite) >= 0) return h.rect.style({ fill: "#000000" }).geometry(full)
    // The cube keeps time with its hum.
    const cube = Video.since(now, found)
    const noticed = Video.since(now, wide)
    const looking = Video.since(now, pov)
    const told = Video.since(now, dont.start)
    const walk = spotWalk(now, noticed, walked, told)
    const hero = cow({ ...walk, texture: "skin" })
    const eyes: Eyes = noticed >= 15 ? (looking >= 10 && looking < 15 ? "closed" : "wide") : blinkAt(frame, [60])
    let camera: Space.Camera
    if (cube < 0) {
      camera = {
        position: lerp3([4.6, 1.5, 3.6], [4.2, 1.45, 3.2], Math.min(1, frame / 110)),
        target: [0.6, 0.6, -0.4],
        projection: perspective(36),
      }
    } else if (noticed < 0) {
      camera = {
        position: lerp3(
          [cubeAt[0] + 0.75, 0.24, cubeAt[2] + 0.95],
          [cubeAt[0] + 0.55, 0.22, cubeAt[2] + 0.7],
          Easing.evaluate(Easing.easeInOut, Math.min(1, cube / 105)),
        ),
        target: [cubeAt[0], cubeAt[1] + 0.02, cubeAt[2]],
        projection: perspective(34),
        focus: { blur: 0.03 },
      }
    } else if (looking < 0) {
      camera = {
        position: [4.8, 1.0, 1.2],
        target: lerp3([0.6, 0.6, -0.4], [1.0, 0.5, -0.8], Math.min(1, noticed / 75)),
        projection: perspective(38),
      }
    } else {
      // The cube's view: Spot's face, coming down to it.
      const head: Vec3 = [
        walk.position[0],
        1.05 - 0.4 * Animation.progress(told, { from: 8, to: 26, easing: Easing.easeIn }),
        walk.position[2],
      ]
      const away = [cubeAt[0] - walk.position[0], cubeAt[2] - walk.position[2]]
      const length = Math.hypot(away[0] ?? 0, away[1] ?? 0)
      const back = [(away[0] ?? 0) / length, (away[1] ?? 0) / length]
      camera = {
        position: [cubeAt[0] + (back[0] ?? 0) * 0.6, 0.5, cubeAt[2] + (back[1] ?? 0) * 0.6],
        target: head,
        projection: perspective(62),
        focus: { distance: 1.2, blur: 0.02 },
      }
    }
    const world = air(morning, camera, landscape([hero, missing(cube)], { spin: spinAt(filmTime(now)) }), {
      bloom: { strength: 0.7, threshold: 0.89, radius: 24 },
    })
    return h.group(PampaView(h, world, [Skin(h, { frame, eyes })]), Vignette(h, looking >= 0 ? 0.6 : 0.4))
  },
})
