import { Animation, Easing, Film, Kinematics, Space, Video } from "corte-video"
import { Gesture } from "corte-video/kit"
import { Duration } from "effect"
import { medium, regular } from "./art.ts"
import { pitch } from "./Fingering.ts"

// Two contacts held on moving parts. On the left, two of Astra's fingertips play hinged keys on a
// keyboard that tilts and drifts under them: the wrist leads to the next notes while both are
// still down, and they let go at different times. On the right, a foot steps from the floor onto
// a platform that slides and tilts, and stays planted on it. The keys, the platform, the fingers
// and the leg are each placed once: the contacts come from the same placements that draw them.

const g = Space.tags
const skin = { color: "#bc8668", roughness: 0.62 }
const white = { color: "#efeadc", roughness: 0.53 }
const at = (seconds: number) => Duration.seconds(seconds)

/** What a revision can change: the keys' hinge, their height, and how far the wrist travels. */
export interface Setup {
  /** Where each key's hinge is, front to back, in the keyboard's units. */
  readonly pivot: number
  /** The height of a key's top above the keyboard. */
  readonly top: number
  /** How far the wrist leads toward the next notes, in keys. */
  readonly lead: number
}

export const asBuilt: Setup = { pivot: -0.73, top: 0.111, lead: 2 }

// The keyboard tilts toward the player and drifts, so a key's top moves with both its hinge and
// the keyboard it's on.
const keyboard = (age: number): Space.Placement => ({
  position: [0.05 * Math.sin(age * 1.3), 0.04 * Math.sin(age * 0.9), 0.06 * Math.sin(age * 0.7)],
  rotation: [7 + 3 * Math.sin(age * 1.1), -6 + 4 * Math.sin(age * 0.6), 2 * Math.sin(age * 0.8)],
})
const depth = 1.574
const keyHeight = 0.196
const keyAngle = 3.65
/** A white key hinged along its back edge, pressed by `pressure` from 0 to 1. */
const key = (setup: Setup, note: number, pressure: number): Space.Placement => ({
  position: [note * pitch, setup.top, setup.pivot],
  hinge: { axis: [1, 0, 0], angle: keyAngle * pressure, min: 0, max: keyAngle },
})
// Where a fingertip plays a key, in the key's own coordinates: on its top, a way in from its front.
const playing: Space.SurfacePoint = { point: [0, 0, depth - 0.62], normal: [0, 1, 0] }

interface Hit {
  readonly note: number
  readonly down: number
  readonly up: number
}
interface Finger {
  readonly knuckle: Space.Vec3
  readonly links: Kinematics.Reach3DOptions["links"]
  readonly pad: number
  readonly hits: readonly [Hit, Hit]
}
// The index and middle fingers, as on Astra's hands: knuckles on the palm's front edge, three
// links each, the last joint bending about two thirds as far as the middle one.
const fingers: readonly [Finger, Finger] = [
  {
    knuckle: [-0.1, -0.02, -0.5],
    links: [
      { length: 0.25 },
      { length: 0.16, jointAngle: { min: 0, max: 105 } },
      { length: 0.12, jointAngle: { min: -8, max: 85 }, share: 0.67 },
    ],
    pad: 0.077,
    hits: [
      { note: 0, down: 0.55, up: 2.05 },
      { note: 2, down: 3.15, up: 3.95 },
    ],
  },
  {
    knuckle: [0.1, -0.01, -0.53],
    links: [
      { length: 0.26 },
      { length: 0.17, jointAngle: { min: 0, max: 105 } },
      { length: 0.12, jointAngle: { min: -8, max: 85 }, share: 0.67 },
    ],
    pad: 0.077,
    hits: [
      { note: 2, down: 0.85, up: 1.7 },
      { note: 4, down: 3.35, up: 4.1 },
    ],
  },
]

// The wrist leads: it starts toward the next notes while both fingertips are still down.
const palm = (setup: Setup, time: Video.Now): Space.Placement => {
  const lead = Animation.progress(time, { start: at(1.3), end: at(3) }, { easing: Easing.easeInOut })
  const x = 0.22 + lead * setup.lead * pitch
  return {
    position: [x, 0.47 + 0.03 * Math.sin(time.age * 2.3), 1.08 - 0.05 * lead],
    rotation: [-12, 4 - 6 * lead, -3 + 5 * lead],
  }
}

/** One finger's press and the chain that holds its tip there, at this frame. */
const play = (setup: Setup, time: Video.Now, finger: Finger, hand: Space.Placement) => {
  const board = keyboard(time.age)
  const presses = finger.hits.map((hit) => Gesture.press({ time, down: at(hit.down), up: at(hit.up), hover: 0.09 }))
  const [first] = finger.hits
  // Between its two notes, lifted, the finger travels from one key to the next.
  const travel = Gesture.step({ time, lift: at(first.up + 0.12), plant: at(first.up + 0.7), height: 0.03 })
  const tops = finger.hits.map((hit, index) =>
    Space.surfacePoint([board, key(setup, hit.note, presses[index]?.pressure ?? 0)])(playing),
  )
  const [from, to] = [tops[0] ?? playing, tops[1] ?? playing]
  const mix = (a: Space.Vec3, b: Space.Vec3): Space.Vec3 => [
    a[0] + (b[0] - a[0]) * travel.travel,
    a[1] + (b[1] - a[1]) * travel.travel,
    a[2] + (b[2] - a[2]) * travel.travel,
  ]
  const lifted = Math.min(...presses.map((press) => press.clearance))
  // The knuckles point up and back from the palm.
  const root = Space.placement([hand])(finger.knuckle)
  const back = Space.surfacePoint([hand])({ point: finger.knuckle, normal: [0, 1, 0.45] }).normal
  const pose = Kinematics.reach3D({
    root,
    links: finger.links,
    bend: back,
    target: { point: mix(from.point, to.point), normal: mix(from.normal, to.normal), clearance: finger.pad + lifted + travel.clearance },
  })
  return { pose, presses, touching: presses.some((press) => press.touching) }
}

/** Everything the keyboard panel draws and reports at this frame. */
export const piano = (time: Video.Now, setup: Setup = asBuilt) => {
  const hand = palm(setup, time)
  const played = fingers.map((finger) => play(setup, time, finger, hand))
  const pressure = new Map<number, number>()
  fingers.forEach((finger, index) =>
    finger.hits.forEach((hit, which) => {
      const p = played[index]?.presses[which]?.pressure ?? 0
      pressure.set(hit.note, Math.max(pressure.get(hit.note) ?? 0, p))
    }),
  )
  return { board: keyboard(time.age), hand, played, pressure }
}

const Piano = (time: Video.Now, setup: Setup) => {
  const { board, hand, played, pressure } = piano(time, setup)
  const keys = Array.from({ length: 11 }, (_, index) => {
    const note = index - 3
    return g.group
      .placement(key(setup, note, pressure.get(note) ?? 0))
      .children(
        g.box
          .geometry({ width: 0.205, height: keyHeight, depth, radius: 0.012, segments: 3 })
          .position([0, -keyHeight / 2, depth / 2])
          .material(white),
      )
  })
  const fingertips = played.map(({ pose }, index) =>
    g.group(
      g.tube.geometry({ points: pose.points, radius: fingers[index]?.pad ?? 0.07, segments: 18 }).material(skin),
      ...pose.points.map((point, joint) =>
        g.sphere
          .geometry({ segments: 20 })
          .scale(2 * (fingers[index]?.pad ?? 0.07) * (joint === 0 ? 1.18 : 1.02))
          .position(point)
          .material(skin),
      ),
      // The nail rides the last link, on the side its joints point to.
      ...pose.links.slice(-1).map((link) =>
        g.group
          .placement(link)
          .children(
            g.sphere
              .geometry({ segments: 16 })
              .scale([0.1, 0.08, 0.03])
              .position([0, link.length * 0.7, 0.062])
              .material({ color: "#e7c0a8", roughness: 0.3 }),
          ),
      ),
    ),
  )
  return g.world
    .camera({ position: [3.3, 1.9, 1.9], target: [0.45, 0.2, 0.3], projection: { kind: "perspective", fov: 32 } })
    .environment({
      background: "#15181f",
      light: { direction: [-0.3, 1, 0.5], ambient: 0.2, shadow: { softness: 0.03 } },
      exposure: -0.4,
    })
    .children(
      g.group.placement(board).children(
        g.box
          .geometry({ width: 2.9, height: 0.4, depth: 2.2, radius: 0.05 })
          .position([0.22, -0.26, 0.05])
          .material({ color: "#11131c", roughness: 0.4 }),
        ...keys,
      ),
      g.group.placement(hand).children(
        g.sphere.geometry({ segments: 32 }).scale([0.62, 0.2, 0.66]).position([0, 0, -0.22]).material(skin),
        g.tube
          .geometry({ points: [[0, 0, 0.05], [0, 0.04, 0.6], [0, 0.1, 1.2]], radius: 0.19, segments: 24 })
          .material({ color: "#202431", roughness: 0.86 }),
      ),
      ...fingertips,
    )
}

// The platform slides along the floor and tilts on a hinge, on a stage that is itself turned.
const stage: Space.Placement = { rotation: [0, -24, 0], position: [0, -0.4, 0] }
const platform = (age: number): Space.Placement => ({
  position: [0.45, 0.32, 0],
  slide: { axis: [1, 0, 0], travel: 0.5 * Math.sin(age * 1.4 - 1), min: -0.45, max: 0.45 },
  hinge: { axis: [0, 0, 1], angle: 9 * Math.sin(age * 1.9), min: -8, max: 8 },
})
const sole = 0.06
const thigh = 0.62
const shin = 0.6

/** The step and the leg that holds the foot on the platform, at this frame. */
export const stepping = (time: Video.Now) => {
  const step = Gesture.step({ time, lift: at(0.9), plant: at(1.6), height: 0.35 })
  const deck = platform(time.age)
  const floor = Space.surfacePoint([stage])({ point: [-0.5, 0, 0.12], normal: [0, 1, 0] })
  const top = Space.surfacePoint([stage, deck])({ point: [-0.05, 0.08, 0.12], normal: [0, 1, 0] })
  const mix = (a: Space.Vec3, b: Space.Vec3): Space.Vec3 => [
    a[0] + (b[0] - a[0]) * step.travel,
    a[1] + (b[1] - a[1]) * step.travel,
    a[2] + (b[2] - a[2]) * step.travel,
  ]
  // The hip sways as the body shifts its weight over the foot.
  const hip: Space.Vec3 = Space.placement([stage])([
    -0.4 + 0.42 * step.travel + 0.06 * Math.sin(time.age * 1.4 - 1),
    1.12 + 0.18 * step.travel + 0.04 * Math.sin(time.age * 2.1),
    0.1,
  ])
  const front = Space.surfacePoint([stage])({ point: [0, 0, 0], normal: [0, 0, 1] }).normal
  const target = { point: mix(floor.point, top.point), normal: mix(floor.normal, top.normal), clearance: sole + step.clearance }
  const leg = Kinematics.reach3D({
    root: hip,
    links: [{ length: thigh }, { length: shin, jointAngle: { min: 0, max: 150 } }],
    bend: front,
    target,
  })
  return { step, deck, leg, target, front }
}

const Step = (time: Video.Now) => {
  const { deck, leg, target, front } = stepping(time)
  const ankle = leg.points.at(-1) ?? leg.points[0]
  return g.world
    .camera({ position: [2.6, 1.7, 3.4], target: [0.1, 0.55, 0], projection: { kind: "perspective", fov: 38 } })
    .environment({
      background: "#15181f",
      light: { direction: [-0.4, 1, 0.6], ambient: 0.2, shadow: { softness: 0.03 } },
      exposure: -0.4,
    })
    .children(
      g.group.placement(stage).children(
        g.box.geometry({ width: 4, height: 0.1, depth: 2.4 }).position([0, -0.05, 0]).material({ color: "#2a2f3a" }),
        g.group
          .placement(deck)
          .children(
            g.box.geometry({ width: 1, height: 0.16, depth: 0.9, radius: 0.02 }).material({ color: "#7d8fa6", metalness: 0.2 }),
          ),
      ),
      g.sphere
        .geometry({ segments: 24 })
        .scale([0.5, 0.3, 0.34])
        .position(leg.points[0])
        .material({ color: "#202431", roughness: 0.86 }),
      g.tube.geometry({ points: leg.points, radius: 0.07, segments: 18 }).material(skin),
      ...leg.points.map((point) => g.sphere.geometry({ segments: 20 }).scale(0.16).position(point).material(skin)),
      // The foot lies flat on what it stands on, toward the stage's front.
      g.box
        .geometry({ width: 0.14, height: 2 * sole, depth: 0.32, radius: 0.03 })
        .position([ankle[0] + front[0] * 0.08, ankle[1], ankle[2] + front[2] * 0.08])
        .target([ankle[0] + front[0] * 2, ankle[1] + front[1] * 2, ankle[2] + front[2] * 2])
        .up(target.normal)
        .material({ color: "#202431", roughness: 0.8 }),
    )
}

// What each contact misses by, in thousandths of the world's unit, as the panels print it.
const thousandths = (value: number) => (Math.round(value * 100_000) / 100 + 0).toFixed(2)
const reading = (name: string, on: boolean, pose: Kinematics.Pose3D) =>
  `${name}  ${on ? "on" : "off"}  gap ${thousandths(pose.contact?.gap ?? 0)}  slip ${thousandths(pose.contact?.slip ?? 0)}  ${pose.reached ? "held" : `missed by ${thousandths(pose.miss)}`}`

const Panel = (h: Video.H, title: string, lines: ReadonlyArray<string>, world: Space.Picture) =>
  h.group
    .column({ gap: 10 })
    .geometry({ width: "fill", height: "fill" })
    .children(
      h.label.style({ fontSize: 30, fill: "#e8e4da", font: medium }).children(title),
      h.space(world).geometry({ width: "fill", height: "fill" }),
      ...lines.map((line) => h.label.style({ fontSize: 22, fill: "#a7b0bd" }).children(line)),
    )

export const ContactStudy = Video.view({
  name: "ContactStudy",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time
    const { played } = piano(time, asBuilt)
    const { leg, step } = stepping(time)
    return h.group
      .row({ gap: 24, padding: 32 })
      .style({ fill: "#0f1116" })
      .geometry({ width: "fill", height: "fill" })
      .children(
        Panel(
          h,
          "Fingertips on hinged keys, on a keyboard that tilts",
          played.map(({ pose, touching }, index) => reading(index === 0 ? "index" : "middle", touching, pose)),
          Piano(time, asBuilt),
        ),
        Panel(h, "A foot on a platform that slides and tilts", [reading("foot", step.planted, leg)], Step(time)),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 30 },
    defaultFont: regular,
    timeline: () => Film.shot(ContactStudy, { length: "4.6 seconds" }),
  }),
)
