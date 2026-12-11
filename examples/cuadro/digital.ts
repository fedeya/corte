import { Easing, Animation, Moment, Scene, Space, Video } from "corte-video"
import { Schema } from "effect"
import { clamp01, full, lerp, type Part, Said, Stamp, Vignette } from "./look.ts"
import { GallopClip } from "./media.ts"
import { Stage, type StageThing, Tunnel } from "./sources.ts"
import { beat, height, width } from "./timeline.ts"
import { Black, Mono, Pixel, Term } from "./fonts.ts"

// Computers learn to draw: one bit, then four greens, then the demoscene's tunnels, then whole
// worlds of triangles.

/**
 * The horse of 1878 again, as a sprite: its paper burned to white, its silhouette to black. It fills
 * what holds it, or runs in `box`.
 */
const Sprite = (h: Video.H, frame: number, box?: { x: number; y: number; width: number; height: number }) =>
  h.group
    .geometry(box === undefined ? full : {})
    .style({ color: { contrast: 2.6, brightness: 1.35, saturate: 0 } })
    .children(
      h.video
        .source(GallopClip)
        .time(((Math.floor(frame / 2) % 11) + 0.5) / 12)
        .geometry(box === undefined ? full : { at: { x: box.x, y: box.y }, width: box.width, height: box.height })
        .style({ fit: "cover" }),
    )

// 1984 ------------------------------------------------------------------------------------------

const gameBoy = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] as const
const arcade = ["#05010F", "#1B1464", "#6A1B9A", "#E5097F", "#FF6F3C", "#FFD23F", "#FFF8E7"] as const

/** A pointer, drawn the way the first ones were, point at the origin. */
const Pointer = (h: Video.H) =>
  h.path
    .source("M 0 0 L 0 54 L 13 41 L 23 64 L 33 60 L 23 38 L 41 38 Z")
    .style({ fill: "#000000", stroke: { color: "#FFFFFF", width: 4, join: "miter" } })

/** The moments of the pixels: the desktop gives way to a game, the game turns to color, and the cabinet speaks. */
export const PixelMarks = Schema.Struct({ game: Moment.Moment, color: Moment.Moment, arcade: Said })

export const PixelEra: Part<typeof PixelMarks.Type> = (h, now, ctx, marks) => {
  const { frame } = now
  // One pixel at a time: the picture comes through finer on every beat.
  const steps = [1 / 160, 1 / 96, 1 / 48, 1 / 24, 1 / 12, 1 / 6]
  const fine = steps[Math.min(steps.length - 1, Math.floor(frame / beat))] ?? 1
  const game = Video.since(now, marks.game)
  const colored = Video.since(now, marks.color) >= 0
  const mac = game < 0
  const travel = { x: 1300 + 260 * Animation.noise(frame / 25, 51), y: 700 + 160 * Animation.noise(frame / 25, 52) }
  const scroll = game * 18
  const hills = Array.from({ length: 6 }, (_, index) => {
    const x = ((((index * 520 - scroll * 0.35) % 3120) + 3120) % 3120) - 600
    return h.ellipse
      .geometry({ at: { x: x, y: 820 }, anchor: "center", width: 840, height: 520 })
      .style({ fill: "#8A8A8A" })
  })
  const stripes = Array.from({ length: 16 }, (_, index) => {
    const x = ((((index * 160 - scroll) % 2560) + 2560) % 2560) - 320
    return h.rect.geometry({ at: { x: x, y: 880 }, width: 80, height: 200 }).style({ fill: "#3A3A3A" })
  })
  const palette = colored ? arcade : gameBoy
  const blink = Math.floor(frame / 8) % 2 === 0
  const ready = Video.since(now, marks.arcade.start) >= 0
  return h.group(
    mac
      ? h.layer
          .geometry(full)
          .style({
            resolution: 1 / 4,
            sampling: "pixelated",
            filters: [Scene.Filter.Dither({ palette: ["#000000", "#FFFFFF"] })],
          })
          .children(
            h.group
              .geometry(full)
              .column()
              .style({ fill: "#7F7F7F" })
              .children(
                h.group
                  .geometry({ width: "fill", height: 56 })
                  .overlap({ padding: { left: 40 }, align: { y: "center" } })
                  .style({ fill: "#FFFFFF" })
                  .children(
                    h.label
                      .style({ fontSize: 32, fill: "#000000", font: Pixel })
                      .children("*  File  Edit  View  Special"),
                  ),
                h.rect.geometry({ width: "fill", height: 4 }).style({ fill: "#000000" }),
                // The window, in the middle of the desktop: its title bar, and the picture in it.
                h.group.geometry({ width: "fill", height: "fill" }).children(
                  h.group
                    .geometry({ align: "center", width: 1260, height: 760 })
                    .column({ padding: { x: 6, bottom: 6 } })
                    .style({
                      fill: "#FFFFFF",
                      stroke: { color: "#000000", width: 6 },
                      shadow: { x: 16, y: 16, blur: 0, color: "#000000", opacity: 1 },
                    })
                    .children(
                      h.group.geometry({ width: "fill", height: 80 }).children(
                        h.group
                          .geometry({ width: "fill" })
                          .column({ gap: 6, padding: { x: 6, top: 14 } })
                          .children(
                            ...Array.from({ length: 6 }, () =>
                              h.rect.geometry({ width: "fill", height: 4 }).style({ fill: "#000000" }),
                            ),
                          ),
                        h.group
                          .geometry({ align: { x: "center" } })
                          .overlap({ padding: { x: 18, y: 8 } })
                          .style({ fill: "#FFFFFF" })
                          .children(h.label.style({ fontSize: 32, fill: "#000000", font: Pixel }).children("GALLOP")),
                      ),
                      h.rect.geometry({ width: "fill", height: 6 }).style({ fill: "#000000" }),
                      h.group
                        .geometry({ width: "fill", height: "fill" })
                        .style({ clip: "box" })
                        .children(
                          h.layer
                            .geometry(full)
                            .style({ resolution: fine, sampling: "pixelated" })
                            .children(Sprite(h, frame)),
                        ),
                    ),
                ),
              ),
            h.group.geometry({ at: travel }).children(Pointer(h)),
          )
      : h.layer
          .geometry(full)
          .style({
            resolution: colored ? 1 / 8 : 1 / 12,
            sampling: "pixelated",
            filters: [Scene.Filter.Dither({ palette, pattern: "bayer4" })],
          })
          .children(
            h.rect
              .style({
                fill: Scene.Gradient.Linear({
                  from: { x: 0, y: 0 },
                  to: { x: 0, y: 900 },
                  stops: [
                    { offset: 0, color: "#F2F2F2" },
                    { offset: 1, color: "#BDBDBD" },
                  ],
                }),
              })
              .geometry(full),
            h.ellipse
              .geometry({ at: { x: 1540, y: 230 }, anchor: "center", width: 220, height: 220 })
              .style({ fill: "#FFFFFF", stroke: { color: "#9A9A9A", width: 14 } }),
            ...hills,
            h.rect.geometry({ align: { y: "end" }, width: "fill", height: 200 }).style({ fill: "#5A5A5A" }),
            ...stripes,
            h.group.style({ blend: "multiply" }).children(Sprite(h, game, { x: 560, y: 380, width: 800, height: 510 })),
            h.group
              .geometry(full)
              .overlap({ padding: { right: 120, top: 100 }, align: { x: "end", y: "start" } })
              .children(
                h.label
                  .style({ fontSize: 64, fill: "#1E1E1E", font: Pixel })
                  .children(`SCORE ${String(1878 + game * 7).padStart(6, "0")}`),
              ),
            h.group
              .geometry(full)
              .overlap({ padding: { top: 290 }, align: { x: "center", y: "start" } })
              .children(
                ...(ready
                  ? [
                      h.label
                        .style({ fontSize: 96, fill: "#000000", font: Pixel, opacity: blink ? 1 : 0.15 })
                        .children("PLAYER 1 READY"),
                    ]
                  : game >= 6
                    ? [
                        h.label
                          .style({ fontSize: 80, fill: "#141414", font: Pixel, opacity: blink ? 1 : 0 })
                          .children("INSERT COIN"),
                      ]
                    : []),
              ),
          ),
    Stamp(h, frame, ctx, {
      text: "1984",
      font: Pixel,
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
      .geometry({
        at: { x: width / 2 + (x / depth) * 500, y: height / 2 + (y / depth) * 300 },
        width: size,
        height: size,
      })
      .style({ fill: "#FFFFFF", opacity: clamp01((1 - depth) * 1.4) })
  })

const Copper = (h: Video.H, frame: number): ReadonlyArray<Video.Content> =>
  ["#FF2E63", "#FF9F1C", "#F9F871", "#2EC4B6", "#3A86FF", "#B517FF"].map((color, index) => {
    const y = height / 2 + Math.sin(frame * 0.06 + index * 0.55) * 330
    return h.rect.geometry({ at: { x: 0, y: y - 22 }, width, height: 44 }).style({
      fill: Scene.Gradient.Linear({
        from: { x: 0, y: 0 },
        to: { x: 0, y: 44 },
        stops: [
          { offset: 0, color: "#000000" },
          { offset: 0.5, color },
          { offset: 1, color: "#000000" },
        ],
      }),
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

// In the letter's box, whose top is 223 px above its baseline at 230 px: from 150 above the
// baseline to 20 below it.
const chrome: Scene.Fill = Scene.Gradient.Linear({
  from: { x: 0, y: 73 },
  to: { x: 0, y: 243 },
  stops: [
    { offset: 0, color: "#FFFFFF" },
    { offset: 0.45, color: "#9AD8FF" },
    { offset: 0.55, color: "#1E2A78" },
    { offset: 0.8, color: "#B9F3FF" },
    { offset: 1, color: "#FFFFFF" },
  ],
})

export const Demo: Part = (h, { frame }, ctx) => {
  const tunnel = frame >= 90
  const logo = Array.from(new Intl.Segmenter().segment("CUADRO"), (part) => part.segment)
  const spacing = 190
  const scroll = lerp(1.05, -1.9, frame / 180)
  return h.group(
    h.rect.style({ fill: "#000000" }).geometry(full),
    ...(tunnel
      ? [
          h.pixels
            .source(Tunnel.with({ time: (frame - 90) / 30 }))
            .geometry(full)
            .style({ resolution: 1 / 3, sampling: "pixelated" }),
        ]
      : [...Starfield(h, frame), h.group.style({ blend: "screen", opacity: 0.85 }).children(...Copper(h, frame))]),
    ...(tunnel
      ? []
      : [
          // The logo, a letter every `spacing` pixels, each bouncing and stretching on its own.
          h.group
            .geometry(full)
            .overlap({ align: "center", padding: { bottom: 120 } })
            .children(
              h.group
                .row()
                .style({ shadow: { x: 10, y: 14, blur: 0, color: "#000000", opacity: 0.8 } })
                .children(
                  ...logo.map((letter, index) =>
                    h.label
                      .geometry({ width: spacing })
                      .style({
                        fontSize: 230,
                        fill: chrome,
                        font: Black,
                        stroke: { color: "#0B0B2E", width: 8, join: "round" },
                        textAlign: "center",
                        translate: { x: 0, y: -Math.abs(Math.sin(frame * 0.16 + index * 0.6)) * 70 },
                        transform: { scaleX: 1 + 0.12 * Math.sin(frame * 0.2 + index), skewX: -10 },
                      })
                      .children(letter),
                  ),
                ),
            ),
        ]),
    h.group.style({ shadow: { x: 6, y: 6, blur: 0, color: "#000000", opacity: 1 } }).children(
      h.label
        .geometry({ at: { x: 0, y: 930 }, path: { d: wave(frame * 0.25), offset: scroll } })
        .style({
          fontSize: 52,
          fill: Scene.Gradient.Linear({
            from: { x: 0, y: -50 },
            to: { x: 0, y: 10 },
            stops: [
              { offset: 0, color: "#FFE66D" },
              { offset: 1, color: "#FF2E63" },
            ],
          }),
          font: Pixel,
        })
        .children(scrollText),
    ),
    Stamp(h, frame, ctx, { text: "1993", font: Term, fill: "#7CFF6B", size: 300, small: 80, start: 2 }),
  )
}

// 1995 ------------------------------------------------------------------------------------------

const red = "#E0303F"
const yellow = "#FFD95A"
const sphere = [1.7, 1.1, 3.0] as const

/** The moment the facets go smooth. */
export const TriangleMarks = Schema.Struct({ smooth: Moment.Moment })

export const Triangles: Part<typeof TriangleMarks.Type> = (h, now, ctx, marks) => {
  const { frame } = now
  const smoothed = Video.since(now, marks.smooth)
  const smooth = smoothed >= 0
  const orbit = Animation.progress(frame, { from: 0, to: 240, easing: Easing.easeInOut })
  const angle = ((215 + 85 * orbit) * Math.PI) / 180
  const camera: Space.Camera = {
    position: [lerp(10, 8.2, orbit) * Math.cos(angle), lerp(4.6, 2.9, orbit), lerp(10, 8.2, orbit) * Math.sin(angle)],
    target: [0, 1.0, 0],
    projection: { kind: "perspective", fov: 36 },
  }
  const box = { x: 0, y: 0, width, height }
  const appear = Animation.spring({ frame: smoothed, fps: now.fps, damping: 11 })
  const floor: ReadonlyArray<StageThing> = Array.from({ length: 144 }, (_, index) => ({
    mesh: "box",
    position: [(index % 12) - 5.5, -0.1, Math.floor(index / 12) - 5.5],
    scale: [1, 0.2, 1],
    color: ((index % 12) + Math.floor(index / 12)) % 2 === 0 ? red : yellow,
  }))
  const things: ReadonlyArray<StageThing> = [
    ...floor,
    ...(smoothed < 0
      ? []
      : [
          {
            mesh: "teapot",
            position: [0, 0, 0],
            rotation: [0, 160 + frame * 0.6, 0],
            scale: Math.max(0.001, 1.25 * appear),
            color: "#FFFFFF",
          } satisfies StageThing,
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
      h.ellipse
        .geometry({ at: { x: at.x, y: at.y }, anchor: "center", width: 14, height: 14 })
        .style({ fill: "#FFFFFF" }),
      h.path
        .source(`M ${at.x} ${at.y} L ${end.x} ${end.y} L ${end.x + side * 30} ${end.y}`)
        .style({ stroke: { color: "#FFFFFF", width: 3, dash: [400, 400], dashOffset: 400 * (1 - shown) } }),
      h.group
        .geometry({
          at: { x: end.x + side * (40 - 14), y: end.y + 11 },
          anchor: { x: side === 1 ? "start" : "end", y: "baseline" },
        })
        .overlap({ padding: { x: 14, y: 8 } })
        .style({
          fill: "#0B0B1A",
          radius: 4,
          stroke: { color: "#FFFFFF", width: 2, opacity: 0.6 * 0.85 },
          fillOpacity: 0.85,
          opacity: clamp01(shown * 2 - 1),
        })
        .children(h.label.style({ fontSize: 30, fill: "#FFFFFF", font: Mono }).children(text)),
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
            h.path.source(`M 120 960 L ${end.x} ${end.y}`).style({ stroke: { color, width: 5, cap: "round" } }),
            h.label
              .geometry({
                at: { x: end.x + (dx / length) * 18, y: end.y + (dy / length) * 18 + 9 },
                anchor: { x: "center", y: "baseline" },
              })
              .style({ fontSize: 24, fill: color, font: Mono, textAlign: "center" })
              .children(name),
          ]
        })
  return h.group(
    h.rect
      .style({
        fill: Scene.Gradient.Linear({
          from: { x: 0, y: 0 },
          to: { x: 0, y: height },
          stops: [
            { offset: 0, color: "#160C33" },
            { offset: 0.55, color: "#3A1C71" },
            { offset: 1, color: "#0E3B4A" },
          ],
        }),
      })
      .geometry(full),
    h.pixels
      .source(Stage.with({ camera, light: { direction: [-0.9, 1.4, -0.5], ambient: 0.17 }, things }))
      .geometry(full),
    ...label(
      [0, 1.45, 0],
      "UTAH TEAPOT · 1975",
      1,
      Animation.progress(frame, { from: 72, to: 86, easing: Easing.easeOut }),
    ),
    ...label(
      [sphere[0], 2.2, sphere[2]],
      smooth ? "SPHERE · 1,024 TRIANGLES" : "SPHERE · 56 TRIANGLES",
      -1,
      Animation.progress(frame, { from: 24, to: 38, easing: Easing.easeOut }),
    ),
    ...gizmo,
    h.group
      .geometry(full)
      .overlap({ padding: { right: 64, top: 86 }, align: { x: "end", y: "start" } })
      .children(
        h.label
          .style({ fontSize: 26, fill: "#FFFFFF", font: Mono, opacity: 0.8 })
          .children("PERSPECTIVE · ", h.span.style({ fill: "#DCFF47" }).children(smooth ? "SMOOTH" : "FLAT")),
      ),
    Vignette(h, 0.45),
    Stamp(h, frame, ctx, {
      text: "1995",
      font: Black,
      fill: "#FFFFFF",
      stroke: { color: "#7B2CBF", width: 14 },
      size: 240,
      start: 2,
    }),
  )
}
