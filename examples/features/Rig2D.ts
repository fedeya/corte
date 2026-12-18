import { Effect, Schema } from "effect"
import { Animation, Easing, Film, Kinematics, Rig2D, Video } from "corte-video"

// A drawn worker reaches for a button. In the first shot it's in reach and the arm gets there; in
// the second the button is too high, the solver finds the nearest pose and the drawing still bends
// at the elbow.

const video = { width: 640, height: 480, fps: 24 }
const ink = "#253639"
const canvas = "#D18864"
const seam = "#A95D48"
const skin = "#BD8062"
const darkSkin = "#90563E"
const trousers = "#455859"

const worker = Rig2D.make({
  joints: {
    pelvis: { rest: { x: 0, y: 0 } },
    spine: { parent: "pelvis", rest: { x: 0, y: -20 } },
    head: { parent: "spine", rest: { x: 0, y: -138 } },
    shoulder: { parent: "spine", rest: { x: 9, y: -106 } },
    elbow: { parent: "shoulder", rest: { x: 64, y: -106 } },
    wrist: { parent: "elbow", rest: { x: 115, y: -106 } },
    backHip: { parent: "pelvis", rest: { x: -12, y: 1 } },
    backKnee: { parent: "backHip", rest: { x: -12, y: 77 } },
    backAnkle: { parent: "backKnee", rest: { x: -12, y: 153 } },
    frontHip: { parent: "pelvis", rest: { x: 10, y: 0 } },
    frontKnee: { parent: "frontHip", rest: { x: 10, y: 76 } },
    frontAnkle: { parent: "frontKnee", rest: { x: 10, y: 152 } },
  },
  chains: {
    arm: { joints: ["shoulder", "elbow", "wrist"], bend: "right", jointAngle: { min: 10, max: 125 } },
    back: { joints: ["backHip", "backKnee", "backAnkle"], bend: "left", jointAngle: { min: 4, max: 125 } },
    front: { joints: ["frontHip", "frontKnee", "frontAnkle"], bend: "left", jointAngle: { min: 4, max: 125 } },
  },
  paths: {
    sleeve: {
      d: "M 9 -119 C 26 -122 41 -117 62 -117 Q 83 -116 110 -113 L 110 -99 Q 79 -96 60 -96 C 37 -93 19 -89 7 -93 C -8 -98 -7 -116 9 -119 Z",
      chain: "arm",
      blendWidth: 36,
    },
    stitching: { d: "M 12 -96 Q 32 -97 60 -102 Q 86 -103 108 -105", chain: "arm", blendWidth: 36 },
    backTrouser: {
      d: "M -26 -8 H 1 Q 1 40 -2 79 L -4 150 H -21 L -23 81 Q -32 34 -26 -8 Z",
      chain: "back",
      blendWidth: 46,
    },
    frontTrouser: {
      d: "M -8 -9 H 25 Q 27 37 21 78 L 18 149 H 1 L -3 78 Q -9 35 -8 -9 Z",
      chain: "front",
      blendWidth: 46,
    },
  },
})

const Point = Kinematics.ReachOptions.fields.root
const Joint = Schema.Struct({ at: Point, rotation: Schema.Finite })
const circle = (h: Video.H, at: typeof Point.Type, size: number, fill: string) =>
  h.ellipse.geometry({ at, anchor: "center", width: size, height: size }).style({ fill })

const Sleeve = Video.view({
  name: "Sleeve",
  props: Schema.Struct({ outline: Schema.String, stitching: Schema.String }),
  view: (h) =>
    h.group(
      h.path.source(h.props.outline).style({ fill: canvas, stroke: { paint: seam, width: 1.5, join: "round" } }),
      h.path.source(h.props.stitching).style({ stroke: { paint: seam, width: 1.25, cap: "round" } }),
    ),
})

const Hand = Video.view({
  name: "Hand",
  props: Joint,
  view: (h) =>
    h.group
      .geometry({ at: h.props.at, anchor: "start" })
      .style({ transform: { rotation: h.props.rotation, origin: "start" } })
      .children(
        h.path
          .source(
            "M -9 -6 L 0 -6 Q 5 -10 12 -7 L 25 -6 Q 30 -5 28 -2 Q 27 -1 14 -2 Q 19 0 18 3 Q 19 6 14 8 Q 8 12 1 7 L -9 7 Z",
          )
          .style({ fill: skin, stroke: { paint: darkSkin, width: 1, join: "round" } }),
        h.path.source("M 14 -2 Q 10 -2 7 2 L 12 4").style({ stroke: { paint: darkSkin, width: 1, cap: "round" } }),
        h.path.source("M -11 -8 H -5 V 9 H -11 Z").style({ fill: seam }),
      ),
})

const Legs = Video.view({
  name: "Legs",
  props: Schema.Struct({ back: Point, front: Point, backOutline: Schema.String, frontOutline: Schema.String }),
  view: (h) => {
    const { back, front, backOutline, frontOutline } = h.props
    return h.group(
      h.path.source(backOutline).style({ fill: "#394A4D" }),
      h.path.source(frontOutline).style({ fill: trousers }),
      ...[back, front].map((at, index) =>
        h.group
          .key(index === 0 ? "back" : "front")
          .geometry({ at, anchor: "start" })
          .children(
            h.path
              .source("M -10 -9 Q -1 -10 9 -8 L 14 1 Q 23 5 29 6 Q 34 7 34 13 H -11 Q -13 8 -10 -9 Z")
              .style({ fill: index === 0 ? "#29383A" : ink }),
            h.path.source("M -11 12 H 34 V 15 H -11 Z").style({ fill: index === 0 ? "#68716A" : "#868477" }),
          ),
      ),
    )
  },
})

const Profile = Video.view({
  name: "Profile",
  props: Joint,
  view: (h) =>
    h.group
      .geometry({ at: h.props.at, anchor: "start" })
      .style({ transform: { rotation: h.props.rotation, origin: "start" } })
      .children(
        h.path
          .source(
            "M -20 -12 C -26 -32 -14 -43 1 -42 Q 21 -41 23 -23 L 23 -15 L 31 -7 Q 33 -4 27 -2 H 25 L 24 7 Q 24 17 14 17 L 7 16 L 6 33 L -13 31 L -11 13 Q -20 6 -20 -12 Z",
          )
          .style({ fill: skin }),
        h.path
          .source(
            "M -17 10 C -25 5 -30 -9 -27 -21 Q -26 -42 -7 -45 Q 12 -49 22 -35 Q 27 -30 22 -23 Q 19 -31 13 -30 L 2 -27 L 1 -13 L -6 -11 L -9 8 Z",
          )
          .style({ fill: "#39322F" }),
        h.path
          .source("M -1 -10 Q -10 -15 -9 -4 Q -8 3 -1 3")
          .style({ fill: skin, stroke: { paint: darkSkin, width: 1 } }),
        h.path
          .source("M 12 -19 Q 17 -22 21 -19 M 18 5 Q 22 6 24 4")
          .style({ stroke: { paint: "#523B32", width: 1.25, cap: "round" } }),
        circle(h, { x: 18, y: -15 }, 2.5, "#332E2D"),
      ),
})

const poseWorker = (
  at: typeof Point.Type,
  hand: typeof Point.Type,
  back: typeof Point.Type,
  front: typeof Point.Type,
  reach: number,
) =>
  Rig2D.pose(worker, {
    root: { at },
    rotations: { spine: 7 * reach, head: -4 * reach },
    targets: { arm: hand, back, front },
  })

const drawWorker = (h: Video.H, posed: ReturnType<typeof poseWorker>) => {
  const { paths, joints } = posed
  return h.group(
    Legs(h, {
      props: {
        back: joints.backAnkle.at,
        front: joints.frontAnkle.at,
        backOutline: paths.backTrouser,
        frontOutline: paths.frontTrouser,
      },
    }),
    Profile(h, { props: joints.head }),
    h.group
      .geometry({ at: joints.spine.at, anchor: "start" })
      .style({ transform: { rotation: joints.spine.rotation, origin: "start" } })
      .children(
        h.path
          .source("M -19 -87 Q -24 -71 -22 -54 L -27 -10 Q -27 7 -16 14 L -7 12 Q -3 3 -10 0 L -7 -47 L -2 -80 Z")
          .style({ fill: "#A96C53" }),
        h.path
          .source(
            "M -14 -106 Q -28 -99 -27 -76 L -20 -31 L -24 19 Q -5 28 25 22 L 21 -25 Q 25 -43 26 -69 Q 27 -91 11 -101 L 6 -106 Z",
          )
          .style({ fill: canvas }),
        h.path.source("M -16 -105 L -7 -94 L 9 -101 L 7 -107 Z").style({ fill: seam }),
        h.path
          .source("M 15 -75 Q 15 -60 13 -46 M -19 13 Q 0 20 23 16")
          .style({ stroke: { paint: seam, width: 1.5, cap: "round" } }),
        h.path
          .source("M -16 -39 L -2 -39 L -2 -23 L -15 -23 Z")
          .style({ stroke: { paint: seam, width: 1.5, join: "round" } }),
      ),
    Sleeve(h, { props: { outline: paths.sleeve, stitching: paths.stitching } }),
    Hand(h, { props: joints.wrist }),
  )
}

const Station = Video.view({
  name: "Station",
  props: Schema.Struct({ high: Schema.Boolean }),
  reads: { time: Video.Time },
  view: (h) => {
    const { high } = h.props
    const now = h.reads.time
    // Out over a second, held, and back as the shot ends.
    const out = Animation.progress(now, { start: "0.2 seconds", length: "1 second" }, { easing: Easing.easeInOut })
    const home = Animation.progress(now, { last: "0.7 seconds" }, { easing: Easing.easeInOut })
    const reach = out - home
    const at = { x: 237 + 14 * reach, y: 248 + 4 * reach }
    const back = { x: 207, y: 397 }
    const front = { x: 273, y: 397 }
    const button = high ? { x: 478, y: 131 } : { x: 374, y: 155 }
    const hand = { x: 266 + (button.x - 20 - 266) * reach, y: 226 + (button.y + 12 - 226) * reach }
    const posed = poseWorker(at, hand, back, front, reach)
    const light = reach === 1 && posed.reached.arm ? "#A1D8AA" : "#DDAC62"
    return h.group
      .style({ fill: high ? "#D8E4E1" : "#EAE1D2" })
      .children(
        h.rect
          .geometry({ at: { x: 81, y: 46 }, width: 483, height: 366 })
          .style({ fill: high ? "#C8DAD6" : "#E4D6C5" }),
        h.rect
          .geometry({ at: { x: 0, y: 412 }, width: "fill", height: 68 })
          .style({ fill: high ? "#A9BCB9" : "#C4B39F" }),
        h.path.source("M 0 412 H 640").style({ stroke: { paint: high ? "#98AEAA" : "#AD9B87", width: 2 } }),
        h.ellipse
          .geometry({ at: { x: 256, y: 416 }, anchor: "center", width: 140, height: 16 })
          .style({ fill: "#405A52", opacity: 0.13 }),
        h.rect
          .geometry({ at: { x: button.x + 17, y: button.y - 44 }, width: 88, height: 456 - button.y })
          .style({ fill: "#718687", radius: 5 }),
        h.rect
          .geometry({ at: { x: button.x - 17, y: button.y - 25 }, width: 43, height: 50 })
          .style({ fill: ink, radius: 8 }),
        circle(h, button, 24, light),
        drawWorker(h, posed),
      )
  },
})

export default Film.entry(
  Film.make({
    video,
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Station, Effect.succeed({ high: false }), { key: "Reachable", length: "2.5 seconds" })
        yield* Film.shot(Station, Effect.succeed({ high: true }), { key: "OutOfReach", length: "2.5 seconds" })
      }),
  }),
)
