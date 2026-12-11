import { Animation, Assets, Scene, type Video } from "corte-video"

// Spot's skin, drawn every frame as a texture of its own: her picture, and what the trip does to
// it. Her spots turn into the missing texture, her eyes into spirals, her hide into a rainbow.

/** Spot's picture, her hide and face, which the skin draws over. */
export const SpotTexture = Assets.image("SpotTexture", new URL("./assets/spot/spot_texture.png", import.meta.url))

export type Eyes = "plain" | "closed" | "spiral" | "pinned" | "wide" | "checker"

export interface SkinProps {
  /** How long the shot that draws her has run, in seconds: what crawls, scrolls and turns on her goes by it. */
  readonly seconds: number
  /** Her dark spots become magenta and black squares, from 0 to 1. */
  readonly missing?: number
  /** A rainbow over her hide, from 0 to 1, turned `hue` degrees. */
  readonly rainbow?: number
  readonly hue?: number
  /** New spots that crawl over her, from 0 to 1. */
  readonly crawl?: number
  readonly eyes?: Eyes
}

const size = 1024
// Where her eyes are in the picture: white ovals with a black pupil.
const eyesAt = [
  { x: 247, y: 723 },
  { x: 298, y: 723 },
] as const
const eye = { rx: 12, ry: 22 }

const ellipsePath = (cx: number, cy: number, rx: number, ry: number) =>
  `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`

const spiral = (cx: number, cy: number, radius: number, turn: number) => {
  const points: Array<string> = []
  const turns = 3.2
  for (let step = 0; step <= 90; step++) {
    const share = step / 90
    const angle = share * turns * Math.PI * 2 + turn
    const r = share * radius
    points.push(
      `${step === 0 ? "M" : "L"} ${(cx + Math.cos(angle) * r).toFixed(1)} ${(cy + Math.sin(angle) * r).toFixed(1)}`,
    )
  }
  return points.join(" ")
}

const DrawEyes = (h: Video.H, eyes: Eyes, seconds: number) => {
  if (eyes === "plain") return h.group()
  return h.group(
    ...eyesAt.map(({ x, y }, index) => {
      const clip = ellipsePath(x, y, eye.rx + 1, eye.ry + 1)
      const white = h.ellipse
        .geometry({ at: { x: x, y: y }, anchor: "center", width: 2 * (eye.rx + 1), height: 2 * (eye.ry + 1) })
        .style({ fill: "#FFFFFF" })
      switch (eyes) {
        case "closed":
          return h.group(
            h.ellipse
              .geometry({ at: { x: x, y: y }, anchor: "center", width: 2 * (eye.rx + 3), height: 2 * (eye.ry + 3) })
              .style({ fill: "#FFEEE6" }),
            h.path
              .source(`M ${x - eye.rx} ${y + 4} Q ${x} ${y + 12} ${x + eye.rx} ${y + 4}`)
              .style({ stroke: { color: "#1A1A1A", width: 3, cap: "round" } }),
          )
        case "spiral":
          return h.group.style({ clip: { d: clip } }).children(
            white,
            h.group
              .geometry({ at: { x, y } })
              .style({ transform: { origin: { x: 0, y: 0 }, scaleY: eye.ry / eye.rx } })
              .children(
                h.path
                  .source(spiral(0, 0, eye.rx + 3, seconds * 15 * (index === 0 ? 1 : -1)))
                  .style({ stroke: { color: "#000000", width: 2.6 } }),
              ),
          )
        case "pinned":
          return h.group(
            white,
            h.ellipse
              .geometry({ at: { x: x + 1, y: y + 2 }, anchor: "center", width: 5, height: 7 })
              .style({ fill: "#000000" }),
          )
        case "wide":
          return h.group(
            h.ellipse
              .geometry({ at: { x: x, y: y }, anchor: "center", width: 2 * (eye.rx + 1), height: 2 * (eye.ry + 1) })
              .style({ fill: "#000000" }),
            h.ellipse
              .geometry({ at: { x: x + 3, y: y - 8 }, anchor: "center", width: 6, height: 10 })
              .style({ fill: "#FFFFFF" }),
          )
        case "checker":
          return h.group.style({ clip: { d: clip } }).children(
            ...Array.from({ length: 4 * 6 }, (_, cell) => {
              const [col, row] = [cell % 4, Math.floor(cell / 4)]
              const cw = ((eye.rx + 1) * 2) / 4
              const ch = ((eye.ry + 1) * 2) / 6
              return h.rect
                .geometry({ at: { x: x - eye.rx - 1 + col * cw, y: y - eye.ry - 1 + row * ch }, width: cw, height: ch })
                .style({ fill: (col + row) % 2 === 0 ? "#FF00DC" : "#000000" })
            }),
          )
        default: {
          const unknown: never = eyes
          return unknown
        }
      }
    }),
  )
}

/** A checkerboard of magenta and black squares over the whole skin, `cell` pixels each. */
const Checkerboard = (h: Video.H, cell: number, offset: number) => {
  const cells = Math.ceil(size / cell)
  const squares: Array<Video.Content> = [h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#000000" })]
  for (let row = 0; row <= cells; row++) {
    for (let col = 0; col <= cells; col++) {
      if ((row + col) % 2 === 0) {
        squares.push(
          h.rect
            .geometry({ at: { x: col * cell - offset, y: row * cell }, width: cell, height: cell })
            .style({ fill: "#FF00DC" }),
        )
      }
    }
  }
  return squares
}

/** The skin, as the children of an `h.texture` named `name`. */
export const Skin = (
  h: Video.H,
  { seconds, missing = 0, rainbow = 0, hue = 0, crawl = 0, eyes = "plain" }: SkinProps,
  name = "skin",
) =>
  h.texture
    .name(name)
    .geometry({ width: size, height: size })
    .children(
      h.image.source(SpotTexture).geometry({ width: "fill", height: "fill" }),
      // Crawling spots: dark blobs that wander over her, away from her face.
      crawl <= 0
        ? h.group()
        : h.group.style({ opacity: Math.min(1, crawl) }).children(
            ...Array.from({ length: 22 }, (_, index) => {
              const x =
                (Animation.random(41, index, 0) * size + seconds * (36 + Animation.random(41, index, 1) * 75)) % size
              const y = Animation.random(41, index, 2) * 600 + 40 * Animation.noise(seconds, index)
              const r = 26 + 40 * Animation.random(41, index, 3)
              return h.ellipse
                .geometry({
                  at: { x: x, y: y },
                  anchor: "center",
                  width: 2 * (r * (1 + 0.3 * Animation.noise(seconds * 1.5, index + 9))),
                  height: 2 * (r * 0.7),
                })
                .style({ fill: "#404040" })
            }),
          ),
      // Lighten keeps what's brighter: the cream stays, the dark spots take the squares.
      missing <= 0
        ? h.group()
        : h.group
            .style({ blend: "lighten", opacity: Math.min(1, missing) })
            .children(...Checkerboard(h, 32, (seconds * 60) % 64)),
      rainbow <= 0
        ? h.group()
        : h.group
            .style({ blend: "color", opacity: Math.min(1, rainbow) })
            .children(
              h.rect
                .geometry({ width: "fill", height: "fill" })
                .style({
                  fill: Scene.Gradient.Linear({
                    from: { x: 0, y: 0 },
                    to: { x: "100%", y: "100%" },
                    stops: Array.from({ length: 7 }, (_, index) => ({
                      offset: index / 6,
                      color: `hsl(${hue + index * 60} 100% 55%)`,
                    })),
                  }),
                }),
            ),
      DrawEyes(h, eyes, seconds),
    )
