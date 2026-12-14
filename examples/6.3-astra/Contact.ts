import { Animation, Easing, Film, Kinematics, Space, Video } from "corte-video"
import { Gesture } from "corte-video/kit"
import { Duration } from "effect"
import { medium, regular } from "./art.ts"
import { pitch } from "./Fingering.ts"

// Two contacts held on moving parts. On the left, two of Astra's fingertips play hinged keys on a
// keyboard that tilts and drifts under them: the wrist leads to the next notes while both are
// still down, and they let go at different times. On the right, a foot steps from the floor onto
// a platform that slides and tilts, and stays planted on it. Each finger is solved in the hand's
// coordinates and drawn inside the hand, the leg in the stage's, and every contact comes from the
// placements that draw the key or the platform.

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

interface Note {
  readonly note: number
  readonly down: number
  readonly up: number
}
// The index and middle fingers, as on Astra's hands: knuckles on the palm's front edge, three
// links each, the last joint bending about two thirds as far as the middle one.
const fingers = [
  {
    knuckle: [-0.1, -0.02, -0.5],
    lengths: [0.25, 0.16, 0.12],
    notes: [
      { note: 0, down: 0.55, up: 2.05 },
      { note: 2, down: 3.15, up: 3.95 },
    ],
  },
  {
    knuckle: [0.1, -0.01, -0.53],
    lengths: [0.26, 0.17, 0.12],
    notes: [
      { note: 2, down: 0.85, up: 1.7 },
      { note: 4, down: 3.35, up: 4.1 },
    ],
  },
] as const satisfies ReadonlyArray<{
  readonly knuckle: Space.Vec3
  readonly lengths: readonly [number, number, number]
  readonly notes: readonly [Note, Note]
}>
const joints = [
  { min: 0, max: 105 },
  { min: -8, max: 85, share: 0.67 },
] as const
const pad = 0.077

// The wrist leads: it starts toward the next notes while both fingertips are still down.
const palm = (setup: Setup, time: Video.Now): Space.Placement => {
  const lead = Animation.progress(time, { start: at(1.4), end: at(3.1) }, { easing: Easing.easeInOut })
  return {
    position: [0.22 + lead * setup.lead * pitch, 0.47 + 0.03 * Math.sin(time.age * 2.3), 1.08 - 0.05 * lead],
    rotation: [-12, 4 - 6 * lead, -3 + 5 * lead],
  }
}

/** Everything the keyboard panel draws and reports at this frame. */
export const piano = (time: Video.Now, setup: Setup = asBuilt) => {
  const board = keyboard(time.age)
  const hand = palm(setup, time)
  // A key's top as the key gives, in the hand's coordinates, where the fingers are solved.
  const top = (note: number) => (pressure: number) =>
    Space.surfacePoint([board, key(setup, note, pressure)], { in: [hand] })(playing)
  const played = fingers.map((finger) => {
    const tip = Gesture.touch({
      time,
      clearance: pad,
      hover: 0.09,
      holds: [
        { on: top(finger.notes[0].note), down: at(finger.notes[0].down), up: at(finger.notes[0].up) },
        { on: top(finger.notes[1].note), down: at(finger.notes[1].down), up: at(finger.notes[1].up) },
      ],
    })
    // The knuckles point up and back from the palm.
    const pose = Kinematics.reach3D({
      root: finger.knuckle,
      lengths: finger.lengths,
      joints,
      bend: [0, 1, 0.45],
      target: tip.target,
    })
    return { pose, tip, touching: tip.touching }
  })
  const pressure = new Map<number, number>()
  fingers.forEach((finger, index) =>
    finger.notes.forEach(({ note }, which) =>
      pressure.set(note, Math.max(pressure.get(note) ?? 0, played[index]?.tip.pressures[which] ?? 0)),
    ),
  )
  return { board, hand, played, pressure }
}

const Piano = (time: Video.Now, setup: Setup) => {
  const { board, hand, played, pressure } = piano(time, setup)
  const keys = Array.from({ length: 11 }, (_, index) => {
    const note = index - 3
    return g.group.placement(key(setup, note, pressure.get(note) ?? 0)).children(
      g.box
        .geometry({ width: 0.205, height: keyHeight, depth, radius: 0.012, segments: 3 })
        .position([0, -keyHeight / 2, depth / 2])
        .material(white),
    )
  })
  // Each finger is drawn inside the hand, as it was solved: a tube through its joints, a ball on
  // each, and a nail on the last link, on the side its joints point to.
  const digits = played.map(({ pose }) =>
    g.group(
      g.tube.geometry({ points: pose.points, radius: pad, segments: 18 }).material(skin),
      ...pose.points.map((point, joint) =>
        g.sphere
          .geometry({ segments: 20 })
          .scale(2 * pad * (joint === 0 ? 1.18 : 1.02))
          .position(point)
          .material(skin),
      ),
      ...pose.links.slice(-1).map((link) =>
        g.group.placement(link).children(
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
    .camera({ position: [2.5, 1.35, 1.6], target: [0.5, 0.22, 0.3], projection: { kind: "perspective", fov: 30 } })
    .environment({
      background: "#15181f",
      light: { direction: [-0.3, 1, 0.5], ambient: 0.2, shadow: { softness: 0.03 } },
      exposure: -0.4,
    })
    .children(
      g.group
        .placement(board)
        .children(
          g.box
            .geometry({ width: 2.9, height: 0.4, depth: 2.2, radius: 0.05 })
            .position([0.22, -0.26, 0.05])
            .material({ color: "#11131c", roughness: 0.4 }),
          ...keys,
        ),
      g.group.placement(hand).children(
        g.sphere.geometry({ segments: 32 }).scale([0.62, 0.2, 0.66]).position([0, 0, -0.22]).material(skin),
        g.tube
          .geometry({
            points: [
              [0, 0, 0.05],
              [0, 0.04, 0.6],
              [0, 0.1, 1.2],
            ],
            radius: 0.19,
            segments: 24,
          })
          .material({ color: "#202431", roughness: 0.86 }),
        ...digits,
      ),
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

/** The step and the leg that holds the foot there, in the stage's coordinates, at this frame. */
export const stepping = (time: Video.Now) => {
  const deck = platform(time.age)
  const foot = Gesture.touch({
    time,
    clearance: sole,
    hover: 0.35,
    approach: "0.25 seconds",
    lift: "0.25 seconds",
    holds: [
      { on: { point: [-0.5, 0, 0.12], normal: [0, 1, 0] }, down: at(0), up: at(0.9) },
      { on: Space.surfacePoint([deck])({ point: [-0.05, 0.08, 0.12], normal: [0, 1, 0] }), down: at(1.6) },
    ],
  })
  // The hip sways as the body shifts its weight over the foot.
  const over = Animation.progress(time, { start: at(0.9), end: at(1.6) }, { easing: Easing.easeInOut })
  const hip: Space.Vec3 = [
    -0.4 + 0.42 * over + 0.06 * Math.sin(time.age * 1.4 - 1),
    1.12 + 0.18 * over + 0.04 * Math.sin(time.age * 2.1),
    0.1,
  ]
  const leg = Kinematics.reach3D({
    root: hip,
    lengths: [0.62, 0.6],
    joints: [{ min: 0, max: 150 }],
    bend: [0, 0, 1],
    target: foot.target,
  })
  return { deck, foot, leg }
}

const Step = (time: Video.Now) => {
  const { deck, foot, leg } = stepping(time)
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
            g.box
              .geometry({ width: 1, height: 0.16, depth: 0.9, radius: 0.02 })
              .material({ color: "#7d8fa6", metalness: 0.2 }),
          ),
        g.sphere
          .geometry({ segments: 24 })
          .scale([0.5, 0.3, 0.34])
          .position(leg.points[0])
          .material({ color: "#202431", roughness: 0.86 }),
        g.tube.geometry({ points: leg.points, radius: 0.07, segments: 18 }).material(skin),
        ...leg.points.map((point) => g.sphere.geometry({ segments: 20 }).scale(0.16).position(point).material(skin)),
        // The foot lies flat on what it stands on: its sole stood along the surface's normal.
        g.group
          .position(ankle)
          .rotation(Space.along(foot.target.normal))
          .children(
            g.box
              .geometry({ width: 0.14, height: 2 * sole, depth: 0.32, radius: 0.03 })
              .position([0, 0, 0.08])
              .material({ color: "#202431", roughness: 0.8 }),
          ),
      ),
    )
}

// What each contact misses by, in thousandths of the world's unit, as the panels print it.
const thousandths = (value: number) => (Math.round(value * 100_000) / 100 + 0).toFixed(2)
const reading = (name: string, on: boolean, pose: Kinematics.Pose3D & { readonly contact: Kinematics.ContactMiss }) =>
  `${name}  ${on ? "on" : "off"}  gap ${thousandths(pose.contact.gap)}  slip ${thousandths(pose.contact.slip)}  ${pose.reached ? "held" : `missed by ${thousandths(pose.miss)}`}`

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
    const { foot, leg } = stepping(time)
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
        Panel(h, "A foot on a platform that slides and tilts", [reading("foot", foot.touching, leg)], Step(time)),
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
