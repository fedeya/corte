import { Schema } from "effect"
import { Animation, Audio, Captions, Composition, Sequence, Speech, Video, VideoUI } from "corte"
import { AssetId } from "corte/Scene"
import { inter } from "../hello-video/settings.ts"
import { soundtrack } from "./cuts-score.ts"
import { type Cut, type Feature, finale, fps, intro, type Line, segments, type Speaker, storm, stormCuts, video } from "./cuts-timeline.ts"

// Every Cut: the feature reel. Each feature gets its moment and is cut off, every time by a
// different kind of cut, since in Spanish "corte" is all of them. A capybara directs.

const ink = "#141222"
const night = "#0E0C18"
const rule = "#3A3557"
const paper = "#F0E7D5"
const white = "#FFFAED"
const lime = "#DCFF47"
const solar = "#FFD048"
const orange = "#FF6443"
const lilac = "#CCB7FF"
const violet = "#5B3DD5"
const muted = "#8E86A3"
const red = "#FF4B3A"
const sky = "#8FD3FF"
const pink = "#FF7AB8"
const blue = "#3D7BFF"

const mono = "JetBrains Mono"
const { width, height } = video
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const ease = (value: number) => Animation.Easing.easeOut(clamp(value))
const easeIn = (value: number) => Animation.Easing.easeIn(clamp(value))
const easeInOut = (value: number) => Animation.Easing.easeInOut(clamp(value))
const back = (value: number) => Animation.Easing.backOut(clamp(value))
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress
const spring = (frame: number, delay: number, damping = 13) => Animation.spring({ frame, fps, delay, damping })
const bump = (value: number) => value <= 0 || value >= 1 ? 0 : Math.sin(Math.PI * value)
// From 0 to 1 over five frames after `from`, and back to 0 over five frames after `to`.
const during = (at: number, from: number, to: number) => Math.min(clamp((at - from) / 5), clamp((to + 5 - at) / 5))

const asset = {
  orbita: AssetId.make("orbita"),
  terminal: AssetId.make("terminal"),
  rupture: AssetId.make("rupture"),
  piloto: AssetId.make("piloto"),
  dailies: AssetId.make("dailies"),
  duck: AssetId.make("duck"),
}
const poses: ReadonlyArray<Cut> = ["take", "snip", "clipboard", "slash", "blackout", "butcher", "price", "corten"]
const pose = (cut: Cut) => AssetId.make(`director-${cut}`)

const solid = (h: Video.H, fill: string) => h.rect.paint({ x: 0, y: 0, width, height, fill })

/** A tint of one color at an opacity, as a fill: a gradient whose stops agree. */
const tint = (color: string, opacity: number) => ({
  kind: "linear" as const, from: { x: 0, y: 0 }, to: { x: 1, y: 0 },
  stops: [{ offset: 0, color, opacity }, { offset: 1, color, opacity }] as const,
})

/** Two eyes looking somewhere, `look` from -1 to 1 on each axis. */
const eyes = (h: Video.H, x: number, y: number, size: number, look: { readonly x: number; readonly y: number }): ReadonlyArray<Video.Content> =>
  [-1, 1].flatMap((side) => [
    h.ellipse.paint({ cx: x + side * size * 1.25, cy: y, rx: size, ry: size, fill: "#FFFFFF", stroke: { color: ink, width: 3 } }),
    h.ellipse.paint({ cx: x + side * size * 1.25 + look.x * size * 0.42, cy: y + look.y * size * 0.42, rx: size * 0.52, ry: size * 0.52, fill: ink }),
  ])

const chip = (h: Video.H, text: string, fill: string): Video.Content =>
  h.label.paint({ x: 0, y: 0, fontSize: 28, fill: ink, family: mono, box: { fill, padding: { x: 16, y: 8 }, radius: 10 } }).children(text)

/** A row of chips that keep their places while each fades in. */
const chips = (h: Video.H, y: number, list: ReadonlyArray<readonly [string, string, number]>): Video.Content =>
  h.stack.row().gap(14).align("center").justify("center").translateBy({ x: width / 2, y })
    .children(...list.map(([text, fill, shown]) => h.group.opacity(clamp(shown)).children(chip(h, text, fill))))

const star = (x: number, y: number, size: number) =>
  `M ${x} ${y - size} Q ${x} ${y} ${x + size} ${y} Q ${x} ${y} ${x} ${y + size} Q ${x} ${y} ${x - size} ${y} Q ${x} ${y} ${x} ${y - size} Z`

/** The feature's name: on a band across the frame as it starts, for anyone watching muted, then in the corner. */
const hud = (h: Video.H, index: number, light: boolean, at: number): Video.Content => {
  const title = (segments[index]?.title ?? "").toUpperCase()
  // In from the left, a beat to read, out to the right.
  const x = width * (easeIn((at - 16) / 6) - (1 - ease(at / 6)))
  return h.group(
    ...(at < 22 ? [h.group.translateBy({ x, y: 0 }).children(
      h.rect.paint({ x: 0, y: 430, width, height: 190, fill: tint(night, 0.92) }),
      h.rect.paint({ x: 0, y: 430, width, height: 6, fill: red }),
      h.rect.paint({ x: 0, y: 614, width, height: 6, fill: red }),
      h.label.paint({ x: width / 2, y: 557, fontSize: 88, fill: white, anchor: "middle" }).children(
        h.span.paint({ fontSize: 40, fill: white, family: mono, box: { fill: red, padding: { x: 14, y: 8 }, radius: 8 } }).children(`${index + 1}/8`),
        `  ${title}`,
      ),
    )] : []),
    h.label.paint({ x: 72, y: 92, fontSize: 24, fill: light ? ink : white, family: mono, letterSpacing: 3, opacity: 0.9 * ease((at - 18) / 6) }).children(
      h.span.paint({ fill: white, box: { fill: red, padding: { x: 10, y: 5 }, radius: 6 } }).children(`${index + 1}/8`),
      `  ${title}`,
    ),
  )
}

// 1. Every frame is a function: the ball rolls on, and the playhead keeps dragging it back to 42.
const scrub = (at: number) => {
  if (at < 50) return at
  if (at < 56) return mix(50, 42, ease((at - 50) / 6))
  const loop = (at - 56) % 18
  if (loop < 10) return 42 + loop * 0.6
  if (loop < 14) return mix(48, 42, ease((loop - 10) / 4))
  return 42
}

const frames = (h: Video.H, at: number): Video.Content => {
  const shown = scrub(at)
  const loop = at < 56 ? -1 : (at - 56) % 18
  const dragged = loop >= 10 && loop < 14
  const x = 280 + 26 * shown
  const y = 560 - 34 * Math.abs(Math.sin(shown * 0.32))
  const tick = (frame: number) => 160 + frame * (1600 / 60)
  const arrived = loop >= 14 ? ease((loop - 14) / 4) : 0
  return h.group(
    solid(h, night),
    h.group.opacity(0.07).children(
      ...Array.from({ length: 25 }, (_, index) => h.rect.paint({ x: index * 80, y: 0, width: 2, height, fill: white })),
      ...Array.from({ length: 14 }, (_, index) => h.rect.paint({ x: 0, y: index * 80, width, height: 2, fill: white })),
    ),
    h.label.paint({
      x: 120, y: 196, fontSize: 32, fill: white, family: mono, lineHeight: 1.5,
      box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 28, y: 22 }, radius: 16 },
    }).children(
      h.span.paint({ fill: lilac }).children("view"), ": (h, { ", h.span.paint({ fill: lime }).children("frame"), " }) =>\n",
      "  h.ellipse.paint({ cx: ", h.span.paint({ fill: solar }).children("280 + 26"), " * ", h.span.paint({ fill: lime }).children("frame"), " })",
    ),
    h.label.paint({ x: 1290, y: 244, fontSize: 32, fill: muted, family: mono })
      .children("// frame = ", h.span.paint({ fill: lime }).children(String(Math.round(shown)))),
    ...(dragged ? [0.5, 0.3, 0.15].map((opacity, index) =>
      h.ellipse.paint({ cx: x + (index + 1) * 46, cy: y, rx: 90, ry: 90, fill: lime, opacity })) : []),
    ...(arrived > 0 ? [h.ellipse.paint({ cx: x, cy: y, rx: 90 + 70 * arrived, ry: 90 + 70 * arrived, stroke: { color: lime, width: 6 }, opacity: 1 - arrived })] : []),
    h.ellipse.paint({ cx: x, cy: y, rx: 90, ry: 90, fill: lime }),
    h.ellipse.paint({ cx: x - 34, cy: y - 42, rx: 22, ry: 14, fill: "#FFFFFF", opacity: 0.6 }),
    ...eyes(h, x + 8, y - 12, 18, { x: dragged ? -1 : 1, y: at >= 80 ? -0.6 : 0 }),
    ...(at >= 64 ? [h.label.paint({
      x: 1372, y: 770, fontSize: 30, fill: white, family: mono, anchor: "middle", opacity: ease((at - 64) / 8),
      box: { fill: "#1E1A33", stroke: { color: lime, width: 3 }, padding: { x: 18, y: 10 }, radius: 12 },
    }).children("frame 42 → the same picture, every time")] : []),
    h.rect.paint({ x: 160, y: 880, width: 1600, height: 4, fill: muted }),
    ...Array.from({ length: 13 }, (_, index) => h.group(
      h.rect.paint({ x: tick(index * 5) - 1, y: 868, width: 3, height: index % 2 === 0 ? 28 : 16, fill: muted }),
      ...(index % 2 === 0 ? [h.label.paint({ x: tick(index * 5), y: 930, fontSize: 22, fill: muted, family: mono, anchor: "middle" }).children(String(index * 5))] : []),
    )),
    h.label.paint({ x: tick(42), y: 852, fontSize: 24, fill: lime, family: mono, anchor: "middle" }).children("42"),
    h.rect.paint({ x: tick(shown) - 2, y: 860, width: 5, height: 48, fill: orange }),
    h.path.paint({ d: `M ${tick(shown) - 14} 848 L ${tick(shown) + 14} 848 L ${tick(shown)} 866 Z`, fill: orange }),
  )
}

// 2. Text and layout: the walls close in, and the text wraps to whatever room is left.
const text = (h: Video.H, at: number): Video.Content => {
  const squeeze = easeInOut((at - 20) / 126)
  const shake = at > 20 && at < 146 ? Math.sin(at * 2.3) * 3 : 0
  const left = mix(100, 645, squeeze) + shake
  const right = mix(1820, 1275, squeeze) - shake
  const maxWidth = right - left - 110
  const wall = (from: number, to: number, edge: number) => h.group(
    h.rect.paint({ x: from, y: 0, width: to - from, height, fill: "#3A3846" }),
    h.group.clip({ x: edge - 22, y: 0, width: 44, height }).children(
      h.rect.paint({ x: edge - 22, y: 0, width: 44, height, fill: solar }),
      ...Array.from({ length: 20 }, (_, index) => h.path.paint({
        d: `M ${edge - 22} ${index * 64 - 40} L ${edge + 22} ${index * 64} L ${edge + 22} ${index * 64 + 30} L ${edge - 22} ${index * 64 - 10} Z`,
        fill: ink,
      })),
    ),
  )
  return h.group(
    solid(h, paper),
    h.label.paint({
      x: width / 2, y: 320, fontSize: 64, fill: ink, anchor: "middle", maxWidth, lineHeight: 1.1,
      box: { fill: white, stroke: { color: ink, width: 4 }, padding: { x: 36, y: 28 }, radius: 22 },
    }).children("Text laid out from the font's own metrics wraps to whatever room it gets."),
    wall(-40, left, left),
    wall(right, width + 40, right),
    h.label.paint({ x: width / 2, y: 168, fontSize: 34, fill: ink, family: mono, anchor: "middle", box: { fill: white, padding: { x: 16, y: 8 }, radius: 10 } })
      .children("maxWidth: ", h.span.paint({ fill: red }).children(String(Math.round(maxWidth)))),
  )
}

// 3. Effects: a gray button gets the full makeover, one effect a beat.
const effects = (h: Video.H, at: number): Video.Content => {
  const card = { x: 510, y: 300, width: 900, height: 420, radius: 44 }
  const gradient = ease((at - 12) / 14)
  const shadow = ease((at - 28) / 12)
  const blurred = ease((at - 44) / 14)
  const glow = clamp((at - 58) / 34)
  const dash = ease((at - 70) / 10)
  const shine = clamp((at - 86) / 18)
  const after = at >= 104
  const lifted = shadow > 0.01 ? h.group.shadow({ x: 0, y: 46 * shadow, blur: 54 * shadow, color: "#000000", opacity: 0.65 * shadow }) : h.group
  const sparkle = (x: number, y: number, size: number, delay: number) =>
    h.path.paint({ d: star(x, y, size * back((at - delay) / 8)), fill: white, opacity: clamp((at - delay) / 3) })
  return h.group(
    h.rect.paint({
      x: 0, y: 0, width, height,
      fill: { kind: "radial", center: { x: 960, y: 520 }, radius: 1300, radiusY: 900, stops: [{ offset: 0, color: "#3B2A8F" }, { offset: 1, color: night }] },
    }),
    h.group.blur(40).opacity(blurred).children(
      ...[lime, pink, solar, blue, orange, lilac].map((fill, index) => h.ellipse.paint({
        cx: 960 + 700 * Math.cos(index * 1.1 + at / 40), cy: 520 + 330 * Math.sin(index * 1.7 + at / 50), rx: 110, ry: 110, fill, opacity: 0.8,
      })),
    ),
    lifted.children(
      h.rect.paint({ ...card, fill: "#B9B6C4" }),
      h.group.clip({ x: card.x, y: card.y, width: Math.max(1, card.width * gradient), height: card.height, radius: card.radius }).children(
        h.rect.paint({
          ...card,
          fill: { kind: "linear", from: { x: card.x, y: card.y }, to: { x: card.x + card.width, y: card.y + card.height }, stops: [
            { offset: 0, color: orange }, { offset: 0.5, color: pink }, { offset: 1, color: violet },
          ] },
        }),
      ),
      h.label.paint({ x: width / 2, y: 556, fontSize: 130, fill: gradient > 0.6 ? white : "#7C7889", anchor: "middle" }).children("Button"),
    ),
    h.group.blend("screen").opacity(bump(glow)).children(h.ellipse.paint({
      cx: mix(300, 1650, glow), cy: 420, rx: 460, ry: 320,
      fill: { kind: "radial", center: { x: mix(300, 1650, glow), y: 420 }, radius: 460, radiusY: 320, stops: [
        { offset: 0, color: solar, opacity: 0.9 }, { offset: 1, color: solar, opacity: 0 },
      ] },
    })),
    h.rect.paint({
      x: card.x - 24, y: card.y - 24, width: card.width + 48, height: card.height + 48, radius: card.radius + 22,
      fill: tint(white, 0), stroke: { color: lime, width: 6, dash: [26, 18], dashOffset: -at * 3 }, opacity: dash,
    }),
    h.group(
      h.mask(h.rect.paint({ ...card, fill: "#FFFFFF" })),
      h.path.paint({
        d: `M ${mix(260, 1700, shine)} 260 L ${mix(260, 1700, shine) + 120} 260 L ${mix(260, 1700, shine) - 60} 760 L ${mix(260, 1700, shine) - 180} 760 Z`,
        fill: white, opacity: 0.55 * bump(shine),
      }),
    ),
    h.label.paint({ x: card.x, y: card.y - 46, fontSize: 30, fill: after ? lime : muted, family: mono, letterSpacing: 6 })
      .children(after ? "AFTER" : "BEFORE"),
    ...(after ? [sparkle(card.x - 30, card.y + 40, 46, 104), sparkle(card.x + card.width + 20, card.y + 60, 36, 107),
      sparkle(card.x + card.width - 60, card.y + card.height + 30, 52, 110), sparkle(card.x + 80, card.y + card.height + 10, 30, 113)] : []),
    chips(h, 846, [
      ["gradients", orange, (at - 12) / 6], [".shadow()", white, (at - 28) / 6], [".blur()", lilac, (at - 44) / 6],
      [".blend(\"screen\")", solar, (at - 58) / 6], ["dash", lime, (at - 70) / 6], ["h.mask", pink, (at - 86) / 6],
    ]),
  )
}

// 4. Animation: three racers, three curves, and a spring that can't stop at the line.
const motion = (h: Video.H, at: number): Video.Content => {
  const start = 270
  const finish = 1480
  const go = 34
  const lanes = [
    { name: "linear", color: white, progress: clamp((at - go) / 46) },
    { name: "easeInOut", color: lilac, progress: easeInOut((at - go) / 46) },
    { name: "spring", color: orange, progress: spring(at, go, 4) },
  ]
  const countdown = at < 10 ? "" : at < 18 ? "3" : at < 26 ? "2" : at < go ? "1" : at < go + 14 ? "GO!" : ""
  const typed = "AND THE SPRING OVERSHOOTS!".slice(0, Math.max(0, Math.floor((at - 98) * 1.1)))
  const flag = Animation.interpolate(at % 24, [[0, -14], [12, 14], [24, -14]], "easeInOut")
  return h.group(
    solid(h, lime),
    ...[0, 1, 2].flatMap((row) => Array.from({ length: 36 }, (_, column) => {
      const wave = bump((at - 60 - column * 0.9) / 10)
      return h.ellipse.paint({
        cx: 140 + column * 47 + (row % 2) * 23, cy: 118 + row * 40 - 36 * wave, rx: 16, ry: 16,
        fill: [ink, violet, orange, pink, blue][(column + row * 2) % 5] ?? ink,
      })
    })),
    h.rect.paint({ x: 0, y: 380, width, height: 440, fill: "#2B2740" }),
    ...[0, 1].map((index) => h.rect.paint({ x: 0, y: 526 + index * 140, width, height: 4, fill: white, opacity: 0.3 })),
    h.rect.paint({ x: start - 3, y: 380, width: 6, height: 440, fill: white }),
    ...Array.from({ length: 22 }, (_, index) => h.rect.paint({
      x: finish + (index % 2) * 20, y: 380 + index * 20, width: 20, height: 20, fill: "#FFFFFF",
    })),
    h.rect.paint({ x: finish + 18, y: 250, width: 6, height: 130, fill: ink }),
    h.group.transform({ rotation: flag, origin: { x: finish + 24, y: 256 } }).children(
      h.path.paint({ d: `M ${finish + 24} 252 L ${finish + 130} 274 L ${finish + 24} 300 Z`, fill: red }),
    ),
    ...lanes.flatMap((lane, index) => {
      const y = 456 + index * 140
      const x = mix(start + 60, finish - 10, lane.progress)
      const over = Math.max(0, x - finish + 10)
      return [
        h.label.paint({ x: 40, y: y + 12, fontSize: 28, fill: white, family: mono, opacity: 0.85 }).children(lane.name),
        h.group.transform({ rotation: over / 6, origin: { x, y } }).children(
          h.rect.paint({ x: x - 50, y: y - 50, width: 100, height: 100, radius: 22, fill: lane.color, stroke: { color: ink, width: 4 } }),
          ...eyes(h, x + 4, y - 10, 13, { x: over > 4 ? -1 : 1, y: 0 }),
        ),
      ]
    }),
    ...(countdown === "" ? [] : [h.label.paint({
      x: width / 2, y: 345, fontSize: 110, fill: ink, anchor: "middle", opacity: 1 - clamp(((at - 10) % 8 - 5) / 3),
    }).children(countdown)]),
    ...(typed === "" ? [] : [h.label.paint({
      x: 120, y: 900, fontSize: 40, fill: white, family: mono,
      box: { fill: ink, padding: { x: 22, y: 14 }, radius: 12 },
    }).children(h.span.paint({ fill: red }).children("● LIVE  "), typed)]),
  )
}

// 5. Images and video: a television playing our last trailer, which has a television in it.
const television = (h: Video.H, depth: number, at: number): Video.Content => h.group(
  h.rect.paint({ x: 90, y: 560, width: 40, height: 70, fill: ink }),
  h.rect.paint({ x: 630, y: 560, width: 40, height: 70, fill: ink }),
  h.rect.paint({ x: 0, y: 0, width: 760, height: 580, radius: 50, fill: solar, stroke: { color: ink, width: 8 } }),
  h.group.clip({ x: 44, y: 44, width: 540, height: 410, radius: 34 }).children(
    h.rect.paint({ x: 44, y: 44, width: 540, height: 410, fill: night }),
    h.video.paint({ asset: asset.dailies, x: 44, y: 44, width: 540, height: 410, time: ((at + depth * 37) / fps) % 5, fit: "cover" }),
    ...(depth > 0 ? [h.group.translateBy({ x: 44 + 540 - 760 * 0.36 - 22, y: 44 + 410 - 580 * 0.36 - 22 })
      .transform({ scale: 0.36, origin: { x: 0, y: 0 } }).children(television(h, depth - 1, at))] : []),
  ),
  h.rect.paint({ x: 44, y: 44, width: 540, height: 410, radius: 34, fill: tint(white, 0), stroke: { color: ink, width: 6 } }),
  h.ellipse.paint({ cx: 672, cy: 150, rx: 40, ry: 40, fill: ink }),
  h.ellipse.paint({ cx: 672, cy: 270, rx: 40, ry: 40, fill: ink }),
  ...Array.from({ length: 5 }, (_, index) => h.rect.paint({ x: 622, y: 350 + index * 24, width: 100, height: 8, radius: 4, fill: ink })),
)

const polaroids = [
  { image: asset.orbita, name: "orbita.png", x: 110, y: 150, rotation: -8 },
  { image: asset.terminal, name: "terminal.png", x: 140, y: 560, rotation: 7 },
  { image: asset.rupture, name: "rupture.png", x: 1470, y: 130, rotation: 6 },
  { image: asset.piloto, name: "piloto.png", x: 1500, y: 540, rotation: -6 },
] as const

const media = (h: Video.H, at: number): Video.Content => h.group(
  h.rect.paint({
    x: 0, y: 0, width, height,
    fill: { kind: "radial", center: { x: 960, y: 500 }, radius: 1200, radiusY: 800, stops: [{ offset: 0, color: "#2E2163" }, { offset: 1, color: night }] },
  }),
  h.group.translateBy({ x: 580, y: 190 }).shadow({ x: 0, y: 30, blur: 40, color: "#000000", opacity: 0.6 }).children(television(h, 3, at)),
  ...polaroids.map((polaroid, index) => {
    const dealt = spring(at, 8 + index * 10, 15)
    return h.group.translateBy({ x: mix(810, polaroid.x, dealt), y: mix(1300, polaroid.y, dealt) })
      .transform({ rotation: mix(40, polaroid.rotation, dealt), origin: { x: 150, y: 175 } })
      .shadow({ x: 0, y: 16, blur: 18, color: "#000000", opacity: 0.55 })
      .children(
        h.rect.paint({ x: 0, y: 0, width: 300, height: 350, radius: 6, fill: "#FFFFFF" }),
        h.image.paint({ asset: polaroid.image, x: 15, y: 15, width: 270, height: 270, fit: "cover" }),
        h.label.paint({ x: 150, y: 330, fontSize: 22, fill: ink, family: mono, anchor: "middle" }).children(polaroid.name),
      )
  }),
  chips(h, 904, [
    ["h.image", lime, (at - 50) / 6], ["h.video", solar, (at - 56) / 6], ["PNG · JPEG · WebP · GIF", lilac, (at - 62) / 6], ["FFmpeg", white, (at - 68) / 6],
  ]),
)

// 6. Sound: when anyone talks, the music ducks. Literally.
const sound = (h: Video.H, at: number): Video.Content => {
  const talking = Math.max(during(at, 6, 65), during(at, 92, 122))
  const level = mix(1, 0.28, talking)
  const pulse = Math.exp(-((at % 15) / 4))
  const bars = Array.from({ length: 22 }, (_, index) =>
    (80 + 300 * Math.abs(Math.sin(at * 0.19 + index * 0.83) * Math.cos(at * 0.07 + index * 0.41)) + 70 * pulse) * level)
  const under = ((bars[10] ?? 0) + (bars[11] ?? 0)) / 2
  const quack = bump((at - 92) / 12)
  const duckSize = 340 * (1 + 0.1 * quack)
  const duckTop = 780 - under - duckSize * 0.92
  return h.group(
    h.rect.paint({
      x: 0, y: 0, width, height,
      fill: { kind: "linear", from: { x: 0, y: 0 }, to: { x: 0, y: 1080 }, stops: [{ offset: 0, color: sky }, { offset: 1, color: "#5BB8F0" }] },
    }),
    h.rect.paint({ x: 0, y: 780, width, height: 300, fill: blue }),
    ...Array.from({ length: 6 }, (_, index) => h.path.paint({
      d: `M ${(index * 340 + at * 3) % 2200 - 200} ${830 + (index % 3) * 60} q 40 -16 80 0 q 40 16 80 0`,
      stroke: { color: "#FFFFFF", width: 4, cap: "round" }, opacity: 0.5,
    })),
    ...bars.map((bar, index) => h.rect.paint({ x: 300 + index * 60, y: 780 - bar, width: 40, height: bar + 12, radius: 12, fill: ink })),
    h.image.paint({ asset: asset.duck, x: 960 - duckSize / 2, y: duckTop, width: duckSize, height: duckSize }),
    ...(quack > 0 ? [h.group.transform({ scale: back((at - 92) / 6), origin: { x: 1240, y: duckTop + 90 } }).children(
      h.label.paint({ x: 1240, y: duckTop + 110, fontSize: 64, fill: ink, box: { fill: "#FFFFFF", stroke: { color: ink, width: 5 }, padding: { x: 26, y: 14 }, radius: 28 } })
        .children("QUACK!"),
    )] : []),
    h.label.paint({ x: 1560, y: 170, fontSize: 30, fill: white, family: mono, anchor: "middle", box: { fill: ink, padding: { x: 18, y: 10 }, radius: 12 } })
      .children("music ", h.span.paint({ fill: talking > 0.5 ? orange : lime }).children(talking > 0.5 ? "−12 dB" : "0 dB")),
    h.label.paint({ x: 360, y: 170, fontSize: 30, fill: ink, family: mono, anchor: "middle", box: { fill: white, padding: { x: 18, y: 10 }, radius: 12 } })
      .children("audio: { duckMusic: ", h.span.paint({ fill: violet }).children("true"), " }"),
  )
}

// 7. Voices: a casting call for the three models that speak on your machine.
const contestants = [
  { name: "kitten-nano", specs: ["15M params · 28 MB", "English · 8 voices"], from: 74, to: 138, call: "\"kitten-nano\", voice: \"Bella\"" },
  { name: "kokoro", specs: ["82M params", "English · 28 voices"], from: 140, to: 201, call: "\"kokoro\", voice: \"af_bella\"" },
  { name: "supertonic-3", specs: ["31 languages", "español incluido"], from: 203, to: 252, call: "\"supertonic-3\", language: \"es\"" },
] as const

const voices = (h: Video.H, at: number): Video.Content => {
  const speaking = contestants.find((contestant) => at >= contestant.from && at < contestant.to + 4)
  return h.group(
    h.rect.paint({
      x: 0, y: 0, width, height,
      fill: { kind: "linear", from: { x: 0, y: 0 }, to: { x: 0, y: 1080 }, stops: [{ offset: 0, color: night }, { offset: 1, color: "#251C4A" }] },
    }),
    h.rect.paint({ x: 0, y: 860, width, height: 220, fill: "#1A1530" }),
    h.label.paint({ x: width / 2, y: 170, fontSize: 92, fill: white, anchor: "middle", letterSpacing: 6, opacity: ease((at - 4) / 10) })
      .children("CASTING CALL"),
    h.label.paint({
      x: width / 2, y: 262, fontSize: 28, fill: white, family: mono, anchor: "middle", opacity: ease((at - 30) / 10),
      box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 18, y: 10 }, radius: 12 },
    }).children(
      "Speech.say(text, { model: ",
      h.span.paint({ fill: lime }).children(speaking?.call ?? "\"…\""),
      " })",
    ),
    ...contestants.flatMap((contestant, index) => {
      const x = 440 + index * 520
      const rise = spring(at, 10 + index * 6, 14)
      const live = speaking === contestant
      const lit = live ? 1 : 0.25
      const meter = live ? Array.from({ length: 7 }, (_, bar) =>
        h.rect.paint({ x: x - 70 + bar * 20, y: 330 - 50 * Math.abs(Math.sin(at * 0.7 + bar * 1.3)), width: 12, height: 8 + 50 * Math.abs(Math.sin(at * 0.7 + bar * 1.3)), radius: 4, fill: lime })) : []
      return [
        h.group.blend("screen").opacity(live ? 0.55 : 0.08).children(h.path.paint({
          d: `M ${x - 50} 0 L ${x + 50} 0 L ${x + 250} 880 L ${x - 250} 880 Z`,
          fill: { kind: "linear", from: { x, y: 0 }, to: { x, y: 880 }, stops: [{ offset: 0, color: "#FFFFFF", opacity: 0.9 }, { offset: 1, color: "#FFFFFF", opacity: 0 }] },
        })),
        h.group.translateBy({ x: 0, y: 500 * (1 - rise) }).children(
          h.rect.paint({ x: x - 4, y: 430, width: 8, height: 160, fill: muted }),
          h.ellipse.paint({ cx: x, cy: 410, rx: 40, ry: 56, fill: "#2A2640", stroke: { color: live ? lime : muted, width: 5 } }),
          ...meter,
          h.rect.paint({
            x: x - 200, y: 590, width: 400, height: 250, radius: 24, fill: "#1E1A33",
            stroke: { color: live ? lime : rule, width: live ? 5 : 3 },
          }),
          h.label.paint({ x, y: 670, fontSize: 52, fill: white, anchor: "middle", opacity: 0.4 + 0.6 * lit }).children(contestant.name),
          ...contestant.specs.map((line, row) =>
            h.label.paint({ x, y: 730 + row * 40, fontSize: 26, fill: live ? lime : muted, family: mono, anchor: "middle" }).children(line)),
        ),
      ]
    }),
  )
}

// 8. Native rendering: a browser tries to get on stage, and gets the hook.
const render = (h: Video.H, at: number): Video.Content => {
  // Everything hangs on the director's "No.": the hook, then the frames, the file and the formats.
  const no = 98
  const walk = ease((at - 10) / 30)
  const yank = easeIn((at - no - 8) / 18)
  const browserX = mix(2200, 1240, walk) - 2600 * yank
  const bob = at < 40 ? Math.abs(Math.sin(at * 0.6)) * -14 : 0
  const hookTip = at < no ? -600 : mix(-600, browserX - 250, ease((at - no) / 8)) - (at >= no + 8 ? 2600 * yank : 0)
  const stream = Array.from({ length: 24 }, (_, index) => {
    const flight = ease((at - no - 18 - index * 2) / 14)
    return { index, flight }
  })
  const typed = "$ corte render EveryCut.ts -o every-cut.mp4".slice(0, Math.max(0, Math.floor((at - no - 18) * 1.8)))
  const fileIn = back((at - no - 14) / 10)
  const fan = back((at - no - 52) / 12)
  // A hand of cards, pivoting on a point under the MP4.
  const file = (label: string, x: number, y: number, rotation: number, fill: string) =>
    h.group.transform({ rotation, origin: { x: 1300, y: 900 } }).shadow({ x: 0, y: 12, blur: 16, color: "#000000", opacity: 0.35 }).children(
      h.path.paint({ d: `M ${x} ${y} L ${x + 160} ${y} L ${x + 220} ${y + 60} L ${x + 220} ${y + 280} L ${x} ${y + 280} Z`, fill, stroke: { color: ink, width: 6 } }),
      h.path.paint({ d: `M ${x + 160} ${y} L ${x + 160} ${y + 60} L ${x + 220} ${y + 60}`, stroke: { color: ink, width: 6 } }),
      h.label.paint({ x: x + 110, y: y + 190, fontSize: 56, fill: ink, anchor: "middle" }).children(label),
    )
  return h.group(
    solid(h, paper),
    h.rect.paint({ x: 0, y: 820, width, height: 260, fill: "#B97A4B" }),
    ...Array.from({ length: 8 }, (_, index) => h.rect.paint({ x: 0, y: 840 + index * 30, width, height: 3, fill: "#8E5A35", opacity: 0.5 })),
    ...[0, 1].map((side) => h.rect.paint({
      x: side === 0 ? 0 : width - 170, y: 0, width: 170, height: 860,
      fill: { kind: "linear", from: { x: 0, y: 0 }, to: { x: 40, y: 0 }, stops: [{ offset: 0, color: "#B0182B" }, { offset: 1, color: red }] },
    })),
    h.rect.paint({ x: 770, y: 0, width: 4, height: 110, fill: ink }),
    h.rect.paint({ x: 1146, y: 0, width: 4, height: 110, fill: ink }),
    h.group.transform({ rotation: 3 * Math.sin(at / 9), origin: { x: 960, y: 0 } }).children(
      h.label.paint({
        x: 960, y: 172, fontSize: 52, fill: ink, anchor: "middle",
        box: { fill: "#FFFFFF", stroke: { color: red, width: 8 }, padding: { x: 30, y: 16 }, radius: 14 },
      }).children("NO BROWSERS ALLOWED"),
    ),
    h.group.translateBy({ x: browserX, y: 470 + bob }).transform({ rotation: -18 * yank, origin: { x: 0, y: 160 } }).children(
      h.rect.paint({ x: -40, y: 160, width: 8, height: 200, fill: ink }),
      h.rect.paint({ x: 32, y: 160, width: 8, height: 200, fill: ink }),
      h.rect.paint({ x: -220, y: -160, width: 440, height: 320, radius: 22, fill: "#FFFFFF", stroke: { color: ink, width: 6 } }),
      h.rect.paint({ x: -220, y: -160, width: 440, height: 56, radius: 22, fill: "#D9D4C7" }),
      ...[red, solar, "#3FCB6B"].map((fill, index) => h.ellipse.paint({ cx: -188 + index * 30, cy: -132, rx: 10, ry: 10, fill })),
      h.label.paint({ x: -90, y: -122, fontSize: 22, fill: ink, family: mono, box: { fill: "#FFFFFF", padding: { x: 12, y: 4 }, radius: 999 } })
        .children("localhost:3000"),
      ...eyes(h, 0, 0, 26, { x: at < no ? -0.8 : -1, y: at >= no ? 0.6 : 0 }),
      h.path.paint({ d: at < no ? "M -40 70 Q 0 96 40 70" : "M -40 90 Q 0 64 40 90", stroke: { color: ink, width: 6, cap: "round" } }),
    ),
    ...(at >= no ? [h.path.paint({
      d: `M ${hookTip - 2400} 530 L ${hookTip} 530 Q ${hookTip + 90} 530 ${hookTip + 90} 610 Q ${hookTip + 90} 690 ${hookTip + 10} 690`,
      stroke: { color: "#6B3B1F", width: 26, cap: "round" },
    })] : []),
    ...(at >= no + 52 ? [file("GIF", 1190, 330, 33 * fan, lilac), file("WebM", 1190, 330, 22 * fan, solar), file("MOV", 1190, 330, 11 * fan, lime)] : []),
    ...(at >= no + 14 ? [h.group.transform({ scale: fileIn, origin: { x: 1300, y: 470 } }).children(file("MP4", 1190, 330, 0, "#FFFFFF"))] : []),
    ...stream.filter(({ flight }) => flight > 0 && flight < 1).map(({ index, flight }) => {
      const x = mix(-160, 1300, flight)
      const y = mix(300 + (index % 5) * 90, 470, flight) - 180 * bump(flight)
      const size = mix(1, 0.4, flight)
      return h.rect.paint({
        x: x - 70 * size, y: y - 40 * size, width: 140 * size, height: 80 * size, radius: 10 * size,
        fill: [lime, solar, orange, lilac, pink, sky, white, blue][index % 8] ?? lime, stroke: { color: ink, width: 4 },
      })
    }),
    ...(typed === "" ? [] : [h.label.paint({
      x: 220, y: 700, fontSize: 32, fill: white, family: mono, lineHeight: 1.6,
      box: { fill: ink, padding: { x: 26, y: 18 }, radius: 14 },
    }).children(typed, ...(at >= no + 52 ? ["\n", h.span.paint({ fill: lime }).children(`✓ ${video.durationInFrames.toLocaleString("en")} frames · Skia · no browser`)] : []))]),
  )
}

const bits: Record<Feature, (h: Video.H, at: number) => Video.Content> = { frames, text, effects, motion, media, sound, voices, render }
const light: Record<Feature, boolean> = {
  frames: false, text: true, effects: false, motion: true, media: false, sound: true, voices: false, render: true,
}

// The director's place in every cut, once he gets there: the right of the frame, in the light.
const home = { x: 1110, y: 220, size: 780 }

/** The capybara, in the pose of one cut. */
const capybara = (h: Video.H, cut: Cut, x: number, y: number, size = home.size, opacity = 1): Video.Content =>
  h.group.opacity(opacity).children(h.image.paint({ asset: pose(cut), x, y, width: size, height: size }))

/** What "corte" means this time: the definition and its number, in the dark where the director shines. */
const card = (h: Video.H, index: number, age: number, neon = false): Video.Content => {
  // In a power cut, the words flicker on like a neon tube.
  const flicker = neon ? ([0, 1, 0, 1, 1, 0, 1][Math.floor(age / 2)] ?? 1) : 1
  return h.group(
    h.rect.paint({
      x: 0, y: 0, width, height,
      fill: { kind: "radial", center: { x: 1500, y: 600 }, radius: 1300, radiusY: 900, stops: [
        { offset: 0, color: neon ? "#17121F" : "#2C1B45" }, { offset: 1, color: neon ? "#000000" : night },
      ] },
    }),
    h.group.transform({ scale: mix(1.06, 1, ease(age / 8)), origin: { x: 600, y: 540 } }).opacity(flicker).children(
      h.label.paint({ x: 150, y: 290, fontSize: 36, fill: lime, family: mono, letterSpacing: 4, opacity: 0.9 })
        .children("CORTE  /ˈkor.te/  n."),
      h.label.paint({ x: 150, y: 520, fontSize: 210, fill: red }).children(`${index + 1}.`),
      h.label.paint({ x: 150, y: 660, fontSize: 104, fill: white, maxWidth: 860, lineHeight: 1.05 }).children(segments[index]?.definition ?? ""),
      ...Array.from({ length: 8 }, (_, dot) => {
        const size = dot === index ? 16 * back(age / 6) : 16
        return h.ellipse.paint({
          cx: 166 + dot * 56, cy: 930, rx: size, ry: size,
          fill: dot <= index ? red : tint(white, 0), stroke: { color: dot <= index ? red : muted, width: 4 },
        })
      }),
    ),
  )
}

/** The picture of a feature as it was cut: black and white, a little darker. */
const frozen = (h: Video.H, picture: Video.Content, amount: number): Video.Content =>
  h.group.grayscale(amount).brightness(1 - 0.25 * amount).children(picture)

const flash = (h: Video.H, age: number): ReadonlyArray<Video.Content> =>
  age >= 0 && age < 4 ? [h.rect.paint({ x: 0, y: 0, width, height, fill: "#FFFFFF", opacity: 0.6 * (1 - age / 4) })] : []

/** A comic-book burst: a jagged star with a word in it. */
const burst = (h: Video.H, text: string, x: number, y: number, scale: number, rotation: number): Video.Content => {
  const points = Array.from({ length: 26 }, (_, point) => {
    const angle = (point / 26) * 2 * Math.PI
    const reach = point % 2 === 0 ? 1 : 0.7
    return `${x + Math.cos(angle) * 390 * reach} ${y + Math.sin(angle) * 230 * reach}`
  })
  return h.group.transform({ scale, rotation, origin: { x, y } }).shadow({ x: 0, y: 14, blur: 16, color: "#000000", opacity: 0.5 }).children(
    h.path.paint({ d: `M ${points.join(" L ")} Z`, fill: red, stroke: { color: ink, width: 10 } }),
    h.label.paint({ x, y: y + 64, fontSize: 190, fill: white, anchor: "middle" }).children(text),
  )
}

type CutDrawing = (h: Video.H, age: number, picture: Video.Content, index: number) => Video.Content
const cardAt = (index: number) => segments[index]?.cut.card ?? 0

// 1. The end of a take: the director storms in and yells it through his megaphone.
const take: CutDrawing = (h, age, picture, index) => {
  const arrive = back(age / 7)
  const yell = age < 18 ? Math.sin(age * 3.1) * 8 * (1 - age / 18) : 0
  return h.group(
    age >= cardAt(index) ? card(h, index, age - cardAt(index)) : frozen(h, picture, ease((age - 4) / 4)),
    ...(age >= 4 && age < cardAt(index) + 8 ? [burst(h, "CUT!", 640, 470, back((age - 4) / 6) * (1 - easeIn((age - cardAt(index)) / 8)), -8)] : []),
    capybara(h, "take", home.x + 900 * (1 - arrive) + yell, home.y),
    ...flash(h, age - 4),
  )
}

// 2. A snip: he runs the dotted line with his scissors, and the halves fall away.
const snip: CutDrawing = (h, age, picture, index) => {
  const size = 600
  const tip = mix(-300, 2500, ease((age - 2) / 18))
  const hop = Math.abs(Math.sin(age * 0.9)) * 16
  const fall = easeIn((age - 19) / 10)
  const half = (top: boolean) => h.group
    .translateBy({ x: 0, y: (top ? -700 : 900) * fall })
    .transform({ rotation: (top ? -4 : 7) * fall, origin: { x: top ? 0 : width, y: 540 } })
    .children(h.group.clip({ d: top ? "M -10 -10 L 1930 -10 L 1930 540 L -10 540 Z" : "M -10 540 L 1930 540 L 1930 1090 L -10 1090 Z" }).children(picture))
  return h.group(
    ...(age >= cardAt(index) ? [card(h, index, age - cardAt(index))] : []),
    half(true),
    half(false),
    ...(age < 20 ? [
      h.path.paint({ d: `M ${Math.max(0, tip)} 540 L 1920 540`, stroke: { color: "#FFFFFF", width: 10 } }),
      h.path.paint({ d: `M ${Math.max(0, tip)} 540 L 1920 540`, stroke: { color: ink, width: 5, dash: [28, 18] } }),
      h.rect.paint({ x: 0, y: 537, width: Math.max(0, tip), height: 6, fill: red }),
      // In the picture, the blades' tips are at 96% across and 40% down.
      capybara(h, "snip", tip - 0.96 * size, 540 - 0.4 * size - hop, size),
    ] : []),
    ...(age >= cardAt(index) + 2 ? [capybara(h, "snip", home.x + 900 * (1 - back((age - cardAt(index) - 2) / 8)), home.y)] : []),
  )
}

// 3. ⌘X: he comes up at the keyboard and cuts the lot to the clipboard.
const keycap = (h: Video.H, x: number, label: string, pressed: boolean, shown: number): Video.Content =>
  h.group.opacity(shown).translateBy({ x, y: pressed ? 412 : 400 }).children(
    h.rect.paint({ x: 0, y: pressed ? 4 : 16, width: 200, height: 200, radius: 32, fill: "#BDB6A6" }),
    h.rect.paint({ x: 0, y: 0, width: 200, height: 200, radius: 32, fill: "#FFFFFF", stroke: { color: ink, width: 5 } }),
    h.label.paint({ x: 100, y: 138, fontSize: 110, fill: ink, anchor: "middle" }).children(label),
  )

const clipboard: CutDrawing = (h, age, picture, index) => {
  const selected = ease(age / 7)
  const gone = easeIn((age - 16) / 6)
  const board = back((age - 12) / 8)
  const slam = (age >= 10 && age < 13) || (age >= 14 && age < 17) ? 22 : 0
  return h.group(
    age >= cardAt(index) ? card(h, index, age - cardAt(index)) : solid(h, night),
    ...(gone < 1 ? [h.group.transform({ scale: 1 - gone, origin: { x: 1800, y: 110 } }).opacity(1 - gone * 0.5).children(
      picture,
      h.rect.paint({ x: 0, y: 0, width: width * selected, height: height * Math.min(1, selected * 1.4), fill: tint(blue, 0.38) }),
    )] : []),
    ...(age >= 8 && age < 22 ? [keycap(h, 420, "⌘", age >= 10, ease((age - 8) / 3)), keycap(h, 690, "X", age >= 14, ease((age - 11) / 3))] : []),
    ...(age >= 12 && age < cardAt(index) + 4 ? [h.group.transform({ scale: board + 0.15 * bump((age - 20) / 4), origin: { x: 1800, y: 110 } }).children(
      h.rect.paint({ x: 1740, y: 40, width: 120, height: 150, radius: 14, fill: "#B97A4B", stroke: { color: ink, width: 5 } }),
      h.rect.paint({ x: 1756, y: 70, width: 88, height: 104, radius: 6, fill: "#FFFFFF" }),
      h.rect.paint({ x: 1772, y: 26, width: 56, height: 30, radius: 8, fill: muted, stroke: { color: ink, width: 4 } }),
    )] : []),
    capybara(h, "clipboard", home.x, home.y + 900 * (1 - spring(age, 2, 12)) + slam),
  )
}

// 4. A clean slash: he crosses the frame in four frames, and only then does the picture fall apart.
const slash: CutDrawing = (h, age, picture, index) => {
  const from = { x: -100, y: 1180 }
  const to = { x: 2020, y: -100 }
  const drawn = ease(age / 3)
  const dash = Animation.Easing.easeOut(clamp(age / 4))
  const slip = ease((age - 8) / 6)
  const part = easeIn((age - 12) / 12)
  const along = { x: -0.856, y: 0.517 }
  const across = { x: -0.517, y: -0.856 }
  const x = mix(-900, home.x, dash)
  return h.group(
    ...(age >= cardAt(index) ? [card(h, index, age - cardAt(index))] : []),
    h.group.translateBy({ x: -across.x * 1500 * part, y: -across.y * 1500 * part }).children(
      h.group.clip({ d: `M ${from.x} ${from.y} L ${to.x} ${to.y} L 2020 1180 Z` }).children(picture),
    ),
    h.group.translateBy({ x: along.x * 90 * slip + across.x * 1500 * part, y: along.y * 90 * slip + across.y * 1500 * part })
      .transform({ rotation: -5 * part, origin: { x: 0, y: 0 } }).children(
        h.group.clip({ d: `M ${from.x} ${from.y} L ${to.x} ${to.y} L -100 -100 Z` }).children(picture),
      ),
    ...(age < 9 ? [h.group.blend("screen").opacity(1 - clamp((age - 4) / 5)).shadow({ x: 0, y: 0, blur: 18, color: "#FFFFFF", opacity: 0.9 }).children(
      h.path.paint({
        d: `M ${from.x} ${from.y} L ${mix(from.x, to.x, drawn)} ${mix(from.y, to.y, drawn)}`,
        stroke: { color: "#FFFFFF", width: 14, cap: "round" },
      }),
    )] : []),
    // Too fast to see: two ghosts trail him across.
    ...(age < 4 ? [0.3, 0.15].map((opacity, ghost) => capybara(h, "slash", x - 300 * (ghost + 1), home.y, home.size, opacity)) : []),
    capybara(h, "slash", x, home.y),
  )
}

// 5. A power cut: the lights flicker and go, and he's left holding a candle.
const blackout: CutDrawing = (h, age, picture, index) => {
  if (age >= cardAt(index)) {
    const lit = ease((age - cardAt(index) - 6) / 8)
    return h.group(card(h, index, age - cardAt(index), true), capybara(h, "blackout", home.x, home.y, home.size, lit))
  }
  const darkness = [0, 0.92, 0, 0, 0.75, 0, 0.96, 0.4, 0, 0.97, 0.2, 0.95, 0.98, 1][age] ?? 1
  return h.group(frozen(h, picture, age / 12), h.rect.paint({ x: 0, y: 0, width, height, fill: "#000000", opacity: darkness }))
}

// 6. A cut of beef: the asador comes in, and every chop of his cleaver marks a third of the cuts.
const regions = [
  { name: "bife de chorizo", d: "M 0 0 L 640 0 L 700 560 L 0 520 Z", at: { x: 300, y: 260 } },
  { name: "lomo", d: "M 640 0 L 1300 0 L 1240 500 L 700 560 Z", at: { x: 960, y: 250 } },
  { name: "matambre", d: "M 1300 0 L 1920 0 L 1920 480 L 1240 500 Z", at: { x: 1330, y: 150 } },
  { name: "vacío", d: "M 0 520 L 700 560 L 760 1080 L 0 1080 Z", at: { x: 340, y: 800 } },
  { name: "entraña", d: "M 700 560 L 1240 500 L 1180 1080 L 760 1080 Z", at: { x: 970, y: 790 } },
  { name: "asado de tira", d: "M 1240 500 L 1920 480 L 1920 1080 L 1180 1080 Z", at: { x: 1330, y: 620 } },
] as const
const chops = [6, 11, 16]

const butcher: CutDrawing = (h, age, picture, index) => {
  const swung = chops.filter((at) => age >= at).length
  const chopping = chops.some((at) => age >= at && age < at + 3)
  return h.group(
    ...(age >= cardAt(index) ? [card(h, index, age - cardAt(index))] : []),
    ...regions.map((region, piece) => {
      const apart = ease((age - 17) / 5)
      const drop = easeIn((age - 19 - piece) / 12)
      const dx = (region.at.x - 960) / 960
      const dy = (region.at.y - 540) / 540
      return h.group.translateBy({ x: dx * 50 * apart, y: dy * 40 * apart + 1300 * drop })
        .transform({ rotation: (piece % 2 === 0 ? -1 : 1) * 14 * drop, origin: region.at })
        .children(h.group.clip({ d: region.d }).children(picture))
    }),
    // Each chop marks two of the six cuts.
    ...(age < 18 ? regions.slice(0, swung * 2).flatMap((region, piece) => [
      h.path.paint({ d: region.d, stroke: { color: "#FFFFFF", width: 6, dash: [22, 14] } }),
      h.group.transform({ scale: back((age - (chops[Math.floor(piece / 2)] ?? 0)) / 5), origin: region.at }).children(
        h.label.paint({
          x: region.at.x, y: region.at.y, fontSize: 30, fill: white, family: mono, anchor: "middle",
          box: { fill: ink, padding: { x: 14, y: 8 }, radius: 10 },
        }).children(region.name),
      ),
    ]) : []),
    capybara(h, "butcher", home.x + 800 * (1 - back(age / 6)), home.y + (chopping ? 28 : 0)),
  )
}

// 7. A price cut: he tags the price with his labeler, and it was free all along.
const price: CutDrawing = (h, age, picture, index) => {
  const swing = age < 14 ? 30 * Math.cos(age * 0.55) * Math.exp(-age * 0.13) * (1 - ease(age / 30)) : 2 * Math.sin(age / 3)
  const drop = ease(age / 6)
  const struck = ease((age - 12) / 3)
  const tagged = back((age - 15) / 6)
  const recoil = (age >= 12 && age < 14) || (age >= 15 && age < 17) ? 18 : 0
  return h.group(
    age >= cardAt(index) ? card(h, index, age - cardAt(index)) : frozen(h, picture, 0.6),
    ...(age < cardAt(index) ? [h.group.translateBy({ x: -300, y: mix(-700, 0, drop) }).transform({ rotation: swing, origin: { x: 960, y: -40 } }).children(
      h.rect.paint({ x: 957, y: -40, width: 6, height: 380, fill: ink }),
      h.group.shadow({ x: 0, y: 16, blur: 18, color: "#000000", opacity: 0.4 }).children(
        h.path.paint({ d: "M 700 400 L 1220 400 L 1300 540 L 1220 680 L 700 680 Z", fill: "#FFFFFF", stroke: { color: ink, width: 8 } }),
      ),
      h.ellipse.paint({ cx: 1210, cy: 540, rx: 18, ry: 18, fill: tint(white, 0), stroke: { color: ink, width: 6 } }),
      h.label.paint({ x: 940, y: 590, fontSize: 140, fill: ink, anchor: "middle" }).children("$99.99"),
      ...(struck > 0 ? [h.path.paint({ d: `M 700 600 L ${mix(700, 1190, struck)} ${mix(600, 470, struck)}`, stroke: { color: red, width: 20, cap: "round" } })] : []),
      ...(tagged > 0 ? [h.group.transform({ scale: tagged, rotation: -10, origin: { x: 1000, y: 700 } }).children(
        h.label.paint({ x: 1000, y: 760, fontSize: 96, fill: ink, anchor: "middle", box: { fill: lime, stroke: { color: ink, width: 6 }, padding: { x: 26, y: 4 }, radius: 16 } })
          .children("$0 · MIT"),
      )] : []),
    )] : []),
    capybara(h, "price", home.x + recoil, home.y + 900 * (1 - spring(age, 0, 12))),
  )
}

/** A rubber stamp slammed onto the frame. */
const stamp = (h: Video.H, text: string, x: number, age: number): Video.Content => {
  const slam = 1 + 1.6 * (1 - easeIn(age / 6))
  return h.group.translateBy({ x, y: 500 }).transform({ rotation: -8, scale: slam })
    .shadow({ x: 0, y: 10, blur: 12, color: "#000000", opacity: 0.5 }).opacity(clamp(age / 2)).children(
      h.label.paint({
        x: 0, y: 60, fontSize: 150, fill: red, anchor: "middle", letterSpacing: 4,
        box: { fill: tint(red, 0.16), stroke: { color: red, width: 12 }, padding: { x: 40, y: 14 }, radius: 22 },
      }).children(text),
    )
}

// 8. ¡Corten!: what the director yells, in his own language at last.
const corten: CutDrawing = (h, age, picture) => h.group(
  frozen(h, picture, 1),
  capybara(h, "corten", 1000, 160 + 900 * (1 - back(age / 8)), 880),
  ...(age >= 2 ? [stamp(h, "¡CORTEN!", 620, age - 2)] : []),
)

const cuts: Record<Cut, CutDrawing> = { take, snip, clipboard, slash, blackout, butcher, price, corten }

/** A feature at a frame of its segment: playing, or being cut. */
export const segmentPicture = (h: Video.H, frame: number, index: number): Video.Content => {
  const segment = segments[index]
  if (segment === undefined) return h.group()
  const draw = bits[segment.feature]
  if (frame < segment.bit) return h.group(draw(h, frame), hud(h, index, light[segment.feature], frame))
  return cuts[segment.cut.kind](h, frame - segment.bit, draw(h, segment.bit), index)
}

// The storm: the director sets `cuts` to Infinity, and the film obeys.

/** A number in [0, 1) from whole numbers, the same on every render: the storm's dice. */
const dice = (...values: ReadonlyArray<number>) => {
  let state = 2166136261
  for (const value of values) state = Math.imul(state ^ (value | 0), 16777619)
  state = Math.imul(state ^ (state >>> 13), 0x5bd1e995)
  return ((state ^ (state >>> 15)) >>> 0) / 4294967296
}

const stormColors = [lime, solar, orange, lilac, pink, sky, red, violet]

/** The count on the storm's counter: eight, doubling faster and faster, then infinity. */
const counted = (progress: number) => progress >= 0.9 ? "∞" : Math.round(8 * 2 ** (progress * progress * 40)).toLocaleString("en")

const typing = (h: Video.H, at: number): Video.Content => {
  const hot = at >= storm.typed
  const value = hot ? "Infinity".slice(0, Math.max(1, Math.ceil((at - storm.typed + 1) / 3))) : "8"
  const keystroke = hot && at < storm.typed + 24 && (at - storm.typed) % 3 === 0
  return h.group(
    h.rect.paint({
      x: 0, y: 0, width, height,
      fill: { kind: "radial", center: { x: 1500, y: 600 }, radius: 1300, radiusY: 900, stops: [{ offset: 0, color: "#2C1B45" }, { offset: 1, color: night }] },
    }),
    h.label.paint({ x: 150, y: 330, fontSize: 40, fill: muted, family: mono }).children("// every-cut.ts"),
    h.label.paint({ x: 150, y: 500, fontSize: 150, fill: white, family: mono }).children(
      h.span.paint({ fill: lilac }).children("cuts"), ": ",
      h.span.paint({ fill: hot ? orange : solar }).children(value),
      ...(Math.floor(at / 6) % 2 === 0 ? [h.span.paint({ fill: lime }).children("▌")] : []),
    ),
    capybara(h, "clipboard", home.x, home.y + (keystroke ? 22 : 0)),
  )
}

/** One shot of the storm at full size: a feature at some moment, or the director slamming in. */
const stormShot = (h: Video.H, cut: number): Video.Content => {
  if (cut % 2 === 0) {
    const index = Math.floor(dice(cut, 1) * segments.length)
    return segmentPicture(h, 24 + Math.floor(dice(cut, 2) * ((segments[index]?.bit ?? 48) - 30)), index)
  }
  const cutKind = poses[Math.floor(dice(cut, 3) * poses.length)] ?? "take"
  return h.group(
    solid(h, stormColors[Math.floor(dice(cut, 4) * stormColors.length)] ?? red),
    h.group.transform({ rotation: (dice(cut, 5) - 0.5) * 30, origin: { x: 960, y: 540 } }).children(capybara(h, cutKind, 510, 90, 900)),
  )
}

/** The frame split in `grid` by `grid` pieces, a capybara on a color in every one. */
const stormTiles = (h: Video.H, grid: number, cut: number): Video.Content => {
  const [tileWidth, tileHeight] = [width / grid, height / grid]
  return h.group(...Array.from({ length: grid * grid }, (_, tile) => {
    const [column, row] = [tile % grid, Math.floor(tile / grid)]
    const [x, y] = [column * tileWidth, row * tileHeight]
    const size = tileHeight * 1.1
    return h.group.clip({ x, y, width: tileWidth, height: tileHeight }).children(
      h.rect.paint({ x, y, width: tileWidth, height: tileHeight, fill: stormColors[Math.floor(dice(cut, tile, 6) * stormColors.length)] ?? red }),
      h.group.transform({ rotation: (dice(cut, tile, 7) - 0.5) * 40, origin: { x: x + tileWidth / 2, y: y + tileHeight / 2 } }).children(
        capybara(h, poses[Math.floor(dice(cut, tile, 8) * poses.length)] ?? "take", x + tileWidth / 2 - size / 2, y - size * 0.02, size),
      ),
    )
  }), ...Array.from({ length: grid - 1 }, (_, line) => h.group(
    h.rect.paint({ x: (line + 1) * tileWidth - 2, y: 0, width: 4, height, fill: "#FFFFFF" }),
    h.rect.paint({ x: 0, y: (line + 1) * tileHeight - 2, width, height: 4, fill: "#FFFFFF" }),
  )))
}

/** The storm up to its last cut: cuts ever closer, the frame split ever finer, and the counter. */
const cutStorm = (h: Video.H, at: number): Video.Content => {
  const progress = clamp((at - storm.infinity) / (storm.burst - storm.infinity))
  const cut = stormCuts.filter((frame) => frame <= at).length - 1
  const age = at - (stormCuts[cut] ?? at)
  const grid = [1, 1, 1, 1, 2, 2, 3, 4, 6, 8, 12, 12][Math.floor(progress * 11.99)] ?? 12
  const flicker = age < 3 ? 1 - age / 3 : 0
  // Every cut lands with a mark of one of the eight kinds: a slash, a flash, a selection, a dotted line.
  const mark = Math.floor(dice(cut, 9) * 4)
  const shake = 12 * progress
  return h.group(
    h.group.translateBy({ x: Math.sin(at * 2.9) * shake, y: Math.cos(at * 3.7) * shake }).children(
      grid === 1 ? stormShot(h, cut) : stormTiles(h, grid, cut),
    ),
    ...(flicker > 0 ? [
      mark === 0 ? h.group.blend("screen").opacity(flicker).children(h.path.paint({
        d: `M ${-100} ${1180 - dice(cut, 10) * 400} L 2020 ${dice(cut, 11) * 400 - 100}`, stroke: { color: "#FFFFFF", width: 16, cap: "round" },
      }))
      : mark === 1 ? h.rect.paint({ x: 0, y: 0, width, height, fill: tint(red, 0.45 * flicker) })
      : mark === 2 ? h.rect.paint({ x: 0, y: 0, width, height, fill: tint(blue, 0.4 * flicker) })
      : h.path.paint({ d: `M 0 ${200 + dice(cut, 12) * 680} L 1920 ${200 + dice(cut, 12) * 680}`, stroke: { color: "#FFFFFF", width: 6, dash: [28, 18] }, opacity: flicker }),
    ] : []),
    h.group.translateBy({ x: Math.sin(at * 5.1) * 4 * progress, y: 0 }).children(
      h.label.paint({ x: 70, y: 150, fontSize: 104, fill: white, box: { fill: tint(night, 0.85), padding: { x: 26, y: 12 }, radius: 18 } }).children(
        h.span.paint({ fontSize: 34, fill: lime, family: mono }).children("CUTS  "),
        counted(progress),
      ),
    ),
  )
}

/** The storm: `cuts: Infinity` typed in, the film obeying, one cut that outgrows the frame, then nothing. */
export const stormPicture = (h: Video.H, at: number): Video.Content => {
  if (at >= storm.black) {
    return h.group(solid(h, "#000000"), ...(at >= storm.black + 12 ? [h.label.paint({
      x: width / 2, y: 570, fontSize: 90, fill: red, anchor: "middle", opacity: ease((at - storm.black - 12) / 6),
    }).children("∞")] : []))
  }
  if (at < storm.infinity) return typing(h, at)
  const frenzy = cutStorm(h, Math.min(at, storm.burst))
  if (at < storm.burst) return frenzy
  // One cut that won't stop growing, until it is all there is.
  const blow = clamp((at - storm.burst) / (storm.black - storm.burst - 3))
  const shake = 24 * blow
  return h.group(
    h.group.translateBy({ x: Math.sin(at * 2.7) * shake, y: Math.cos(at * 3.3) * shake }).children(frenzy),
    burst(h, "CUT!", 960, 540, 0.8 * 40 ** (blow * blow), -8 + 24 * blow),
    ...(at >= storm.black - 3 ? [solid(h, "#FFFFFF")] : []),
  )
}

/** The cold open: a dictionary entry, and the director calling the first take. */
export const introPicture = (h: Video.H, frame: number): Video.Content => {
    const definition = "1. a cut.".slice(0, Math.max(0, Math.floor((frame - 30) / 2.5)))
    const rise = ease((frame - 96) / 12)
    const arm = frame < intro.clap ? -28 * (1 - easeIn((frame - intro.clap + 4) / 4)) : 0
    const stripes = (y: number) => h.group.clip({ x: 0, y, width: 760, height: 60 }).children(
      h.rect.paint({ x: 0, y, width: 760, height: 60, fill: white }),
      ...Array.from({ length: 11 }, (_, stripe) => h.path.paint({
        d: `M ${stripe * 80 - 60} ${y} L ${stripe * 80 - 20} ${y} L ${stripe * 80 + 20} ${y + 60} L ${stripe * 80 - 20} ${y + 60} Z`, fill: ink,
      })),
    )
    return h.group(
      h.rect.paint({
        x: 0, y: 0, width, height,
        fill: { kind: "radial", center: { x: 1500, y: 600 }, radius: 1300, radiusY: 900, stops: [{ offset: 0, color: "#2C1B45" }, { offset: 1, color: night }] },
      }),
      h.group.transform({ scale: mix(1.15, 1, back((frame - 4) / 10)), origin: { x: 160, y: 470 } }).opacity(ease((frame - 4) / 6)).children(
        h.label.paint({ x: 160, y: 470, fontSize: 280, fill: white }).children("corte", h.span.paint({ fill: red }).children(".")),
      ),
      h.label.paint({ x: 172, y: 572, fontSize: 44, fill: muted, family: mono, opacity: ease((frame - 14) / 8) })
        .children("/ˈkor.te/  ·  noun  ·  Spanish"),
      h.label.paint({ x: 168, y: 730, fontSize: 110, fill: white }).children(definition),
      capybara(h, "take", home.x + 1000 * (1 - back((frame - 66) / 10)), home.y),
      ...(frame >= 96 ? [h.group.translateBy({ x: 200, y: mix(1200, 600, rise) }).shadow({ x: 0, y: 20, blur: 20, color: "#000000", opacity: 0.5 }).children(
        stripes(-62),
        h.group.transform({ rotation: arm, origin: { x: 0, y: -64 } }).children(stripes(-126)),
        h.rect.paint({ x: 0, y: 0, width: 760, height: 360, radius: 10, fill: "#1A1826" }),
        h.label.paint({ x: 30, y: 110, fontSize: 84, fill: white }).children("every cut", h.span.paint({ fill: lime }).children(".")),
        h.label.paint({ x: 30, y: 230, fontSize: 44, fill: muted, family: mono }).children("FEATURE REEL  ·  TAKE 1"),
        h.label.paint({ x: 30, y: 320, fontSize: 30, fill: muted, family: mono }).children("DIRECTOR: CAPYBARA"),
      )] : []),
      ...flash(h, frame - intro.clap),
    )
}

/** The dictionary, complete: every cut in the film, and the last one is this library. */
export const finalePicture = (h: Video.H, frame: number): Video.Content => h.group(
    h.rect.paint({
      x: 0, y: 0, width, height,
      fill: { kind: "radial", center: { x: 1440, y: 560 }, radius: 1300, radiusY: 900, stops: [{ offset: 0, color: "#2C1B45" }, { offset: 1, color: night }] },
    }),
    h.label.paint({ x: 150, y: 220, fontSize: 150, fill: white }).children("corte", h.span.paint({ fill: red }).children(".")),
    h.label.paint({ x: 158, y: 290, fontSize: 34, fill: muted, family: mono }).children("/ˈkor.te/  ·  noun  ·  Spanish"),
    ...segments.map((segment, index) => {
      const shown = ease((frame - 8 - index * 5) / 8)
      const last = index === segments.length - 1
      return h.group.opacity(shown).children(h.label.paint({
        x: 150 + 40 * (1 - shown), y: 360 + index * 58, fontSize: 40, fill: last ? ink : white,
        ...(last ? { box: { fill: lime, padding: { x: 14, y: 6 }, radius: 10 } } : {}),
      }).children(h.span.paint({ fill: red }).children(`${index + 1}. `), segment.definition))
    }),
    h.group.opacity(ease((frame - 8 - segments.length * 5) / 8)).children(
      h.label.paint({ x: 150, y: 360 + segments.length * 58, fontSize: 40, fill: muted })
        .children(h.span.paint({ fill: red }).children("∞. "), "all of them, at once."),
    ),
    h.label.paint({ x: 1440, y: 920, fontSize: 22, fill: muted, family: mono, anchor: "middle", opacity: ease((frame - 60) / 10), maxWidth: 720, lineHeight: 1.4 })
      .children("Every voice in this film is AI, made on a laptop with Speech.say: Kokoro, Kitten TTS and Supertonic 3."),
    h.group.transform({ scale: back((frame - 4) / 10), origin: { x: 1440, y: 900 } }).children(capybara(h, "corten", 1060, 120, 760)),
    h.group.opacity(ease((frame - 40) / 8)).children(h.label.paint({
      x: 150, y: 930, fontSize: 44, fill: ink, family: mono,
      box: { fill: lime, padding: { x: 30, y: 14 }, radius: 999 },
    }).children(h.span.paint({ fill: violet }).children("$ "), "bun add corte")),
)

const Segment = Video.view({
  name: "Segment",
  props: Schema.Struct({ frame: Composition.FrameIndex, index: Schema.Int }),
  view: (h, { frame, index }) => segmentPicture(h, frame, index),
})

const Intro = Video.view({
  name: "Intro",
  props: Schema.Struct({ frame: Composition.FrameIndex }),
  view: (h, { frame }) => introPicture(h, frame),
})

const Storm = Video.view({
  name: "Storm",
  props: Schema.Struct({ frame: Composition.FrameIndex }),
  view: (h, { frame }) => stormPicture(h, frame),
})

const Finale = Video.view({
  name: "Finale",
  props: Schema.Struct({ frame: Composition.FrameIndex }),
  view: (h, { frame }) => finalePicture(h, frame),
})

/** Who says what, by the color of the tag before their line. */
export const speakerColor: Record<string, string> = {
  NARRATOR: lilac, DIRECTOR: orange, BALL: lime, TEXT: solar, DUCK: solar, ANNOUNCER: pink, KITTEN: lime, KOKORO: lilac, SUPERTONIC: sky, BROWSER: white,
}

// Who says what, subtitled once over the whole picture.
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) => {
    const speaker = caption.speaker ?? ""
    return h.group.transform({ scale: mix(0.86, 1, back(caption.age / 7)), origin: { x: width / 2, y: 1000 } }).children(
      h.label.paint({
        x: width / 2, y: 1018, fontSize: 40, fill: white, anchor: "middle",
        box: { fill: night, padding: { x: 20, y: 13 }, radius: 14 },
      }).children(
        h.span.paint({ fontSize: 22, fill: ink, family: mono, box: { fill: speakerColor[speaker] ?? lilac, padding: { x: 14, y: 7 }, radius: 8 } })
          .children(speaker),
        `  ${caption.text}`,
      ),
    )
  },
})

// The cast: two Kokoro voices to run the show, Kitten for the small parts, Supertonic for Spanish.
const cast: Record<Speaker, Parameters<typeof Speech.say>[1]> = {
  NARRATOR: { model: "kokoro", voice: "af_heart" },
  // The director yells through his megaphone, in either language.
  DIRECTOR: { model: "kokoro", voice: "am_michael", gain: 1.3, filters: Audio.megaphone },
  DIRECTOR_ES: { model: "supertonic-3", voice: "M2", language: "es", gain: 1.8, filters: Audio.megaphone },
  BALL: { model: "kitten-nano", voice: "Kiki", speed: 1.25, gain: 1.6 },
  TEXT: { model: "kitten-nano", voice: "Kiki", speed: 1.25, gain: 1.6 },
  DUCK: { model: "kitten-nano", voice: "Bruno", speed: 1.25, gain: 1.6 },
  ANNOUNCER: { model: "kokoro", voice: "am_puck" },
  KITTEN: { model: "kitten-nano", voice: "Bella", speed: 1.25, gain: 1.6 },
  KOKORO: { model: "kokoro", voice: "af_bella" },
  SUPERTONIC: { model: "supertonic-3", voice: "M1", language: "es", gain: 1.5 },
  BROWSER: { model: "kitten-nano", voice: "Leo", speed: 1.25, gain: 1.6 },
}

const lines = (list: ReadonlyArray<Line>) => list.map((line) => Speech.say(line.text, {
  ...cast[line.speaker], ...(line.speed === undefined ? {} : { speed: line.speed }),
  startFrame: line.frame, speaker: line.speaker.replace("_ES", ""), caption: line.caption ?? line.text,
}))

const image = (file: string) => new URL(`./assets/${file}`, import.meta.url)

/** Everything the film draws with: its fonts, the capybara's poses, the pictures and the dailies. */
export const assets = {
  fonts: { Inter: inter, [mono]: image("final-final/JetBrainsMono-Medium.ttf") },
  defaultFont: "Inter",
  images: {
    orbita: image("orbita.png"), terminal: image("terminal.png"), rupture: image("rupture.png"), piloto: image("piloto.png"),
    duck: image("cuts/duck.webp"),
    ...Object.fromEntries(poses.map((cut) => [`director-${cut}`, image(`cuts/${cut}.webp`)])),
  },
  videos: { dailies: image("corten/dailies.mp4") },
}

/** Which picture draws a scene: the intro, the storm, the finale, or a feature's segment by its index. */
export type SceneName = "intro" | "storm" | "finale" | number

/** The film's scenes in order, with their lines, each drawn by what `draw` makes of its name. */
export const scenes = <R>(draw: (scene: SceneName) => R) => [
  { name: "intro", durationInFrames: intro.durationInFrames, clips: lines(intro.lines), render: draw("intro") },
  ...segments.map((segment, index) => ({
    name: segment.feature, durationInFrames: segment.bit + segment.cut.frames, clips: lines(segment.lines), render: draw(index),
  })),
  { name: "storm", durationInFrames: storm.durationInFrames, clips: lines(storm.lines), render: draw("storm") },
  { name: "finale", durationInFrames: finale.durationInFrames, clips: lines(finale.lines), render: draw("finale") },
] as const

export default Sequence.make({
  format: { width, height, fps },
  audio: soundtrack,
  captions: { lingerFrames: 6, draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
  assets,
  scenes: scenes((scene) => scene === "intro" ? VideoUI.shot(Intro, (frame) => ({ frame }))
    : scene === "storm" ? VideoUI.shot(Storm, (frame) => ({ frame }))
    : scene === "finale" ? VideoUI.shot(Finale, (frame) => ({ frame }))
    : VideoUI.shot(Segment, (frame) => ({ frame, index: scene }))),
})
