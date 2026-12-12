import { Effect, Schema } from "effect"
import { Filters, Animation, Assets, Easing, Film, Moment, Space, Video } from "corte-video"
import type { Vec3 } from "corte-video/Space"
import { inter } from "../hello-video/settings.ts"

// Caballo: a chess endgame played with the models every renderer draws first. We had no knights,
// so Spot the cow plays the horse ("caballo" is both, in Spanish), and the queen is the Utah
// teapot. Both are OBJ files, read when the assets load; the rest is turned on a lathe. The world
// is drawn in one bit; its tags, trail and lines are projected from it and kept sharp.
// Credits for the models: assets/MODELS.md.

const video = { width: 1920, height: 1080, fps: 30 }
const { width, height } = video
const ink = "#211915"
const paper = "#EDE4D3"

const model = (file: string) => new URL(`./assets/${file}`, import.meta.url)
const ChessSet = Space.make("ChessSet", {
  meshes: {
    square: Space.box(),
    pawn: Space.lathe({
      profile: [
        [0, 0],
        [0.32, 0],
        [0.32, 0.08],
        [0.28, 0.12],
        [0.15, 0.3],
        [0.11, 0.5],
        [0.19, 0.56],
        [0.19, 0.56],
        [0.15, 0.64],
        [0.16, 0.74],
        [0.11, 0.84],
        [0, 0.88],
      ],
    }),
    king: Space.lathe({
      profile: [
        [0, 0],
        [0.36, 0],
        [0.36, 0.1],
        [0.3, 0.14],
        [0.19, 0.4],
        [0.14, 0.9],
        [0.25, 0.98],
        [0.25, 0.98],
        [0.17, 1.06],
        [0.23, 1.22],
        [0.08, 1.3],
        [0.08, 1.3],
        [0.06, 1.46],
        [0, 1.5],
      ],
    }),
    rook: Space.lathe({
      profile: [
        [0, 0],
        [0.34, 0],
        [0.34, 0.1],
        [0.23, 0.22],
        [0.21, 0.7],
        [0.29, 0.76],
        [0.29, 0.98],
        [0.29, 0.98],
        [0, 0.98],
      ],
    }),
    // Made elsewhere, read from their files when the assets load, and fitted to a square.
    cow: Space.file(model("spot.obj"), { size: 0.95 }),
    teapot: Space.file(model("teapot.obj"), { size: 1.1 }),
  },
})

/** The middle of a square, files a to h and ranks 1 to 8 counted from 0, white's side toward +z. */
const at = (file: number, rank: number, y = 0.1): Vec3 => [file - 3.5, y, 3.5 - rank]
const white = "#FFFFFF"
const black = "#2E2E2E"

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount

/** The film's moments, which its timeline marks: the cow jumps, forks, the camera goes to the queen, and she pours. */
const Marks = Schema.Struct({ jump: Moment.Moment, fork: Moment.Moment, queen: Moment.Moment, pour: Moment.Moment })
type Marks = typeof Marks.Type

/** How far through a window the film is, easing in and out. */
const eased = (now: Video.Now, window: Video.Window) => Animation.progress(now, window, { easing: Easing.easeInOut })

/** The cow's jump from b5 to c7, one file and two ranks as knights go, up in an arc. */
const jumpAt = (progress: number): Vec3 => {
  const [x, , z] = at(1 + progress, 4 + 2 * progress)
  return [x, 0.1 + 1.6 * Math.sin(Math.PI * progress), z]
}

// The camera's shots: what it looks at, how much of the world it shows, and from where around it.
interface Shot {
  readonly target: Vec3
  readonly height: number
  readonly turn: number
  readonly rise: number
}
/** The whole board, turning slowly for as long as the film lasts. */
const wide = (now: Video.Now): Shot => ({
  target: [-0.3, -0.2, -0.4],
  height: 7.6,
  turn: 14 + 12 * Animation.progress(now),
  rise: 38,
})
const fork: Shot = { target: [-1.6, 0.4, -3], height: 4.4, turn: 24, rise: 34 }
const queen: Shot = { target: [...at(3, 2, 0.6)], height: 2.6, turn: 10, rise: 22 }
const between = (a: Shot, b: Shot, amount: number): Shot => ({
  target: [
    mix(a.target[0], b.target[0], amount),
    mix(a.target[1], b.target[1], amount),
    mix(a.target[2], b.target[2], amount),
  ],
  height: mix(a.height, b.height, amount),
  turn: mix(a.turn, b.turn, amount),
  rise: mix(a.rise, b.rise, amount),
})
const cameraAt = (now: Video.Now, marks: Marks): Space.Camera => {
  // In on the fork from a little before it, then across to the queen.
  const toFork = between(
    wide(now),
    fork,
    eased(now, { start: Moment.subtract(marks.fork, "0.25 seconds"), length: "1.1 seconds" }),
  )
  const toQueen = eased(now, { start: marks.queen, length: "1.3 seconds" })
  const { target, height: shown, turn, rise } = between(toFork, queen, toQueen)
  const [around, up] = [(turn * Math.PI) / 180, (rise * Math.PI) / 180]
  const away = 16
  return {
    position: [
      target[0] + away * Math.cos(up) * Math.sin(around),
      target[1] + away * Math.sin(up),
      target[2] + away * Math.cos(up) * Math.cos(around),
    ],
    target,
    projection: { kind: "orthographic", height: shown },
  }
}

const Caballo = Video.view({
  name: "Caballo",
  props: Marks,
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const marks = h.props
    const camera = cameraAt(now, marks)
    const box = { x: 0, y: 0, width, height }
    const project = (point: Vec3) => Space.project(camera, box, point)
    /** Whether the film has reached `mark`. */
    const past = (mark: Moment.Moment) => Video.within(now, { start: mark })
    const jumped = eased(now, { start: marks.jump, length: "1 second" })
    // The teapot tips over most of a second, and rights itself a while after.
    const pour =
      eased(now, { start: marks.pour, length: "0.8 seconds" }) *
      (1 - eased(now, { start: Moment.add(marks.pour, "1.3 seconds"), length: "0.7 seconds" }))
    const cow = jumpAt(jumped)

    const squares = Array.from({ length: 64 }, (_, index) =>
      ChessSet.mesh
        .source("square")
        .position(at(index % 8, Math.floor(index / 8), 0))
        .scale([1, 0.2, 1])
        .material({ color: ((index % 8) + Math.floor(index / 8)) % 2 === 0 ? "#585858" : "#B4B4B4" }),
    )
    // The cow's head points along -z, the teapot's spout along +x: turned here to show their sides.
    const pieces = [
      ChessSet.mesh.source("cow").position(cow).rotation([0, -40, 0]).material({ color: white }),
      // Tipped on its middle, it rises as it pours, so its spout side clears the board.
      ChessSet.mesh
        .source("teapot")
        .position(at(3, 2, 0.1 + 0.26 * pour))
        .rotation([0, 0, -42 * pour])
        .material({ color: white }),
      ChessSet.mesh.source("king").position(at(6, 0)).material({ color: white }),
      ...[5, 6, 7].map((file) => ChessSet.mesh.source("pawn").position(at(file, 1)).material({ color: white })),
      ChessSet.mesh.source("king").position(at(4, 7)).material({ color: black }),
      ChessSet.mesh.source("rook").position(at(0, 7)).material({ color: black }),
      ChessSet.mesh.source("cow").position(at(6, 7)).rotation([0, 130, 0]).material({ color: black }),
      ...[0, 5, 6, 7].map((file) => ChessSet.mesh.source("pawn").position(at(file, 6)).material({ color: black })),
    ]

    // Sharp marks over the world: the jump's trail, then the two pieces the cow attacks from c7.
    const gone = 1 - eased(now, { start: marks.queen, length: "0.4 seconds" })
    const trail =
      !past(marks.jump) || gone <= 0
        ? []
        : [
            h.group.style({ opacity: gone }).children(
              ...Array.from({ length: 9 }, (_, step) => step / 8)
                .filter((progress) => progress <= jumped)
                .flatMap((progress) => {
                  const point = project(jumpAt(progress))
                  return point === undefined
                    ? []
                    : [
                        h.ellipse
                          .geometry({ at: { x: point.x, y: point.y }, anchor: "center", width: 18, height: 18 })
                          .style({ fill: ink }),
                      ]
                }),
            ),
          ]
    const drawn = eased(now, { start: Moment.add(marks.fork, "0.5 seconds"), length: "0.6 seconds" }) * gone
    const forks =
      drawn <= 0
        ? []
        : [at(4, 7, 0.9), at(0, 7, 0.75)].flatMap((target) => {
            const [from, to] = [project([cow[0], cow[1] + 0.6, cow[2]]), project(target)]
            if (from === undefined || to === undefined) return []
            const length = Math.hypot(to.x - from.x, to.y - from.y)
            return [
              h.path
                .source(`M ${from.x} ${from.y} L ${to.x} ${to.y}`)
                .style({ stroke: { color: ink, width: 6, dash: [length, length], dashOffset: length * (1 - drawn) } }),
              h.group
                .style({ opacity: drawn })
                .children(
                  h.ellipse
                    .geometry({ at: { x: to.x, y: to.y }, anchor: "center", width: 32, height: 32 })
                    .style({ fill: paper, stroke: { color: ink, width: 6 } }),
                ),
            ]
          })
    // A tag over a point of the world, with a line down to it.
    const tag = (point: Vec3, text: string, shown: number) => {
      const spot = project(point)
      return spot === undefined || shown <= 0
        ? []
        : [
            h.group.style({ opacity: shown }).children(
              h.path
                .source(`M ${spot.x} ${spot.y} L ${spot.x + 44} ${spot.y - 52}`)
                .style({ stroke: { color: ink, width: 4 } }),
              h.group
                .geometry({ at: { x: spot.x + 50 - 14, y: spot.y - 58 }, anchor: { y: "baseline" } })
                .overlap({ padding: { x: 14, y: 9 } })
                .style({ fill: ink })
                .children(h.label.style({ fontSize: 30, fill: paper }).children(text)),
            ),
          ]
    }

    // Each caption comes a moment before its move, or a moment after it.
    const caption = !past(Moment.subtract(marks.jump, "0.3 seconds"))
      ? "We had no knights, so the cow plays the horse."
      : !past(Moment.add(marks.fork, "0.4 seconds"))
        ? "Cow to c7."
        : !past(Moment.add(marks.queen, "0.3 seconds"))
          ? "Check. And the rook."
          : "The queen is the Utah teapot, from 1975."
    return h.group(
      h.layer
        .geometry({ width: "fill", height: "fill" })
        .style({ resolution: 1 / 3, sampling: "pixelated", filters: [Filters.Dither.with({ palette: [ink, paper] })] })
        .children(
          h.space
            .source(
              ChessSet.world
                .camera(camera)
                .environment({
                  background: white,
                  antialias: false,
                  light: { direction: [-0.5, 1.3, 0.9], ambient: 0.04 },
                })
                .children(
                  ChessSet.mesh
                    .source("square")
                    .position([0, -0.3, 0])
                    .scale([8.5, 0.4, 8.5])
                    .material({ color: "#1C1C1C" }),
                  ...squares,
                  ...pieces,
                ),
            )
            .geometry({ width: "fill", height: "fill" }),
        ),
      ...trail,
      ...forks,
      // Each model's tag fades in once its piece is in view, and out as the piece moves.
      ...tag(
        [cow[0], cow[1] + 1, cow[2]],
        "spot.obj",
        eased(now, { start: "0.5 seconds", length: "0.3 seconds" }) *
          (1 - eased(now, { start: marks.jump, length: "0.25 seconds" })),
      ),
      ...tag(
        at(3, 2, 0.72),
        "teapot.obj",
        eased(now, { start: Moment.add(marks.queen, "1 second"), length: "0.3 seconds" }) *
          (1 - eased(now, { start: marks.pour, length: "0.25 seconds" })),
      ),
      // The caption, at the bottom middle of the frame, over the board.
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: { bottom: 52 } })
        .children(
          h.group
            .geometry({ align: { x: "center", y: "end" } })
            .overlap({ padding: { x: 28, y: 16 } })
            .style({ fill: paper, stroke: { color: ink, width: 4 } })
            .children(h.label.style({ fontSize: 46, fill: ink }).children(caption)),
        ),
    )
  },
})

export default Film.entry(
  Film.make({
    video,
    assets: { fonts: [Assets.font("Inter", inter)] },
    timeline: () =>
      Film.shot(
        Caballo,
        Effect.gen(function* () {
          yield* Effect.sleep("3 seconds")
          const jump = yield* Film.now
          yield* Effect.sleep("1.2 seconds")
          const fork = yield* Film.now
          yield* Effect.sleep("2.2 seconds")
          const queen = yield* Film.now
          yield* Effect.sleep("1.5 seconds")
          const pour = yield* Film.now
          yield* Effect.sleep("2.1 seconds")
          return { jump, fork, queen, pour }
        }),
      ),
  }),
)
