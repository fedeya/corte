import type { Video } from "corte"
import { Animation, Scene, Space } from "corte"
import { clamp01, cueOr, full, lerp, Stamp, Vignette } from "./look.ts"
import type { Part } from "./look.ts"
import { Stage, Tunnel } from "./sources.ts"
import { beat, height, width } from "./timeline.ts"

// Computers learn to draw: one bit, then four greens, then the demoscene's tunnels, then whole
// worlds of triangles.

const asset = (id: string) => Scene.AssetId.make(id)

/** The horse of 1878 again, as a sprite: its paper burned to white, its silhouette to black. */
const Sprite = (h: Video.H, frame: number, box: { x: number; y: number; width: number; height: number }) =>
  h.group
    .contrast(2.6)
    .brightness(1.35)
    .saturate(0)
    .children(
      h.video
        .source(asset("gallop"))
        .time(((Math.floor(frame / 2) % 11) + 0.5) / 12)
        .geometry(box)
        .style({ fit: "cover" }),
    )

// 1984 ------------------------------------------------------------------------------------------

const gameBoy = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] as const
const arcade = ["#05010F", "#1B1464", "#6A1B9A", "#E5097F", "#FF6F3C", "#FFD23F", "#FFF8E7"] as const

/** A pointer, drawn the way the first ones were, point at the origin. */
const Pointer = (h: Video.H) =>
  h.path
    .geometry({ d: "M 0 0 L 0 54 L 13 41 L 23 64 L 33 60 L 23 38 L 41 38 Z" })
    .style({ fill: "#000000", stroke: { color: "#FFFFFF", width: 4, join: "miter" } })

export const PixelEra: Part = (h, now, ctx) => {
  const { frame } = now
  // One pixel at a time: the picture comes through finer on every beat.
  const steps = [1 / 160, 1 / 96, 1 / 48, 1 / 24, 1 / 12, 1 / 6]
  const fine = steps[Math.min(steps.length - 1, Math.floor(frame / beat))] ?? 1
  const mac = frame < 90
  const window = { x: 330, y: 190, width: 1260, height: 760 }
  const travel = { x: 1300 + 260 * Animation.noise(frame / 25, 51), y: 700 + 160 * Animation.noise(frame / 25, 52) }
  const game = frame - 90
  const scroll = game * 18
  const hills = Array.from({ length: 6 }, (_, index) => {
    const x = ((((index * 520 - scroll * 0.35) % 3120) + 3120) % 3120) - 600
    return h.ellipse.geometry({ cx: x, cy: 820, rx: 420, ry: 260 }).style({ fill: "#8A8A8A" })
  })
  const stripes = Array.from({ length: 16 }, (_, index) => {
    const x = ((((index * 160 - scroll) % 2560) + 2560) % 2560) - 320
    return h.rect.geometry({ x, y: 880, width: 80, height: 200 }).style({ fill: "#3A3A3A" })
  })
  const palette = game >= 45 ? arcade : gameBoy
  const blink = Math.floor(frame / 8) % 2 === 0
  const ready = frame >= cueOr(now, "arcade", { start: 118, end: 170 }).start
  return h.group(
    mac
      ? h.layer
          .resolution(1 / 4)
          .pixelated()
          .filters({ kind: "dither", palette: ["#000000", "#FFFFFF"] })
          .children(
            h.rect.geometry(full).style({ fill: "#7F7F7F" }),
            h.rect.geometry({ x: 0, y: 0, width, height: 56 }).style({ fill: "#FFFFFF" }),
            h.label
              .geometry({ x: 40, y: 44 })
              .style({ fontSize: 32, fill: "#000000", family: "Pixel" })
              .children("*  File  Edit  View  Special"),
            h.rect.geometry({ x: 0, y: 56, width, height: 4 }).style({ fill: "#000000" }),
            h.group
              .shadow({ x: 16, y: 16, blur: 0, color: "#000000", opacity: 1 })
              .children(h.rect.geometry(window).style({ fill: "#FFFFFF", stroke: { color: "#000000", width: 6 } })),
            ...Array.from({ length: 6 }, (_, index) =>
              h.rect
                .geometry({ x: window.x + 12, y: window.y + 14 + index * 10, width: window.width - 24, height: 4 })
                .style({ fill: "#000000" }),
            ),
            h.label
              .geometry({ x: 960, y: window.y + 58 })
              .style({
                fontSize: 32,
                fill: "#000000",
                family: "Pixel",
                anchor: "middle",
                box: { fill: "#FFFFFF", padding: { x: 18, y: 8 } },
              })
              .children("GALLOP"),
            h.rect
              .geometry({ x: window.x, y: window.y + 80, width: window.width, height: 6 })
              .style({ fill: "#000000" }),
            h.group
              .clip({ x: window.x + 6, y: window.y + 86, width: window.width - 12, height: window.height - 92 })
              .children(
                h.layer
                  .resolution(fine)
                  .pixelated()
                  .children(
                    Sprite(h, frame, {
                      x: window.x + 6,
                      y: window.y + 86,
                      width: window.width - 12,
                      height: window.height - 92,
                    }),
                  ),
              ),
            h.group.translateBy(travel).children(Pointer(h)),
          )
      : h.layer
          .resolution(game >= 45 ? 1 / 8 : 1 / 12)
          .pixelated()
          .filters({ kind: "dither", palette, pattern: "bayer4" })
          .children(
            h.rect.geometry(full).style({
              fill: {
                kind: "linear",
                from: { x: 0, y: 0 },
                to: { x: 0, y: 900 },
                stops: [
                  { offset: 0, color: "#F2F2F2" },
                  { offset: 1, color: "#BDBDBD" },
                ],
              },
            }),
            h.ellipse
              .geometry({ cx: 1540, cy: 230, rx: 110, ry: 110 })
              .style({ fill: "#FFFFFF", stroke: { color: "#9A9A9A", width: 14 } }),
            ...hills,
            h.rect.geometry({ x: 0, y: 880, width, height: 200 }).style({ fill: "#5A5A5A" }),
            ...stripes,
            h.group.blend("multiply").children(Sprite(h, game, { x: 560, y: 380, width: 800, height: 510 })),
            h.label
              .geometry({ x: width - 120, y: 150 })
              .style({ fontSize: 64, fill: "#1E1E1E", family: "Pixel", anchor: "end" })
              .children(`SCORE ${String(1878 + game * 7).padStart(6, "0")}`),
            ...(ready
              ? [
                  h.label
                    .geometry({ x: 960, y: 360 })
                    .style({
                      fontSize: 96,
                      fill: "#000000",
                      family: "Pixel",
                      anchor: "middle",
                      opacity: blink ? 1 : 0.15,
                    })
                    .children("PLAYER 1 READY"),
                ]
              : game >= 6
                ? [
                    h.label
                      .geometry({ x: 960, y: 360 })
                      .style({
                        fontSize: 80,
                        fill: "#141414",
                        family: "Pixel",
                        anchor: "middle",
                        opacity: blink ? 1 : 0,
                      })
                      .children("INSERT COIN"),
                  ]
                : []),
          ),
    Stamp(h, frame, ctx, {
      text: "1984",
      family: "Pixel",
      fill: mac ? "#FFFFFF" : (palette.at(-1) ?? "#FFFFFF"),
      size: 170,
      small: 44,
      stroke: { color: "#000000", width: 18 },
      start: 2,
      top: 150,
    }),
  )
}

// 1993 ------------------------------------------------------------------------------------------

const scrollText =
  "CUADRO PRESENTS A 64K INTRO IN TYPESCRIPT  ***  NO GPU WAS HARMED  ***  GREETINGS TO MUYBRIDGE, MELIES AND EVERY FRAME  ***  CORTE 2026  ***  "

/** Stars rushing at the screen, projected by hand: x and y over depth. */
const Starfield = (h: Video.H, frame: number): ReadonlyArray<Video.Content> =>
  Array.from({ length: 160 }, (_, index) => {
    const depth = 1 - ((Animation.random(61, index, 2) + frame * 0.012) % 1)
    const x = (Animation.random(61, index, 0) - 0.5) * 2
    const y = (Animation.random(61, index, 1) - 0.5) * 2
    const size = (1 - depth) * 7 + 1
    return h.rect
      .geometry({ x: width / 2 + (x / depth) * 500, y: height / 2 + (y / depth) * 300, width: size, height: size })
      .style({ fill: "#FFFFFF", opacity: clamp01((1 - depth) * 1.4) })
  })

const Copper = (h: Video.H, frame: number): ReadonlyArray<Video.Content> =>
  ["#FF2E63", "#FF9F1C", "#F9F871", "#2EC4B6", "#3A86FF", "#B517FF"].map((color, index) => {
    const y = height / 2 + Math.sin(frame * 0.06 + index * 0.55) * 330
    return h.rect.geometry({ x: 0, y: y - 22, width, height: 44 }).style({
      fill: {
        kind: "linear",
        from: { x: 0, y: y - 22 },
        to: { x: 0, y: y + 22 },
        stops: [
          { offset: 0, color: "#000000" },
          { offset: 0.5, color },
          { offset: 1, color: "#000000" },
        ],
      },
    })
  })

/** A sine wave across the frame, for text to ride. */
const wave = (phase: number) => {
  const points = Array.from({ length: 49 }, (_, index) => {
    const x = -100 + index * 45
    return `${x} ${Math.sin(index * 0.45 + phase) * 70}`
  })
  return `M ${points.join(" L ")}`
}

const chrome: Scene.Fill = {
  kind: "linear",
  from: { x: 0, y: -150 },
  to: { x: 0, y: 20 },
  stops: [
    { offset: 0, color: "#FFFFFF" },
    { offset: 0.45, color: "#9AD8FF" },
    { offset: 0.55, color: "#1E2A78" },
    { offset: 0.8, color: "#B9F3FF" },
    { offset: 1, color: "#FFFFFF" },
  ],
}

export const Demo: Part = (h, { frame }, ctx) => {
  const tunnel = frame >= 90
  const logo = Animation.graphemes("CUADRO")
  const spacing = 190
  const scroll = lerp(1.05, -1.9, frame / 180)
  return h.group(
    h.rect.geometry(full).style({ fill: "#000000" }),
    ...(tunnel
      ? [
          h.pixels
            .source(Tunnel.with({ time: (frame - 90) / 30 }))
            .geometry(full)
            .style({ resolution: 1 / 3, sampling: "pixelated" }),
        ]
      : [
          ...Starfield(h, frame),
          h.group
            .blend("screen")
            .opacity(0.85)
            .children(...Copper(h, frame)),
        ]),
    ...(tunnel
      ? []
      : [
          h.group.shadow({ x: 10, y: 14, blur: 0, color: "#000000", opacity: 0.8 }).children(
            ...logo.map((letter, index) => {
              const bounce = Math.abs(Math.sin(frame * 0.16 + index * 0.6)) * 70
              return h.group
                .translateBy({ x: width / 2 + (index - (logo.length - 1) / 2) * spacing, y: 560 - bounce })
                .transform({ scaleX: 1 + 0.12 * Math.sin(frame * 0.2 + index), skewX: -10 })
                .children(
                  h.label
                    .geometry({ x: 0, y: 0 })
                    .style({
                      fontSize: 230,
                      fill: chrome,
                      family: "Black",
                      anchor: "middle",
                      stroke: { color: "#0B0B2E", width: 8, join: "round" },
                    })
                    .children(letter),
                )
            }),
          ),
        ]),
    h.group.shadow({ x: 6, y: 6, blur: 0, color: "#000000", opacity: 1 }).children(
      h.label
        .geometry({ x: 0, y: 930, path: { d: wave(frame * 0.25), offset: scroll } })
        .style({
          fontSize: 52,
          fill: {
            kind: "linear",
            from: { x: 0, y: -50 },
            to: { x: 0, y: 10 },
            stops: [
              { offset: 0, color: "#FFE66D" },
              { offset: 1, color: "#FF2E63" },
            ],
          },
          family: "Pixel",
        })
        .children(scrollText),
    ),
    Stamp(h, frame, ctx, { text: "1993", family: "Term", fill: "#7CFF6B", size: 300, small: 80, start: 2 }),
  )
}

// 1995 ------------------------------------------------------------------------------------------

const red = "#E0303F"
const yellow = "#FFD95A"
const sphere = [1.7, 1.1, 3.0] as const

export const Triangles: Part = (h, { frame }, ctx) => {
  const smooth = frame >= 60
  const orbit = Animation.progress(frame, 0, 240, "easeInOut")
  const angle = ((215 + 85 * orbit) * Math.PI) / 180
  const camera: Space.Camera = {
    position: [lerp(10, 8.2, orbit) * Math.cos(angle), lerp(4.6, 2.9, orbit), lerp(10, 8.2, orbit) * Math.sin(angle)],
    target: [0, 1.0, 0],
    projection: { kind: "perspective", fov: 36 },
  }
  const box = full
  const appear = Animation.spring({ frame: frame - 60, fps: 30, damping: 11 })
  const floor: ReadonlyArray<Space.Thing> = Array.from({ length: 144 }, (_, index) => ({
    mesh: "box",
    position: [(index % 12) - 5.5, -0.1, Math.floor(index / 12) - 5.5],
    scale: [1, 0.2, 1],
    color: ((index % 12) + Math.floor(index / 12)) % 2 === 0 ? red : yellow,
  }))
  const things: ReadonlyArray<Space.Thing> = [
    ...floor,
    ...(frame < 60
      ? []
      : [
          {
            mesh: "teapot",
            position: [0, 0, 0],
            rotation: [0, 160 + frame * 0.6, 0],
            scale: Math.max(0.001, 1.25 * appear),
            color: "#FFFFFF",
          } satisfies Space.Thing,
        ]),
    { mesh: smooth ? "ball" : "ballLow", position: sphere, scale: 2.2, color: "#3D8BFF" },
    { mesh: smooth ? "ball" : "ballLow", position: [-3.1, 0.45, 0.9], scale: 0.9, color: "#FF4F5E" },
    { mesh: smooth ? "vase" : "vaseLow", position: [-1.9, 0, 3.2], scale: 1.4, color: "#2BD47D" },
    {
      mesh: "star",
      position: [3.4, 2.3 + 0.25 * Math.sin(frame / 12), 1.0],
      rotation: [0, frame * 3, 0],
      scale: 1.4,
      color: "#A970FF",
    },
    { mesh: "box", position: [0.3, 0.45, 4.8], rotation: [0, 30 + frame * 0.5, 0], scale: 0.9, color: "#FF9F1C" },
  ]
  const label = (point: readonly [number, number, number], text: string, preferred: 1 | -1, shown: number) => {
    let side = preferred
    const at = Space.project(camera, box, point)
    if (at === undefined || shown <= 0) return []
    side = at.x < 640 ? 1 : at.x > width - 640 ? -1 : side
    const end = { x: at.x + side * 90, y: at.y - 80 }
    return [
      h.ellipse.geometry({ cx: at.x, cy: at.y, rx: 7, ry: 7 }).style({ fill: "#FFFFFF" }),
      h.path
        .geometry({ d: `M ${at.x} ${at.y} L ${end.x} ${end.y} L ${end.x + side * 30} ${end.y}` })
        .style({ stroke: { color: "#FFFFFF", width: 3, dash: [400, 400], dashOffset: 400 * (1 - shown) } }),
      h.label
        .geometry({ x: end.x + side * 40, y: end.y + 11 })
        .style({
          fontSize: 30,
          fill: "#FFFFFF",
          family: "Mono",
          anchor: side === 1 ? "start" : "end",
          opacity: clamp01(shown * 2 - 1),
          box: {
            fill: "#0B0B1A",
            padding: { x: 14, y: 8 },
            radius: 4,
            opacity: 0.85,
            stroke: { color: "#FFFFFF", width: 2, opacity: 0.6 },
          },
        })
        .children(text),
    ]
  }
  // The axes, as a modeller draws them in the corner of its viewport.
  const origin = Space.project(camera, box, [0, 0, 0])
  const gizmo =
    origin === undefined
      ? []
      : (
          [
            [[1, 0, 0], "#FF4D4D", "X"],
            [[0, 1, 0], "#5CFF7A", "Y"],
            [[0, 0, 1], "#4DA6FF", "Z"],
          ] as const
        ).flatMap(([axis, color, name]) => {
          const tip = Space.project(camera, box, axis)
          if (tip === undefined) return []
          const [dx, dy] = [tip.x - origin.x, tip.y - origin.y]
          const length = Math.hypot(dx, dy) || 1
          const end = { x: 120 + (dx / length) * 64, y: 960 + (dy / length) * 64 }
          return [
            h.path
              .geometry({ d: `M 120 960 L ${end.x} ${end.y}` })
              .style({ stroke: { color, width: 5, cap: "round" } }),
            h.label
              .geometry({ x: end.x + (dx / length) * 18, y: end.y + (dy / length) * 18 + 9 })
              .style({ fontSize: 24, fill: color, family: "Mono", anchor: "middle" })
              .children(name),
          ]
        })
  return h.group(
    h.rect.geometry(full).style({
      fill: {
        kind: "linear",
        from: { x: 0, y: 0 },
        to: { x: 0, y: height },
        stops: [
          { offset: 0, color: "#160C33" },
          { offset: 0.55, color: "#3A1C71" },
          { offset: 1, color: "#0E3B4A" },
        ],
      },
    }),
    h.pixels
      .source(Stage.with({ camera, light: { direction: [-0.9, 1.4, -0.5], ambient: 0.45 }, samples: 2, things }))
      .geometry(box),
    ...label([0, 1.45, 0], "UTAH TEAPOT · 1975", 1, Animation.progress(frame, 72, 14)),
    ...label(
      [sphere[0], 2.2, sphere[2]],
      smooth ? "SPHERE · 1,024 TRIANGLES" : "SPHERE · 56 TRIANGLES",
      -1,
      Animation.progress(frame, 24, 14),
    ),
    ...gizmo,
    h.label
      .geometry({ x: width - 64, y: 112 })
      .style({ fontSize: 26, fill: "#FFFFFF", family: "Mono", anchor: "end", opacity: 0.8 })
      .children("PERSPECTIVE · ", h.span.style({ fill: "#DCFF47" }).children(smooth ? "SMOOTH" : "FLAT")),
    Vignette(h, 0.45),
    Stamp(h, frame, ctx, {
      text: "1995",
      family: "Black",
      fill: "#FFFFFF",
      stroke: { color: "#7B2CBF", width: 14 },
      size: 240,
      start: 2,
    }),
  )
}
