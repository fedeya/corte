import { Effect } from "effect"
import { Animation, Assets, Composition, Film, Scene, Space, Video } from "corte-video"
import type { MeshName, Thing, Vec3 } from "corte-video/Space"
import { inter } from "../hello-video/settings.ts"

// Caballo: a chess endgame played with the models every renderer draws first. We had no knights,
// so Spot the cow plays the horse ("caballo" is both, in Spanish), and the queen is the Utah
// teapot. Both are OBJ files, read when the assets load; the rest is turned on a lathe. The world
// is drawn in one bit; its tags, trail and lines are projected from it and kept sharp.
// Credits for the models: assets/MODELS.md.

const video = { width: 1920, height: 1080, fps: 30 }
const frames = 300
const { width, height } = video
const ink = "#211915"
const paper = "#EDE4D3"

const model = (file: string) => new URL(`./assets/${file}`, import.meta.url)
const ChessSet = Space.source("ChessSet", {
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
type Piece = Thing<MeshName<typeof ChessSet>>

/** The middle of a square, files a to h and ranks 1 to 8 counted from 0, white's side toward +z. */
const at = (file: number, rank: number, y = 0.1): Vec3 => [file - 3.5, y, 3.5 - rank]
const white = "#FFFFFF"
const black = "#2E2E2E"

const ease = (value: number) => Animation.Easing.easeInOut(Math.max(0, Math.min(1, value)))
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount
const jumpFrom = 92
const jumpFrames = 30
const forkFrom = 128
const queenFrom = 192
const pourFrom = 236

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
const wide = (frame: number): Shot => ({
  target: [-0.3, -0.2, -0.4],
  height: 7.6,
  turn: 14 + (12 * frame) / frames,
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
const cameraAt = (frame: number): Space.Camera => {
  const toFork = between(wide(frame), fork, ease((frame - forkFrom + 8) / 34))
  const { target, height: shown, turn, rise } = between(toFork, queen, ease((frame - queenFrom) / 40))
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
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const camera = cameraAt(frame)
    const box = { x: 0, y: 0, width, height }
    const project = (point: Vec3) => Space.project(camera, box, point)
    const jumped = ease((frame - jumpFrom) / jumpFrames)
    const pour = ease((frame - pourFrom) / 24) * (1 - ease((frame - pourFrom - 40) / 20))
    const cow = jumpAt(jumped)

    const squares = Array.from({ length: 64 }, (_, index): Piece => ({
      mesh: "square",
      position: at(index % 8, Math.floor(index / 8), 0),
      scale: [1, 0.2, 1],
      color: ((index % 8) + Math.floor(index / 8)) % 2 === 0 ? "#585858" : "#B4B4B4",
    }))
    // The cow's head points along -z, the teapot's spout along +x: turned here to show their sides.
    const pieces: ReadonlyArray<Piece> = [
      { mesh: "cow", color: white, position: cow, rotation: [0, -40, 0] },
      // Tipped on its middle, it rises as it pours, so its spout side clears the board.
      { mesh: "teapot", color: white, position: at(3, 2, 0.1 + 0.26 * pour), rotation: [0, 0, -42 * pour] },
      { mesh: "king", color: white, position: at(6, 0) },
      ...[5, 6, 7].map((file): Piece => ({ mesh: "pawn", color: white, position: at(file, 1) })),
      { mesh: "king", color: black, position: at(4, 7) },
      { mesh: "rook", color: black, position: at(0, 7) },
      { mesh: "cow", color: black, position: at(6, 7), rotation: [0, 130, 0] },
      ...[0, 5, 6, 7].map((file): Piece => ({ mesh: "pawn", color: black, position: at(file, 6) })),
    ]

    // Sharp marks over the world: the jump's trail, then the two pieces the cow attacks from c7.
    const gone = 1 - ease((frame - queenFrom) / 12)
    const trail =
      frame < jumpFrom || gone <= 0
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
    const drawn = ease((frame - forkFrom - 14) / 18) * gone
    const forks =
      drawn <= 0
        ? []
        : [at(4, 7, 0.9), at(0, 7, 0.75)].flatMap((target) => {
            const [from, to] = [project([cow[0], cow[1] + 0.6, cow[2]]), project(target)]
            if (from === undefined || to === undefined) return []
            const length = Math.hypot(to.x - from.x, to.y - from.y)
            return [
              h.path
                .d(`M ${from.x} ${from.y} L ${to.x} ${to.y}`)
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
                .d(`M ${spot.x} ${spot.y} L ${spot.x + 44} ${spot.y - 52}`)
                .style({ stroke: { color: ink, width: 4 } }),
              h.group
                .geometry({ at: { x: spot.x + 50 - 14, y: spot.y - 58 }, anchor: { y: "baseline" } })
                .overlap({ padding: { x: 14, y: 9 } })
                .style({ fill: ink })
                .children(h.label.style({ fontSize: 30, fill: paper }).children(text)),
            ),
          ]
    }

    const caption =
      frame < jumpFrom - 10
        ? "We had no knights, so the cow plays the horse."
        : frame < forkFrom + 12
          ? "Cow to c7."
          : frame < queenFrom + 10
            ? "Check. And the rook."
            : "The queen is the Utah teapot, from 1975."
    return h.group(
      h.layer
        .geometry({ width: "fill", height: "fill" })
        .style({ resolution: 1 / 3, sampling: "pixelated", filters: [Scene.Filter.Dither({ palette: [ink, paper] })] })
        .children(
          h.pixels
            .source(
              ChessSet.with({
                camera,
                background: white,
                antialias: false,
                light: { direction: [-0.5, 1.3, 0.9], ambient: 0.04 },
                things: [
                  { mesh: "square", position: [0, -0.3, 0], scale: [8.5, 0.4, 8.5], color: "#1C1C1C" },
                  ...squares,
                  ...pieces,
                ],
              }),
            )
            .geometry({ width: "fill", height: "fill" }),
        ),
      ...trail,
      ...forks,
      ...tag([cow[0], cow[1] + 1, cow[2]], "spot.obj", ease((frame - 14) / 10) * (1 - ease((frame - jumpFrom) / 8))),
      ...tag(at(3, 2, 0.72), "teapot.obj", ease((frame - queenFrom - 30) / 10) * (1 - ease((frame - pourFrom) / 8))),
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

export default Composition.entry(
  Film.composition({
    video,
    assets: { fonts: [Assets.font("Inter", inter)], sources: [ChessSet] },
    timeline: () => Film.shot(Caballo, Effect.void, { length: `${frames / video.fps} seconds` }),
  }),
)
