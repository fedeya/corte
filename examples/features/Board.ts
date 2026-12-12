import { Effect, Schema } from "effect"
import { Filters, Animation, Assets, Easing, Film, Moment, Space, Video } from "corte-video"
import { inter } from "../hello-video/settings.ts"

// A chessboard in 3D, drawn in one bit: the camera turns a quarter of the way round the board,
// a pawn jumps from e2 to e4, and a label follows it. The board and its pieces are meshes the
// layer around them dithers; the label and the captions, projected from the world, stay sharp.

const video = { width: 1920, height: 1080, fps: 30 }
const { width, height } = video
const ink = "#2A1A17"
const paper = "#E9DEC8"

// Pieces turned on a lathe, from their outlines; a repeated point keeps an edge sharp.
const pawn = Space.lathe({
  profile: [
    [0, 0],
    [0.34, 0],
    [0.34, 0.08],
    [0.3, 0.12],
    [0.16, 0.3],
    [0.12, 0.52],
    [0.2, 0.58],
    [0.2, 0.58],
    [0.16, 0.66],
    [0.17, 0.76],
    [0.12, 0.86],
    [0, 0.9],
  ],
})
const king = Space.lathe({
  profile: [
    [0, 0],
    [0.38, 0],
    [0.38, 0.1],
    [0.32, 0.14],
    [0.2, 0.4],
    [0.15, 0.9],
    [0.26, 0.98],
    [0.26, 0.98],
    [0.18, 1.06],
    [0.24, 1.22],
    [0.08, 1.3],
    [0.08, 1.3],
    [0.06, 1.46],
    [0, 1.5],
  ],
})
const rook = Space.lathe({
  profile: [
    [0, 0],
    [0.36, 0],
    [0.36, 0.1],
    [0.24, 0.22],
    [0.22, 0.7],
    [0.3, 0.76],
    [0.3, 0.98],
    [0.3, 0.98],
    [0, 0.98],
  ],
})
const Board = Space.make("Board", { meshes: { square: Space.box(), base: Space.box(), pawn, king, rook } })

const at = (file: number, rank: number, y = 0.1): readonly [number, number, number] => [file - 3.5, y, 3.5 - rank]
const light = "#FFFFFF"
const dark = "#262626"

/** The pieces at the start of a game, as files and ranks counted from 0. */
const lineup: ReadonlyArray<readonly [Space.MeshName<typeof Board>, number, number, string]> = [
  ...Array.from({ length: 8 }, (_, file) => ["pawn", file, 1, light] as const),
  ...Array.from({ length: 8 }, (_, file) => ["pawn", file, 6, dark] as const),
  ["rook", 0, 0, light],
  ["rook", 7, 0, light],
  ["king", 4, 0, light],
  ["rook", 0, 7, dark],
  ["rook", 7, 7, dark],
  ["king", 4, 7, dark],
]

/**
 * Where the camera is: up and away at an isometric slant, turned round the board over a second and
 * a half from `turn`.
 */
const cameraAt = (now: Video.Now, turn: Moment.Moment): Space.Camera => {
  const turned = Animation.progress(now, { start: turn, length: "1.5 seconds" }, { easing: Easing.easeInOut })
  const angle = ((45 + 90 * turned) * Math.PI) / 180
  return {
    position: [12 * Math.cos(angle), 10, 12 * Math.sin(angle)],
    target: [0, -0.7, 0],
    projection: { kind: "orthographic", height: 9 },
  }
}

/** The e-pawn's jump from e2 to e4: along the files, and up in an arc. */
const jumpAt = (progress: number): readonly [number, number, number] => {
  const [x, , z] = at(4, 1 + 2 * progress)
  return [x, 0.1 + 2 * Math.sin(Math.PI * progress), z]
}

const Chess = Video.view({
  name: "Chess",
  /** When the camera starts to turn, and when the pawn jumps. */
  props: Schema.Struct({ turn: Moment.Moment, jump: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const { turn, jump } = h.props
    const camera = cameraAt(now, turn)
    const box = { x: 0, y: 0, width, height }
    const jumping = Video.within(now, { start: jump })
    const jumped = Animation.progress(now, { start: jump, length: "0.8 seconds" }, { easing: Easing.easeInOut })
    const squares = Array.from({ length: 64 }, (_, index) =>
      Board.mesh
        .source("square")
        .position(at(index % 8, Math.floor(index / 8), 0))
        .scale([1, 0.2, 1])
        .material({ color: ((index % 8) + Math.floor(index / 8)) % 2 === 0 ? "#5A4A3C" : "#CBBFA9" }),
    )
    const pieces = lineup.map(([mesh, file, rank, color]) =>
      Board.mesh
        .source(mesh)
        .position(mesh === "pawn" && file === 4 && rank === 1 ? jumpAt(jumped) : at(file, rank))
        .material({ color }),
    )
    // The arc the pawn flies, as dots drawn where the camera sees them.
    const trail = !jumping
      ? []
      : Array.from({ length: 9 }, (_, step) => step / 8)
          .filter((progress) => progress <= jumped)
          .flatMap((progress) => {
            const point = Space.project(camera, box, jumpAt(progress))
            return point === undefined
              ? []
              : [
                  h.ellipse
                    .geometry({ at: { x: point.x, y: point.y }, anchor: "center", width: 24, height: 24 })
                    .style({ fill: ink }),
                ]
          })
    const [px, py, pz] = jumpAt(jumped)
    const top = Space.project(camera, box, [px, py + 1, pz])
    // The move is called a moment before it's made.
    const called = Video.within(now, { start: Moment.subtract(jump, "0.3 seconds") })
    const caption = called ? "Pawn to e4." : "Then I rotate the board."
    return h.group(
      h.layer
        .geometry({ width: "fill", height: "fill" })
        .style({ resolution: 1 / 3, sampling: "pixelated", filters: [Filters.Dither.with({ palette: [ink, paper] })] })
        .children(
          h.space
            .source(
              Board.world
                .camera(camera)
                .environment({
                  background: "#FFFFFF",
                  antialias: false,
                  light: { direction: [-0.6, 1.4, 0.8], ambient: 0.1 },
                })
                .children(
                  Board.mesh
                    .source("base")
                    .position([0, -0.35, 0])
                    .scale([8.6, 0.5, 8.6])
                    .material({ color: "#2E211C" }),
                  ...squares,
                  ...pieces,
                ),
            )
            .geometry({ width: "fill", height: "fill" }),
          ...trail,
        ),
      // The label follows the pawn, from the point above it the camera sees.
      ...(top === undefined || !jumping
        ? []
        : [
            h.path
              .source(`M ${top.x} ${top.y} L ${top.x + 60} ${top.y - 70}`)
              .style({ stroke: { color: ink, width: 3 } }),
            h.group
              .geometry({ at: { x: top.x + 66 - 12, y: top.y - 74 }, anchor: { y: "baseline" } })
              .overlap({ padding: { x: 12, y: 8 } })
              .style({ fill: ink })
              .children(h.label.style({ fontSize: 28, fill: paper }).children("PAWN TO E4")),
          ]),
      // The caption, at the bottom middle of the frame, over the board.
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: { bottom: 44 } })
        .children(
          h.group
            .geometry({ align: { x: "center", y: "end" } })
            .overlap({ padding: { x: 26, y: 14 } })
            .style({ fill: paper, stroke: { color: ink, width: 3 } })
            .children(h.label.style({ fontSize: 44, fill: ink }).children(caption)),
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
        Chess,
        Effect.gen(function* () {
          yield* Effect.sleep("1 second")
          const turn = yield* Film.now
          yield* Effect.sleep("3 seconds")
          const jump = yield* Film.now
          yield* Effect.sleep("3 seconds")
          return { turn, jump }
        }),
      ),
  }),
)
