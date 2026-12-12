import { Easing, Animation, Moment, type Space, Video } from "corte-video"
import { Context, Layer, Schema } from "effect"
import { filmTime, frameBox, full, PampaView, Vignette } from "./look.ts"
import { Said, Walk } from "./script.ts"
import { glitching } from "./sounds.ts"
import { Skin, type Eyes } from "./skin.ts"
import { LowerThird } from "./text.ts"
import { fps } from "./timeline.ts"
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
/** A few cows near enough to see grazing, for "fifty-four million", each nodding at its own pace, `seconds` into the shot. */
const nearHerd = (seconds: number): Array<Entry> =>
  Array.from({ length: 11 }, (_, index) => {
    const x = 18 + (Animation.random(71, index, 0) - 0.5) * 14
    const z = -11 + (Animation.random(71, index, 1) - 0.5) * 12
    return cow({
      position: [x, 0, z],
      heading: Animation.random(71, index, 2) * 360,
      graze: 7 + 4 * Math.sin(seconds / (0.3 + 0.03 * index) + index),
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

/** The pampa wide, then, half a second before its line, the herd up close until the shot ends. */
export const Pampas = Video.view({
  name: "Pampas",
  props: Schema.Struct({ herd: Said }),
  reads: { time: Video.Time },
  view: (h) => {
    const { herd } = h.props
    const now = h.reads.time
    const hero = cow({ position: [0, 0, 0], heading: 120, graze: 7 + 3 * Math.sin(now.age * 2.7), texture: "skin" })
    // The cut to the herd comes half a second before its line: the camera drifts in over the pampa
    // until it, and along the herd from it until the shot ends.
    const cut = Moment.subtract(herd.start, "0.5 seconds")
    const pampa: Video.Window = { end: cut }
    const cows: Video.Window = { start: cut }
    const wide = Video.within(now, pampa)
    const camera: Space.Camera = wide
      ? {
          position: lerp3([17, 1.6, 27], [11, 1.9, 17], Animation.progress(now, pampa, { easing: Easing.easeInOut })),
          target: lerp3([-5, 3, -14], [-6, 3.4, -14], Animation.progress(now, pampa)),
          projection: perspective(46),
        }
      : {
          position: lerp3([31, 1.25, 1], [29.5, 1.3, 0], Animation.progress(now, cows)),
          target: lerp3([19, 0.8, -11], [18, 0.8, -11.5], Animation.progress(now, cows)),
          projection: perspective(30),
          focus: { blur: 0.012 },
        }
    const world = air(
      dawn,
      camera,
      landscape([hero, ...(wide ? [] : nearHerd(now.age))], { spin: spinAt(filmTime(now)) }),
    )
    return h.group(
      PampaView(h, world, { skin: Skin(h, { seconds: now.age }) }),
      Vignette(h, 0.5),
      Video.during(h, { start: "1 second", end: "5.75 seconds" }, (named) =>
        LowerThird(h, named, { title: "THE PAMPAS", subtitle: "Buenos Aires Province, Argentina" }),
      ),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// Spot, and her triangles.

const spotSize = 1.75
const spotHeading = heading([0, 0, 0], [3, 0, 0.4])
/** How far down her head is as she grazes, `seconds` into her shot. */
const grazeAt = (seconds: number) => 6 + 3.5 * Math.sin(seconds / 0.3)
/**
 * Her eyes, `open` but for the blinks that start at each of `at`, a mark of the film or a time into
 * the shot: a blink is her eyes closed for 0.15 seconds.
 */
const blinkAt = (now: Video.Now, at: ReadonlyArray<Video.Edge>, open: Eyes = "plain"): Eyes =>
  at.some((start) => Video.within(now, { start, length: "0.15 seconds" })) ? "closed" : open

/** Closing in on her through the whole shot. */
const spotCamera = (now: Video.Now): Space.Camera => ({
  position: lerp3([3.5, 1.3, 2.5], [2.85, 1.15, 1.85], Animation.progress(now, {}, { easing: Easing.easeOut })),
  target: [0, 0.78, 0],
  projection: perspective(30),
})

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
    // Her lines come up as the narrator starts counting them, and fade over a second once he has
    // said she doesn't.
    const lines =
      Animation.progress(now, { start: counted.start, length: "0.3 seconds" }, { easing: Easing.easeOut }) *
      (1 -
        Animation.progress(
          now,
          { start: Moment.add(know.start, "0.6 seconds"), length: "1 second" },
          { easing: Easing.easeOut },
        ))
    const { d: wire, count: triangles } = lines > 0 ? wireAt(mesh, now, counted.start) : { d: "", count: 0 }
    const hero = cow({ position: [0, 0, 0], heading: spotHeading, graze: grazeAt(now.age), texture: "skin" })
    const world = air(morning, spotCamera(now), landscape([hero], { spin: spinAt(filmTime(now)) }))
    // The count runs up to all of them in two and a half seconds.
    const count = Math.round(
      5856 * Animation.progress(now, { start: counted.start, length: "2.5 seconds" }, { easing: Easing.easeOut }),
    )
    return h.group(
      h.group
        .geometry(full)
        .style({ color: { brightness: 1 - 0.35 * lines } })
        .children(
          PampaView(h, world, {
            skin: Skin(h, { seconds: now.age, eyes: blinkAt(now, ["3.2 seconds", "10 seconds", "11.7 seconds"]) }),
          }),
        ),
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
      // Her name, until her triangles are counted.
      Video.during(h, { start: "0.9 seconds", end: counted.start }, (named) =>
        LowerThird(h, named, { title: "SPOT", subtitle: "Bos taurus triangulatus" }),
      ),
    )
  },
})

/**
 * Spot's wire at a moment of her shot: her triangles that face the camera, swept in from the top
 * over the 1.4 seconds from `counted`, where the narrator starts counting them.
 */
const wireAt = (mesh: Wire.Wire, now: Video.Now, counted: Moment.Moment): Wire.Drawing => {
  const sweep =
    1080 * Animation.progress(now, { start: counted, length: "1.4 seconds" }, { easing: Easing.easeInOut }) + 40
  return Wire.draw(
    mesh,
    spotCamera(now),
    frameBox,
    { position: [0, 0, 0], rotation: [0, spotHeading, 0] },
    { rotation: [-grazeAt(now.age), 0, 0] },
    sweep,
  )
}

// ---------------------------------------------------------------------------------------------
// The cube that isn't textured.

export const cubeAt: Vec3 = [1.7, 0.2, -1.3]

/**
 * The missing texture, glowing and glitching where it sits, `seconds` into a clock of its own:
 * the hum's where it hums, and any other where there's more than one, so they don't glitch as one.
 */
export const missing = (seconds: number, at: Vec3 = cubeAt): Entry => {
  const glitch = glitching(seconds)
  // While it glitches it twitches: somewhere new on every frame of the film.
  const jitter = glitch ? 0.04 * (Animation.random(89, Math.round(seconds * fps)) - 0.5) : 0
  return {
    mesh: "cube",
    position: [at[0] + jitter, at[1] + 0.03 * Math.sin(seconds * 2.1), at[2]],
    rotation: [0, seconds * 48, glitch ? 8 : 0],
    scale: glitch ? [1.15, 0.9, 1.1] : 1,
    color: "#FFFFFF",
    texture: "checker",
    // Unlit, as engines draw what they couldn't load: flat, the same in any light, and glowing.
    material: { unlit: true, emission: 0.15 + 0.35 * Math.abs(Math.sin(seconds * 4.3)) + (glitch ? 0.6 : 0) },
  }
}

const startHeading = spotHeading
const towardCube = heading([0, 0, 0], cubeAt)

/** The marks of the cube shot that Spot moves by. */
interface Noticing {
  /** She notices the cube. */
  readonly wide: Moment.Moment
  /** She walks to it. */
  readonly walk: Moment.Range
  /** She's told not to. */
  readonly dont: Moment.Moment
  /** She bites it. */
  readonly bite: Moment.Moment
}

/**
 * Where Spot is in the cube shot, `now`: grazing until she notices the cube, then turning, walking
 * to it for as long as her walk lasts, and putting her head down, `down` from 0 to 1, from a moment
 * after she's told not to until she bites.
 */
const spotWalk = (now: Video.Now, { wide, walk: walked, dont, bite }: Noticing) => {
  // Seconds since she noticed it: her head comes up from where it was then.
  const noticed = Video.since(now, wide)
  const turn = Animation.progress(
    now,
    { start: Moment.add(wide, "0.25 seconds"), length: "0.8 seconds" },
    { easing: Easing.easeInOut },
  )
  const walk = Animation.progress(now, walked, { easing: Easing.easeInOut })
  const down = Animation.progress(
    now,
    { start: Moment.add(dont, "0.25 seconds"), end: bite },
    { easing: Easing.easeIn },
  )
  const distance = Math.hypot(cubeAt[0], cubeAt[2]) - 1.25
  const direction = [cubeAt[0], cubeAt[2]].map((value) => value / Math.hypot(cubeAt[0], cubeAt[2]))
  const step = Math.sin(now.age / 0.15)
  const moving = walk > 0 && walk < 1
  // It's up in 0.4 seconds, and stays up until she's told.
  const up = Animation.progress(now, { start: wide, length: "0.4 seconds" }, { easing: Easing.easeOut })
  return {
    position: [
      (direction[0] ?? 0) * distance * walk,
      moving ? 0.03 * Math.abs(step) : 0,
      (direction[1] ?? 0) * distance * walk,
    ] as Vec3,
    heading: lerp(startHeading, towardCube, turn),
    graze: noticed < 0 ? grazeAt(now.age) : down > 0 ? 22 * down : lerp(grazeAt(now.age - noticed), 0, up),
    roll: moving ? 2 * step : 0,
    down,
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
    if (Video.within(now, { start: bite })) return h.rect.style({ fill: "#000000" }).geometry(full)
    // The cube keeps time with its hum: seconds since the camera finds it.
    const cube = Video.since(now, found)
    const looking = Video.within(now, { start: pov })
    const { down, ...walk } = spotWalk(now, { wide, walk: walked, dont: dont.start, bite })
    const hero = cow({ ...walk, texture: "skin" })
    // Wide-eyed from half a second after she notices it, with a blink as the cube first sees her.
    const eyes: Eyes = Video.within(now, { start: Moment.add(wide, "0.5 seconds") })
      ? blinkAt(now, [Moment.add(pov, "0.3 seconds")], "wide")
      : blinkAt(now, ["2 seconds"])
    let camera: Space.Camera
    if (Video.within(now, { end: found })) {
      // On Spot, drifting in until the camera finds the cube.
      camera = {
        position: lerp3([4.6, 1.5, 3.6], [4.2, 1.45, 3.2], Animation.progress(now, { end: found })),
        target: [0.6, 0.6, -0.4],
        projection: perspective(36),
      }
    } else if (Video.within(now, { end: wide })) {
      camera = {
        position: lerp3(
          [cubeAt[0] + 0.75, 0.24, cubeAt[2] + 0.95],
          [cubeAt[0] + 0.55, 0.22, cubeAt[2] + 0.7],
          Animation.progress(now, { start: found, end: wide }, { easing: Easing.easeInOut }),
        ),
        target: [cubeAt[0], cubeAt[1] + 0.02, cubeAt[2]],
        projection: perspective(34),
        focus: { blur: 0.03 },
      }
    } else if (!looking) {
      camera = {
        position: [4.8, 1.0, 1.2],
        target: lerp3([0.6, 0.6, -0.4], [1.0, 0.5, -0.8], Animation.progress(now, { start: wide, end: pov })),
        projection: perspective(38),
      }
    } else {
      // The cube's view: Spot's face, coming down to it.
      const head: Vec3 = [walk.position[0], 1.05 - 0.4 * down, walk.position[2]]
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
    return h.group(PampaView(h, world, { skin: Skin(h, { seconds: now.age, eyes }) }), Vignette(h, looking ? 0.6 : 0.4))
  },
})
