import { Filters, Easing, Animation, Moment, Scene, Space, Video } from "corte-video"
import { Schema } from "effect"
import { clamp01, full, lerp, type Part, pose, Stamp, through, Vignette } from "./look.ts"
import { GallopClip } from "./media.ts"
import { models, type StageThing, Tunnel } from "./sources.ts"
import { height, width } from "./timeline.ts"
import { Black, Mono, Pixel, Term } from "./fonts.ts"

// Computers learn to draw: one bit, then four greens, then the demoscene's tunnels, then whole
// worlds of triangles.

/**
 * The horse of 1878 again, as a sprite, running at fifteen photographs a second from the start of
 * the stretch `running` is of, or for so many seconds since a mark: its paper burned to white, its
 * silhouette to black. It fills what holds it, or runs in `box`.
 */
const Sprite = (
  h: Video.H,
  running: Video.Now | number,
  box?: { x: number; y: number; width: number; height: number },
) =>
  h.group
    .geometry(box === undefined ? full : {})
    .style({ color: { contrast: 2.6, brightness: 1.35, saturate: 0 } })
    .children(
      h.video
        .source(GallopClip)
        .time(((pose(running, 15) % 11) + 0.5) / 12)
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
    .style({ fill: "#000000", stroke: { paint: "#FFFFFF", width: 4, join: "miter" } })

/** The moments of the pixels: the desktop gives way to a game, the game turns to color, and the cabinet speaks. */
export const PixelMarks = Schema.Struct({ game: Moment.Moment, color: Moment.Moment, arcade: Moment.Range })

export const PixelEra: Part<typeof PixelMarks.Type> = (h, now, ctx, marks) => {
  // One pixel at a time: the picture comes through finer on every beat.
  const steps = [1 / 160, 1 / 96, 1 / 48, 1 / 24, 1 / 12, 1 / 6]
  const fine = steps[Math.min(steps.length - 1, ctx.beats(now))] ?? 1
  // Seconds into the game, once the desktop has given way to it.
  const game = Video.since(now, marks.game)
  const mac = !Video.within(now, { start: marks.game })
  const colored = Video.within(now, { start: marks.color })
  const travel = {
    x: 1300 + 260 * Animation.noise(now.age * 1.2, 51),
    y: 700 + 160 * Animation.noise(now.age * 1.2, 52),
  }
  // The ground goes by at 540 pixels a second.
  const scroll = game * 540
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
  // What the game says: for a coin, a moment into it, and that it's ready, once the cabinet speaks.
  // Each blinks twice a second from when it comes up.
  const coin = Moment.add(marks.game, "0.2 seconds")
  const ready = marks.arcade.start
  const lit = (since: Moment.Moment) => pose(Video.since(now, since), 4) % 2 === 0
  return h.group(
    mac
      ? h.layer
          .geometry(full)
          .style({
            resolution: 1 / 4,
            sampling: "pixelated",
            filters: [Filters.Dither.with({ palette: ["#000000", "#FFFFFF"] })],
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
                      stroke: { paint: "#000000", width: 6 },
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
                            .children(Sprite(h, now)),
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
            filters: [Filters.Dither.with({ palette, pattern: "bayer4" })],
          })
          .children(
            h.rect
              .style({
                fill: Scene.Paint.Linear({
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
              .style({ fill: "#FFFFFF", stroke: { paint: "#9A9A9A", width: 14 } }),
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
                  .children(`SCORE ${String(Math.round(1878 + game * 210)).padStart(6, "0")}`),
              ),
            h.group
              .geometry(full)
              .overlap({ padding: { top: 290 }, align: { x: "center", y: "start" } })
              .children(
                ...(Video.within(now, { start: ready })
                  ? [
                      h.label
                        .style({ fontSize: 96, fill: "#000000", font: Pixel, opacity: lit(ready) ? 1 : 0.15 })
                        .children("PLAYER 1 READY"),
                    ]
                  : Video.within(now, { start: coin })
                    ? [
                        h.label
                          .style({ fontSize: 80, fill: "#141414", font: Pixel, opacity: lit(coin) ? 1 : 0 })
                          .children("INSERT COIN"),
                      ]
                    : []),
              ),
          ),
    Stamp(h, now, ctx, {
      text: "1984",
      font: Pixel,
      fill: mac ? "#FFFFFF" : (palette.at(-1) ?? "#FFFFFF"),
      size: 170,
      small: 44,
      stroke: { paint: "#000000", width: 18 },
      top: 150,
    }),
  )
}

// 1993 ------------------------------------------------------------------------------------------

const scrollText =
  "CUADRO PRESENTS A 64K INTRO IN TYPESCRIPT  ***  NO GPU WAS HARMED  ***  GREETINGS TO MUYBRIDGE, MELIES AND EVERY FRAME  ***  CORTE 2026  ***  "

/** Stars rushing at the screen, projected by hand: x and y over depth. */
const Starfield = (h: Video.H, seconds: number): ReadonlyArray<Video.Content> =>
  Array.from({ length: 160 }, (_, index) => {
    const depth = 1 - ((Animation.random(61, index, 2) + seconds * 0.36) % 1)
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

const Copper = (h: Video.H, seconds: number): ReadonlyArray<Video.Content> =>
  ["#FF2E63", "#FF9F1C", "#F9F871", "#2EC4B6", "#3A86FF", "#B517FF"].map((color, index) => {
    const y = height / 2 + Math.sin(seconds * 1.8 + index * 0.55) * 330
    return h.rect.geometry({ at: { x: 0, y: y - 22 }, width, height: 44 }).style({
      fill: Scene.Paint.Linear({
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

/** The moment the stars and the logo give way to the tunnel, on the score's drop. */
export const DemoMarks = Schema.Struct({ tunnel: Moment.Moment })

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
const chrome: Scene.Paint = Scene.Paint.Linear({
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

export const Demo: Part<typeof DemoMarks.Type> = (h, now, ctx, marks) => {
  const seconds = now.age
  // Stars and the logo, then the tunnel, where the drums come in.
  const tunnel = Video.within(now, { start: marks.tunnel })
  const logo = Array.from(new Intl.Segmenter().segment("CUADRO"), (part) => part.segment)
  const spacing = 190
  // The scroller crosses the frame once, all through the era.
  const scroll = lerp(1.05, -1.9, through(now))
  return h.group(
    h.rect.style({ fill: "#000000" }).geometry(full),
    ...(tunnel
      ? [
          h.pixels
            .source(Tunnel.with({ time: Video.since(now, marks.tunnel) }))
            .geometry(full)
            .style({ resolution: 1 / 3, sampling: "pixelated" }),
        ]
      : [...Starfield(h, seconds), h.group.style({ blend: "screen", opacity: 0.85 }).children(...Copper(h, seconds))]),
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
                        stroke: { paint: "#0B0B2E", width: 8, join: "round" },
                        textAlign: "center",
                        translate: { x: 0, y: -Math.abs(Math.sin(seconds * 4.8 + index * 0.6)) * 70 },
                        transform: { scaleX: 1 + 0.12 * Math.sin(seconds * 6 + index), skewX: -10 },
                      })
                      .children(letter),
                  ),
                ),
            ),
        ]),
    h.group.style({ shadow: { x: 6, y: 6, blur: 0, color: "#000000", opacity: 1 } }).children(
      h.label
        .geometry({ at: { x: 0, y: 930 }, path: { d: wave(seconds * 7.5), offset: scroll } })
        .style({
          fontSize: 52,
          fill: Scene.Paint.Linear({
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
    Stamp(h, now, ctx, { text: "1993", font: Term, fill: "#7CFF6B", size: 300, small: 80 }),
  )
}

// 1995 ------------------------------------------------------------------------------------------

const red = "#E0303F"
const yellow = "#FFD95A"
const sphere = [1.7, 1.1, 3.0] as const

/** The moment the facets go smooth. */
export const TriangleMarks = Schema.Struct({ smooth: Moment.Moment })

const teapotPop = Easing.spring({ overshoot: 0.23 })

export const Triangles: Part<typeof TriangleMarks.Type> = (h, now, ctx, marks) => {
  const seconds = now.age
  const smooth = Video.within(now, { start: marks.smooth })
  // The camera orbits all through the era.
  const orbit = Animation.progress(now, {}, { easing: Easing.easeInOut })
  const angle = ((215 + 85 * orbit) * Math.PI) / 180
  const camera: Space.Camera = {
    position: [lerp(10, 8.2, orbit) * Math.cos(angle), lerp(4.6, 2.9, orbit), lerp(10, 8.2, orbit) * Math.sin(angle)],
    target: [0, 1.0, 0],
    projection: { kind: "perspective", fov: 36 },
  }
  const box = { x: 0, y: 0, width, height }
  // The teapot pops in where the facets go smooth.
  const appear = Animation.progress(now, { start: marks.smooth, length: "0.91 seconds" }, { easing: teapotPop })
  const floor: ReadonlyArray<StageThing> = Array.from({ length: 144 }, (_, index) =>
    Space.tags
      .mesh(models.box)
      .position([(index % 12) - 5.5, -0.1, Math.floor(index / 12) - 5.5])
      .scale([1, 0.2, 1])
      .material({ color: ((index % 12) + Math.floor(index / 12)) % 2 === 0 ? red : yellow }),
  )
  const things: ReadonlyArray<StageThing> = [
    ...floor,
    ...(!smooth
      ? []
      : [
          Space.tags
            .mesh(models.teapot)
            .position([0, 0, 0])
            .rotation([0, 160 + seconds * 18, 0])
            .scale(Math.max(0.001, 1.25 * appear)) satisfies StageThing,
        ]),
    Space.tags
      .mesh(smooth ? models.ball : models.ballLow)
      .position(sphere)
      .scale(2.2)
      .material({ color: "#3D8BFF" }),
    Space.tags
      .mesh(smooth ? models.ball : models.ballLow)
      .position([-3.1, 0.45, 0.9])
      .scale(0.9)
      .material({ color: "#FF4F5E" }),
    Space.tags
      .mesh(smooth ? models.vase : models.vaseLow)
      .position([-1.9, 0, 3.2])
      .scale(1.4)
      .material({ color: "#2BD47D" }),
    Space.tags
      .mesh(models.star)
      .position([3.4, 2.3 + 0.25 * Math.sin(seconds * 2.5), 1.0])
      .rotation([0, seconds * 90, 0])
      .scale(1.4)
      .material({ color: "#A970FF" }),
    Space.tags
      .mesh(models.box)
      .position([0.3, 0.45, 4.8])
      .rotation([0, 30 + seconds * 15, 0])
      .scale(0.9)
      .material({ color: "#FF9F1C" }),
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
        .style({ stroke: { paint: "#FFFFFF", width: 3, dash: [400, 400], dashOffset: 400 * (1 - shown) } }),
      h.group
        .geometry({
          at: { x: end.x + side * (40 - 14), y: end.y + 11 },
          anchor: { x: side === 1 ? "start" : "end", y: "baseline" },
        })
        .overlap({ padding: { x: 14, y: 8 } })
        .style({
          fill: "#0B0B1A",
          radius: 4,
          stroke: { paint: "#FFFFFF", width: 2, opacity: 0.6 * 0.85 },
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
            h.path.source(`M 120 960 L ${end.x} ${end.y}`).style({ stroke: { paint: color, width: 5, cap: "round" } }),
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
        fill: Scene.Paint.Linear({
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
    h
      .space(
        Space.tags.world
          .camera(camera)
          .environment({ light: { direction: [-0.9, 1.4, -0.5], ambient: 0.17 } })
          .children(things),
      )
      .geometry(full),
    ...label(
      [0, 1.45, 0],
      "UTAH TEAPOT · 1975",
      1,
      // Its label is drawn a moment after it lands.
      Animation.progress(
        now,
        { start: Moment.add(marks.smooth, "0.4 seconds"), length: "0.45 seconds" },
        { easing: Easing.easeOut },
      ),
    ),
    ...label(
      [sphere[0], 2.2, sphere[2]],
      smooth ? "SPHERE · 1,024 TRIANGLES" : "SPHERE · 56 TRIANGLES",
      -1,
      Animation.progress(now, { start: "0.8 seconds", length: "0.45 seconds" }, { easing: Easing.easeOut }),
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
    Stamp(h, now, ctx, {
      text: "1995",
      font: Black,
      fill: "#FFFFFF",
      stroke: { paint: "#7B2CBF", width: 14 },
      size: 240,
    }),
  )
}
