import { Animation, Space, Video } from "corte"
import { clamp01, Film, full, lerp, Stamp, Typed } from "./look.ts"
import type { Part, Token } from "./look.ts"
import { Stage } from "./sources.ts"
import { bar, eras, height, startOf, total, width } from "./timeline.ts"
import type { Era } from "./timeline.ts"

// Today, and the cut: every frame of the film is a function of its number, so this era can play
// any of them at once; then the name, in three dimensions, and the end.

const cream = "#FFFAED"
const lime = "#DCFF47"
const violet = "#5B3DD5"
const coral = "#FF6443"
const lilac = "#CCB7FF"
const night = "#0B0A12"
const muted = "#8E86A3"

// 2026 ------------------------------------------------------------------------------------------

const kw = "#C792EA"
const fn = "#82AAFF"
const type = "#FFCB6B"
const text = "#C3E88D"
const plain = "#E6E1F0"
const prop = "#89DDFF"
const param = "#F78C6C"

const code: ReadonlyArray<ReadonlyArray<Token>> = [
  [
    ["const ", kw],
    ["Film", type],
    [" = ", plain],
    ["Video", plain],
    [".", plain],
    ["view", fn],
    ["({", plain],
  ],
  [
    ["  name", prop],
    [": ", plain],
    ['"Film"', text],
    [",", plain],
  ],
  [
    ["  props", prop],
    [": ", plain],
    ["Schema", plain],
    [".", plain],
    ["Struct", fn],
    ["({ ", plain],
    ["frame", param],
    [": ", plain],
    ["FrameIndex", type],
    [" }),", plain],
  ],
  [
    ["  view", prop],
    [": (", plain],
    ["h", param],
    [", { ", plain],
    ["frame", param],
    [" }) => ", kw],
    ["history", fn],
    ["(", plain],
    ["h", param],
    [", ", plain],
    ["frame", param],
    ["),", plain],
  ],
  [["})", plain]],
]

/** Where the playhead jumps while the narrator speaks: anywhere before today, instantly. */
const scrub = (frame: number) =>
  Math.round(
    Animation.interpolate(
      frame,
      [
        [0, 0],
        [18, 0],
        [32, 1940],
        [44, 160],
        [56, 1290],
        [68, 610],
        [80, 1730],
        [92, 960],
        [104, 1500],
        [118, 1979],
      ],
      "easeInOut",
    ),
  )

const yearAt = (frame: number) => [...eras].reverse().find(({ name }) => frame >= startOf(name))?.year ?? 1878

/** The film at `frame`, shrunk into a box with rounded corners. */
const Thumbnail = (
  h: Video.H,
  draw: Video.Content,
  box: { x: number; y: number; width: number; height: number },
  radius = 16,
) =>
  h.group
    .translateBy({ x: box.x, y: box.y })
    .clip({ x: 0, y: 0, width: box.width, height: box.height, radius })
    .children(
      h.rect.geometry({ x: 0, y: 0, width: box.width, height: box.height }).style({ fill: "#000000" }),
      h.group.transform({ scale: box.width / width }).children(draw),
    )

const wall: ReadonlyArray<readonly [Era, number]> = [
  ["horse", 170],
  ["jam", 175],
  ["moon", 80],
  ["talkie", 96],
  ["color", 70],
  ["tv", 150],
  ["pixels", 96],
  ["demo", 100],
  ["triangles", 70],
]

const slams: ReadonlyArray<readonly [number, string]> = [
  [180, "NO CAMERA."],
  [195, "NO BROWSER."],
  [210, "NO GPU."],
  [225, "JUST TYPESCRIPT."],
]

export const Now: Part = (h, { frame }, ctx) => {
  const backdrop = h.group(
    h.rect.geometry(full).style({ fill: night }),
    h.rect.geometry(full).style({
      fill: {
        kind: "radial",
        center: { x: 1300, y: 560 },
        radius: 1100,
        stops: [
          { offset: 0, color: violet, opacity: 0.32 },
          { offset: 1, color: violet, opacity: 0 },
        ],
      },
    }),
    ...Array.from({ length: 17 }, (_, index) =>
      h.rect.geometry({ x: index * 120, y: 0, width: 1, height }).style({ fill: "#FFFFFF", opacity: 0.04 }),
    ),
    ...Array.from({ length: 10 }, (_, index) =>
      h.rect.geometry({ x: 0, y: index * 120, width, height: 1 }).style({ fill: "#FFFFFF", opacity: 0.04 }),
    ),
  )
  // Today, the code: a view that draws the film from a frame number.
  if (frame < 120) {
    let left = Math.max(0, (frame - 8) * 2.4)
    const lines = code.map((tokens, index) => {
      const count = Math.min(
        left,
        tokens.reduce((sum, [chunk]) => sum + chunk.length, 0),
      )
      left -= count
      return h.label
        .geometry({ x: 146, y: 470 + index * 58 })
        .style({ fontSize: 31, fill: plain, family: "Mono" })
        .children(...(count === 0 ? [" "] : Typed(h, tokens, count)))
    })
    const cardIn = Animation.spring({ frame, fps: 30, damping: 18 })
    const at = scrub(frame)
    const box = { x: 1110, y: 420, width: 704, height: 396 }
    const playhead = box.x + (box.width * at) / total
    return h.group(
      backdrop,
      h.group
        .translateBy({ x: -120 * (1 - cardIn), y: 0 })
        .opacity(cardIn)
        .shadow({ x: 0, y: 24, blur: 40, color: "#000000", opacity: 0.55 })
        .children(
          h.rect
            .geometry({ x: 96, y: 340, width: 975, height: 420, radius: 22 })
            .style({ fill: "#14121C", stroke: { color: "#2A2638", width: 2 } }),
          ...[coral, "#FFC83D", "#4ADE80"].map((fill, index) =>
            h.ellipse.geometry({ cx: 136 + index * 30, cy: 378, rx: 8, ry: 8 }).style({ fill }),
          ),
          h.label
            .geometry({ x: 583, y: 386 })
            .style({ fontSize: 22, fill: muted, family: "Mono", anchor: "middle" })
            .children("history.ts"),
          ...lines,
        ),
      h.group.opacity(Animation.progress(frame, 10, 10)).children(
        h.label
          .geometry({ x: box.x, y: 268 })
          .style({ fontSize: 26, fill: lilac, family: "Bold", letterSpacing: 8 })
          .children("FRAME"),
        h.label
          .geometry({ x: box.x - 6, y: 392 })
          .style({ fontSize: 132, fill: cream, family: "Mono" })
          .children(String(at).padStart(4, "0"), h.span.style({ fontSize: 44, fill: muted }).children(` / ${total}`)),
        h.group
          .shadow({ x: 0, y: 20, blur: 36, color: "#000000", opacity: 0.6 })
          .children(Thumbnail(h, ctx.film(h, at), box)),
        h.label
          .geometry({ x: box.x + 18, y: box.y + 44 })
          .style({
            fontSize: 22,
            fill: night,
            family: "Mono",
            box: { fill: lime, padding: { x: 10, y: 5 }, radius: 6 },
          })
          .children(String(yearAt(at))),
        h.rect.geometry({ x: box.x, y: 872, width: box.width, height: 4, radius: 2 }).style({ fill: "#2A2638" }),
        ...eras.map(({ name }) =>
          h.rect
            .geometry({ x: box.x + (box.width * startOf(name)) / total - 1, y: 862, width: 2, height: 24 })
            .style({ fill: muted }),
        ),
        h.rect.geometry({ x: playhead - 3, y: 850, width: 6, height: 48, radius: 3 }).style({ fill: lime }),
      ),
      Stamp(h, frame, ctx, { text: "2026", family: "Black", fill: cream, start: 2 }),
    )
  }
  // Every frame you just saw: the wall of eras, all playing.
  const out = Animation.progress(frame, 120, 54, "easeInOut")
  const scale = lerp(3.2, 0.9, out)
  const tile = { width: 600, height: 337.5 }
  const gap = 30
  const tiles = wall.map(([era, offset], index) => {
    const x = 30 + (index % 3) * (tile.width + gap)
    const y = 3.75 + Math.floor(index / 3) * (tile.height + gap)
    const length = (eras.find(({ name }) => name === era)?.bars ?? 1) * bar
    const local = (offset + frame - 120) % length
    return h.group(
      Thumbnail(h, ctx.film(h, startOf(era) + local), { x, y, ...tile }, 14),
      h.label
        .geometry({ x: x + 16, y: y + tile.height - 18 })
        .style({ fontSize: 22, fill: night, family: "Mono", box: { fill: cream, padding: { x: 8, y: 4 }, radius: 5 } })
        .children(String(eras.find(({ name }) => name === era)?.year ?? "")),
    )
  })
  const dim = Animation.progress(frame, 176, 6)
  const dark = Animation.progress(frame, 238, 10)
  const slam = [...slams].reverse().find(([at]) => frame >= at)
  const age = slam === undefined ? 0 : frame - slam[0]
  const punch = Animation.spring({ frame: age, fps: 30, damping: 12, stiffness: 320 })
  const shake = slam === undefined || frame >= 240 ? 0 : 16 * Math.exp(-age / 4)
  const cut = Animation.progress(frame, 246, 12, "easeOut")
  const strike = Animation.progress(frame, 274, 10, "easeInOut")
  return h.group(
    backdrop,
    h.group
      .opacity(1 - dark)
      .translateBy({ x: shake * Animation.noise(frame, 71), y: shake * Animation.noise(frame, 72) })
      .children(
        h.group
          .transform({ scale, rotation: -3 * dim, origin: { x: 960, y: 540 } })
          .brightness(1 - 0.68 * dim)
          .blur(5 * dim)
          .children(...tiles),
        ...(slam === undefined || frame >= 240
          ? []
          : [
              ...(age < 3 ? [h.rect.geometry(full).style({ fill: "#FFFFFF", opacity: 0.22 })] : []),
              h.group
                .translateBy({ x: 960, y: 610 })
                .transform({ scale: lerp(1.7, 1, punch), skewX: -8 })
                .children(
                  slam[1] === "JUST TYPESCRIPT."
                    ? h.label
                        .geometry({ x: 0, y: 0 })
                        .style({
                          fontSize: 170,
                          fill: "#FFFFFF",
                          family: "Black",
                          anchor: "middle",
                          box: { fill: "#3178C6", padding: { x: 40, y: 18 }, radius: 18 },
                        })
                        .children(slam[1])
                    : h.label
                        .geometry({ x: 0, y: 0 })
                        .style({ fontSize: 200, fill: cream, family: "Black", anchor: "middle" })
                        .children(slam[1]),
                ),
            ]),
      ),
    // In Spanish, a cut is called…
    ...(frame < 246
      ? []
      : [
          h.group
            .opacity(cut)
            .translateBy({ x: 960, y: 600 })
            .transform({ scale: lerp(0.9, 1, cut) + (0.04 * (frame - 246)) / 54 })
            .children(
              h.label
                .geometry({ x: 0, y: 0 })
                .style({ fontSize: 280, fill: cream, family: "Black", anchor: "middle" })
                .children("cut"),
              h.path
                .geometry({ d: "M -290 -90 L 290 -90" })
                .style({
                  stroke: { color: coral, width: 26, cap: "round", dash: [600, 600], dashOffset: 600 * (1 - strike) },
                }),
            ),
        ]),
    ...(frame < 120 || frame >= 240
      ? []
      : [Stamp(h, frame + 60, ctx, { text: "2026", family: "Black", fill: cream, start: 2 })]),
  )
}

// ¡Corte! ---------------------------------------------------------------------------------------

const letters = ["c", "o", "r", "t", "e"] as const
const letterScale = 2.1
const landAt = (index: number) => 1 + index * 4

const features = [
  "VIDEO",
  "3D",
  "PIXELS",
  "LAYERS",
  "DITHER",
  "VOICES",
  "MUSIC",
  "CAPTIONS",
  "TRANSITIONS",
  "TEXT ON A CURVE",
]

/** A black frame with a round hole in it: the iris that closes a silent film. */
const Iris = (h: Video.H, center: { x: number; y: number }, radius: number) =>
  h.path
    .geometry({
      d:
        `M -10 -10 L ${width + 10} -10 L ${width + 10} ${height + 10} L -10 ${height + 10} Z ` +
        `M ${center.x - radius} ${center.y} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`,
    })
    .style({ fill: "#000000" })

export const Corte: Part = (h, { frame }, ctx) => {
  // Where each letter stands, from the font the model was cut from: the word is centered.
  const advance = letters.map((letter) => Video.textWidth(ctx.fonts, letter, 1, "Black"))
  const word = advance.reduce((sum, value) => sum + value, 0)
  const centers = advance.map(
    (value, index) =>
      (advance.slice(0, index).reduce((sum, other) => sum + other, 0) + value / 2 - word / 2) * letterScale,
  )
  const drift = Animation.progress(frame, 30, 210, "easeInOut")
  const azimuth = (16 * Math.sin(drift * Math.PI * 1.2) * Math.PI) / 180
  const distance = lerp(9.4, 8.4, drift)
  const camera: Space.Camera = {
    position: [distance * Math.sin(azimuth), lerp(0.8, 1.5, drift), distance * Math.cos(azimuth)],
    target: [0, 0.2, 0],
    projection: { kind: "perspective", fov: 32 },
  }
  const landings = letters.map((_, index) => frame - landAt(index))
  const things: ReadonlyArray<Space.Thing> = [
    { mesh: "box", position: [0, -0.06, 0], scale: [60, 0.1, 60], color: "#1A1430" },
    ...letters.map((mesh, index): Space.Thing => {
      const fall = Animation.spring({ frame: landings[index] ?? 0, fps: 30, damping: 13, stiffness: 300 })
      return {
        mesh,
        position: [0, 4.5 * (1 - fall), 0],
        rotation: [-30 * (1 - fall), 0, 0],
        scale: letterScale,
        color: cream,
      }
    }),
  ]
  const shake =
    frame < 40 ? 14 * Math.max(...landings.map((age) => (age >= 6 && age < 18 ? Math.exp(-(age - 6) / 4) : 0))) : 0
  const box = full
  const dust = letters.flatMap((_, index) => {
    const age = (landings[index] ?? 0) - 6
    if (age < 0 || age > 24) return []
    return Array.from({ length: 8 }, (_, puff) => {
      const side = puff % 2 === 0 ? 1 : -1
      const base = Space.project(camera, box, [(centers[index] ?? 0) + side * 0.25, 0.02, 0.2])
      if (base === undefined) return []
      const speed = 3 + Animation.random(81, index, puff) * 6
      return [
        h.ellipse
          .geometry({
            cx: base.x + side * speed * age,
            cy: base.y - age * (1 + Animation.random(82, index, puff) * 2),
            rx: 8 + age,
            ry: 6 + age * 0.7,
          })
          .style({ fill: lilac, opacity: 0.5 * (1 - age / 24) }),
      ]
    }).flat()
  })
  const beams = [-1, 0, 1].map((side) =>
    h.group
      .translateBy({ x: 960 + side * 620, y: -120 })
      .transform({ rotation: side * 18 + 7 * Math.sin(frame / 30 + side) })
      .children(
        h.path.geometry({ d: "M -40 0 L 40 0 L 260 1300 L -260 1300 Z" }).style({
          fill: {
            kind: "linear",
            from: { x: 0, y: 0 },
            to: { x: 0, y: 1300 },
            stops: [
              { offset: 0, color: "#FFFFFF", opacity: 0.22 },
              { offset: 1, color: "#FFFFFF", opacity: 0 },
            ],
          },
        }),
      ),
  )
  const motes = Array.from({ length: 70 }, (_, index) => {
    const y =
      (((Animation.random(83, index, 1) * height - frame * (0.6 + Animation.random(83, index, 2))) % height) + height) %
      height
    return h.ellipse
      .geometry({
        cx: Animation.random(83, index, 0) * width + 30 * Animation.noise(frame / 50, index),
        cy: y,
        rx: 2.2,
        ry: 2.2,
      })
      .style({ fill: cream, opacity: 0.35 })
  })
  const tagline = Animation.spring({ frame: frame - 66, fps: 30, damping: 15 })
  const install = Animation.spring({ frame: frame - 168, fps: 30, damping: 15 })
  const ending = Animation.progress(frame, 240, 18, "easeInOut")
  const closing = Animation.progress(frame, 244, 26, (t) => t * t)
  const fin = Animation.progress(frame, 274, 8)
  const picture = h.group(
    h.rect.geometry(full).style({
      fill: {
        kind: "radial",
        center: { x: 960, y: 420 },
        radius: 1200,
        stops: [
          { offset: 0, color: "#3A2380" },
          { offset: 0.6, color: "#140E2A" },
          { offset: 1, color: night },
        ],
      },
    }),
    h.group.blend("screen").children(...beams),
    ...motes,
    h.group
      .translateBy({ x: shake * Animation.noise(frame, 84), y: shake * Animation.noise(frame, 85) })
      .children(
        h.pixels
          .source(Stage.with({ camera, light: { direction: [-0.45, 0.8, 1.2], ambient: 0.5 }, samples: 2, things }))
          .geometry(box),
        ...dust,
      ),
    ...(frame >= 17 && frame < 23
      ? [h.rect.geometry(full).style({ fill: "#FFFFFF", opacity: 0.5 * (1 - (frame - 17) / 6) })]
      : []),
    h.group
      .translateBy({ x: 960, y: 830 + 40 * (1 - tagline) })
      .opacity(clamp01(tagline))
      .children(
        h.label
          .geometry({ x: 0, y: 0 })
          .style({ fontSize: 76, fill: cream, family: "Black", anchor: "middle" })
          .children("TypeScript in. ", h.span.style({ fill: lime }).children("MP4"), " out."),
      ),
    h.stack
      .row()
      .gap(14)
      .align("center")
      .justify("center")
      .translateBy({ x: 960, y: 908 })
      .children(
        ...features.map((feature, index) => {
          const pop = Animation.spring({ frame: frame - (104 + index * 4), fps: 30, damping: 12 })
          return h.group
            .transform({ scale: Math.max(0.001, pop) })
            .opacity(clamp01(pop))
            .children(
              h.label
                .geometry({ x: 0, y: 0 })
                .style({
                  fontSize: 24,
                  fill: night,
                  family: "Bold",
                  letterSpacing: 2,
                  box: { fill: [lime, cream, lilac, coral][index % 4] ?? lime, padding: { x: 14, y: 7 }, radius: 8 },
                })
                .children(feature),
            )
        }),
      ),
    h.group
      .translateBy({ x: 960, y: 1012 + 30 * (1 - install) })
      .opacity(clamp01(install))
      .children(
        h.label
          .geometry({ x: 0, y: 0 })
          .style({
            fontSize: 50,
            fill: cream,
            family: "Mono",
            anchor: "middle",
            box: { fill: "#0E0C16", padding: { x: 30, y: 14 }, radius: 14, stroke: { color: "#3A3550", width: 2 } },
          })
          .children(h.span.style({ fill: lime }).children("$ "), "bun add corte"),
      ),
  )
  return h.group(
    frame < 240
      ? picture
      : Film(
          h,
          frame,
          { color: true, sepia: 0.8 * ending, grain: 0.2 * ending, flicker: ending, weave: 3 * ending, seed: 89 },
          h.group.saturate(1 - ending).children(picture),
        ),
    ...(frame < 244 ? [] : [Iris(h, { x: 960, y: 520 }, Math.max(0.5, 1200 * (1 - closing)))]),
    ...(frame < 274
      ? []
      : [
          h.group
            .opacity(fin * (0.85 + 0.15 * Animation.random(91, frame)))
            .children(
              h.label
                .geometry({ x: 960, y: 560 })
                .style({ fontSize: 190, fill: "#F4EAD5", family: "Fell", anchor: "middle", letterSpacing: 30 })
                .children("FIN"),
              h.label
                .geometry({ x: 960, y: 650 })
                .style({ fontSize: 34, fill: "#BFB3A0", family: "FellItalic", anchor: "middle" })
                .children("every frame of it TypeScript, drawn by corte"),
              h.label
                .geometry({ x: 960, y: 980 })
                .style({
                  fontSize: 28,
                  fill: "#8C8172",
                  family: "FellItalic",
                  anchor: "middle",
                  maxWidth: 1500,
                  lineHeight: 1.4,
                })
                .children(
                  "The horse in motion: Eadweard Muybridge, 1878. Voices made on this machine by Kokoro, Supertonic and Kitten.",
                ),
            ),
        ]),
  )
}
