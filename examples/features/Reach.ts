import { Effect, Schema } from "effect"
import { Animation, Easing, Film, Kinematics, Video } from "corte-video"

// Joints that reach: a leg keeps its boot planted on the floor while the hip moves, and a gloved
// finger presses an organ key and holds it down.

const video = { width: 720, height: 480, fps: 24 }
const navy = "#193342"
const bone = "#E7B45A"
const ivory = "#FAEBD0"
const floor = { x: 370, y: 370 }

const link = (
  h: Video.H,
  at: Kinematics.Pose["joint"],
  length: number,
  rotation: number,
  width: number,
  fill: string,
) =>
  h.rect
    .geometry({ at, anchor: { x: "start", y: "center" }, width: length, height: width })
    .style({ fill, radius: 6, transform: { rotation, origin: { x: "start", y: "center" } } })

const joint = (h: Video.H, at: Kinematics.Pose["joint"], width: number, fill: string) =>
  h.ellipse.geometry({ at, anchor: "center", width, height: width }).style({ fill })

const Point = Kinematics.ReachOptions.fields.root
const attachment = Schema.Struct({ at: Point })

const Boot = Video.view({
  name: "Boot",
  props: attachment,
  view: (h) =>
    h.group
      .geometry({ at: h.props.at, anchor: "start" })
      .children(
        h.path.source("M -22 -16 H 17 L 26 2 Q 37 6 57 7 Q 71 8 73 20 H -25 Z").style({ fill: navy }),
        h.path.source("M -25 20 H 73 V 26 H -25 Z").style({ fill: "#BA654A" }),
      ),
})

const Leg = Video.view({
  name: "Leg",
  reads: { time: Video.Time },
  view: (h) => {
    const crouch = Animation.interpolate(h.reads.time, [
      ["0 seconds", 0],
      ["0.9 seconds", 1, Easing.easeInOut],
      ["1.3 seconds", 1],
      ["2.3 seconds", 0, Easing.easeInOut],
    ])
    const hip = { x: 274 + 26 * crouch, y: 155 + 75 * crouch }
    const lengths: Kinematics.ReachOptions["lengths"] = [112, 110]
    const pose = Kinematics.reach({
      root: hip,
      lengths,
      target: { x: floor.x, y: floor.y - 26 },
      bend: "left",
      jointAngle: { min: 10, max: 145 },
    })
    const [thigh, shin] = pose.rotations
    return h.group(
      h.rect
        .geometry({ at: { x: hip.x, y: hip.y - 41 }, anchor: "center", width: 90, height: 110 })
        .style({ fill: navy, radius: 18 }),
      link(h, hip, lengths[0], thigh, 37, "#B9654B"),
      link(h, pose.joint, lengths[1], shin, 29, "#D3815A"),
      joint(h, hip, 40, navy),
      joint(h, pose.joint, 39, navy),
      joint(h, pose.joint, 19, bone),
      Boot(h, { props: { at: pose.end } }),
      joint(h, pose.end, 17, bone),
    )
  },
})

const PlantedFoot = Video.view({
  name: "PlantedFoot",
  view: (h) =>
    h.group
      .style({ fill: "#F3E4C4" })
      .children(
        h.rect.geometry({ at: { x: 0, y: floor.y }, width: "fill", height: 110 }).style({ fill: "#D9C6A0" }),
        h.path.source("M 80 370 H 640").style({ stroke: { paint: navy, width: 2 } }),
        Leg(h, { props: {} }),
      ),
})

const Sleeve = Video.view({
  name: "Sleeve",
  props: Schema.Struct({ shoulder: Point, elbow: Point, wrist: Point, heading: Schema.Finite }),
  view: (h) => {
    const { shoulder, elbow, wrist, heading } = h.props
    const angle = (heading * Math.PI) / 180
    const cuff = { x: wrist.x - 15 * Math.cos(angle), y: wrist.y - 15 * Math.sin(angle) }
    return h.group(
      h.path
        .source(`M ${shoulder.x} ${shoulder.y} L ${elbow.x} ${elbow.y} L ${cuff.x} ${cuff.y}`)
        .style({ stroke: { paint: "#9E658A", width: 37, cap: "round", join: "round" } }),
      joint(h, shoulder, 64, "#BB7799"),
    )
  },
})

const Glove = Video.view({
  name: "Glove",
  props: attachment,
  view: (h) =>
    h.group
      .geometry({ at: h.props.at, anchor: "start" })
      .children(
        h.path
          .source(
            "M -15 -15 H 18 Q 34 -23 58 -17 Q 72 -15 75 -2 L 78 23 Q 79 34 70 34 Q 62 34 60 24 L 56 7 Q 52 14 43 9 Q 39 16 30 12 Q 26 18 17 19 Q 4 20 1 14 L -15 13 Z",
          )
          .style({ fill: ivory }),
        h.path
          .source("M 11 14 Q 19 8 28 10 M 43 9 L 40 3 M 56 7 L 53 0")
          .style({ stroke: { paint: "#BB926F", width: 2, cap: "round" } }),
        h.rect.geometry({ at: { x: -22, y: -19 }, width: 20, height: 36 }).style({ fill: bone, radius: 4 }),
      ),
})

const OrganKey = Video.view({
  name: "OrganKey",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // The finger lands on the key a second in, and lifts off it half a second later.
    const lands = "1 second"
    const lifts = "1.5 seconds"
    const arrive = Animation.interpolate(now, [
      ["0 seconds", 0],
      [lands, 1, Easing.easeInOut],
      [lifts, 1],
      ["2.25 seconds", 0, Easing.easeInOut],
    ])
    // The key goes down as the finger lands, and comes back up as it lifts.
    const pressed = Animation.interpolate(now, [
      [lands, 0],
      ["1.2 seconds", 1, Easing.easeOut],
      [lifts, 1],
      ["1.8 seconds", 0, Easing.easeOut],
    ])
    const keyY = 336 + 12 * pressed
    const wrist = { x: 460 - 40 * (1 - arrive), y: keyY - 34 - 67 * (1 - arrive) }
    const shoulder = { x: 200 + 30 * arrive, y: 159 + 12 * arrive }
    const pose = Kinematics.reach({
      root: shoulder,
      lengths: [158, 143],
      target: wrist,
      bend: "left",
      jointAngle: { min: 8, max: 135 },
    })
    return h.group.style({ fill: "#2E213B" }).children(
      h.ellipse
        .geometry({ at: { x: 195, y: 171 }, anchor: "center", width: 196, height: 196 })
        .style({ fill: "#47345B" }),
      h.rect.geometry({ at: { x: 390, y: 313 }, width: 270, height: 90 }).style({ fill: "#743F56", radius: 10 }),
      ...Array.from({ length: 6 }, (_, index) =>
        h.rect
          .key(String(index))
          .geometry({ at: { x: 411 + 39 * index, y: index === 3 ? keyY : 336 }, width: 36, height: 51 })
          .style({ fill: index === 3 ? bone : ivory, radius: 4 }),
      ),
      Sleeve(h, { props: { shoulder, elbow: pose.joint, wrist: pose.end, heading: pose.rotations[1] } }),
      Glove(h, { props: { at: pose.end } }),
    )
  },
})

export default Film.entry(
  Film.make({
    video,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(PlantedFoot, Effect.void, { length: "2.5 seconds" })
        yield* Film.shot(OrganKey, Effect.void, { length: "2.5 seconds" })
      }),
  }),
)
