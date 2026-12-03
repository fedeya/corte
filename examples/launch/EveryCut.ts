import { Schema } from "effect"
import {
  Animation,
  Audio,
  Captions,
  Composition,
  Pixels,
  type Scene,
  Sequence,
  Space,
  Speech,
  Video,
  VideoUI,
} from "corte"

/** The moments a bit keeps time with, in its scene's frames, by name. */
type Moments = (name: string) => Audio.Cue

/** A segment's cues, by the names its timeline lists, read off its shot: a missing one fails the frame. */
export const segmentCues = (index: number, at: Sequence.ShotFrame): Audio.Cues =>
  Object.fromEntries((segments[index]?.cues ?? []).map((name) => [name, at.cue(name)]))
import { AssetId } from "corte/Scene"
import { inter } from "../hello-video/settings.ts"
import { letters } from "./assets/logo3d/letters.ts"
import { soundtrack } from "./cuts-score.ts"
import {
  type Cut,
  type Feature,
  finale,
  fps,
  intro,
  type Line,
  segments,
  type Speaker,
  storm,
  stormCuts,
  video,
} from "./cuts-timeline.ts"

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
const bump = (value: number) => (value <= 0 || value >= 1 ? 0 : Math.sin(Math.PI * value))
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
const poses: ReadonlyArray<Cut> = [
  "take",
  "snip",
  "clipboard",
  "slash",
  "blackout",
  "butcher",
  "price",
  "court",
  "tango",
  "corten",
]
const pose = (cut: Cut) => AssetId.make(`director-${cut}`)

const Solid = (h: Video.H, fill: string) => h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill })

/** A tint of one color at an opacity, as a fill: a gradient whose stops agree. */
const tint = (color: string, opacity: number) => ({
  kind: "linear" as const,
  from: { x: 0, y: 0 },
  to: { x: 1, y: 0 },
  stops: [
    { offset: 0, color, opacity },
    { offset: 1, color, opacity },
  ] as const,
})

/** Two eyes looking somewhere, `look` from -1 to 1 on each axis. */
const Eyes = (
  h: Video.H,
  x: number,
  y: number,
  size: number,
  look: { readonly x: number; readonly y: number },
): ReadonlyArray<Video.Content> =>
  [-1, 1].flatMap((side) => [
    h.ellipse
      .geometry({ cx: x + side * size * 1.25, cy: y, rx: size, ry: size })
      .style({ fill: "#FFFFFF", stroke: { color: ink, width: 3 } }),
    h.ellipse
      .geometry({
        cx: x + side * size * 1.25 + look.x * size * 0.42,
        cy: y + look.y * size * 0.42,
        rx: size * 0.52,
        ry: size * 0.52,
      })
      .style({ fill: ink }),
  ])

const Chip = (h: Video.H, text: string, fill: string) =>
  h.label
    .geometry({ x: 0, y: 0 })
    .style({ fontSize: 28, fill: ink, family: mono, box: { fill, padding: { x: 16, y: 8 }, radius: 10 } })
    .children(text)

/** A row of chips that keep their places while each fades in. */
const Chips = (h: Video.H, y: number, list: ReadonlyArray<readonly [string, string, number]>) =>
  h.stack
    .row()
    .gap(14)
    .align("center")
    .justify("center")
    .translateBy({ x: width / 2, y })
    .children(...list.map(([text, fill, shown]) => h.group.opacity(clamp(shown)).children(Chip(h, text, fill))))

const star = (x: number, y: number, size: number) =>
  `M ${x} ${y - size} Q ${x} ${y} ${x + size} ${y} Q ${x} ${y} ${x} ${y + size} Q ${x} ${y} ${x - size} ${y} Q ${x} ${y} ${x} ${y - size} Z`

/** The feature's name: on a band across the frame as it starts, for anyone watching muted, then in the corner. */
const Hud = (h: Video.H, index: number, light: boolean, at: number) => {
  const title = (segments[index]?.title ?? "").toUpperCase()
  // In from the left, a beat to read, out to the right.
  const x = width * (easeIn((at - 16) / 6) - (1 - ease(at / 6)))
  return h.group(
    ...(at < 22
      ? [
          h.group.translateBy({ x, y: 0 }).children(
            h.rect.geometry({ x: 0, y: 430, width, height: 190 }).style({ fill: tint(night, 0.92) }),
            h.rect.geometry({ x: 0, y: 430, width, height: 6 }).style({ fill: red }),
            h.rect.geometry({ x: 0, y: 614, width, height: 6 }).style({ fill: red }),
            h.label
              .geometry({ x: width / 2, y: 557 })
              .style({ fontSize: 88, fill: white, anchor: "middle" })
              .children(
                h.span
                  .style({
                    fontSize: 40,
                    fill: white,
                    family: mono,
                    box: { fill: red, padding: { x: 14, y: 8 }, radius: 8 },
                  })
                  .children(`${index + 1}/${segments.length}`),
                `  ${title}`,
              ),
          ),
        ]
      : []),
    h.label
      .geometry({ x: 72, y: 92 })
      .style({
        fontSize: 24,
        fill: light ? ink : white,
        family: mono,
        letterSpacing: 3,
        opacity: 0.9 * ease((at - 18) / 6),
      })
      .children(
        h.span
          .style({ fill: white, box: { fill: red, padding: { x: 10, y: 5 }, radius: 6 } })
          .children(`${index + 1}/${segments.length}`),
        `  ${title}`,
      ),
  )
}

/**
 * The browser, who wants into this film and keeps trying: a window with a face. It can come in
 * disguise, a mustache and glasses, or with a snorkel.
 */
const Browser = (
  h: Video.H,
  x: number,
  y: number,
  options: {
    readonly scale?: number
    readonly look?: { readonly x: number; readonly y: number }
    readonly frown?: boolean
    readonly disguise?: boolean
    readonly snorkel?: boolean
    readonly legs?: boolean
  } = {},
) =>
  h.group
    .translateBy({ x, y })
    .transform({ scale: options.scale ?? 1, origin: { x: 0, y: 0 } })
    .children(
      ...(options.legs === true
        ? [
            h.rect.geometry({ x: -40, y: 160, width: 8, height: 200 }).style({ fill: ink }),
            h.rect.geometry({ x: 32, y: 160, width: 8, height: 200 }).style({ fill: ink }),
          ]
        : []),
      h.rect
        .geometry({ x: -220, y: -160, width: 440, height: 320, radius: 22 })
        .style({ fill: "#FFFFFF", stroke: { color: ink, width: 6 } }),
      h.rect.geometry({ x: -220, y: -160, width: 440, height: 56, radius: 22 }).style({ fill: "#D9D4C7" }),
      ...[red, solar, "#3FCB6B"].map((fill, index) =>
        h.ellipse.geometry({ cx: -188 + index * 30, cy: -132, rx: 10, ry: 10 }).style({ fill }),
      ),
      h.label
        .geometry({ x: -90, y: -122 })
        .style({
          fontSize: 22,
          fill: ink,
          family: mono,
          box: { fill: "#FFFFFF", padding: { x: 12, y: 4 }, radius: 999 },
        })
        .children("localhost:3000"),
      ...Eyes(h, 0, 0, 26, options.look ?? { x: -0.8, y: 0 }),
      h.path
        .geometry({ d: options.frown === true ? "M -40 90 Q 0 64 40 90" : "M -40 70 Q 0 96 40 70" })
        .style({ stroke: { color: ink, width: 6, cap: "round" } }),
      ...(options.disguise === true
        ? [
            // Not a browser. Definitely.
            h.ellipse
              .geometry({ cx: -33, cy: 0, rx: 36, ry: 36 })
              .style({ fill: tint(white, 0), stroke: { color: ink, width: 7 } }),
            h.ellipse
              .geometry({ cx: 33, cy: 0, rx: 36, ry: 36 })
              .style({ fill: tint(white, 0), stroke: { color: ink, width: 7 } }),
            h.path
              .geometry({ d: "M -70 52 Q -35 30 0 50 Q 35 30 70 52 Q 40 74 0 60 Q -40 74 -70 52 Z" })
              .style({ fill: "#3B2414" }),
          ]
        : []),
      ...(options.snorkel === true
        ? [
            h.path
              .geometry({ d: "M 150 -40 L 150 -200 Q 150 -230 180 -230" })
              .style({ stroke: { color: orange, width: 18, cap: "round" } }),
            h.rect
              .geometry({ x: -100, y: -40, width: 200, height: 70, radius: 35 })
              .style({ fill: tint(sky, 0.5), stroke: { color: ink, width: 6 } }),
          ]
        : []),
    )

// 1. Every frame is a function: the ball tries three times to get past frame 42, and the third
// time the playhead throws it all the way back to frame 0.
const leapOf = (slam: number) => ({ crouch: slam - 26, jump: slam - 20, slam })

/** The frame the ball stands on, and where it is on screen. */
interface BallPlace {
  readonly frame: number
  readonly x: number
  readonly y: number
}

const ballAt = (at: number, leap: ReturnType<typeof leapOf>): BallPlace => {
  const place = (frame: number, lift = 0): BallPlace => ({
    frame,
    x: 280 + 26 * frame,
    y: 560 - 34 * Math.abs(Math.sin(frame * 0.32)) - lift,
  })
  if (at < 50) return place(at)
  if (at < 56) return place(mix(50, 42, ease((at - 50) / 6)))
  if (at < 64) return place(42)
  // A run-up, a sprint, and dragged back again.
  if (at < 72) return place(mix(42, 37, ease((at - 64) / 8)))
  if (at < 84) return place(mix(37, 55, easeIn((at - 72) / 12)))
  if (at < 90) return place(mix(55, 42, ease((at - 84) / 6)))
  if (at < leap.jump) return place(42, at >= leap.crouch ? -10 * bump((at - leap.crouch) / 6) : 0)
  // Off the line altogether, out through the top right of the frame.
  if (at < leap.slam) {
    const flight = (at - leap.jump) / (leap.slam - leap.jump)
    return { frame: 42 + 40 * flight, x: 1372 + 800 * flight, y: 560 - 1100 * flight + 520 * flight * flight }
  }
  return place(0)
}

const Frames = (h: Video.H, at: number, cue: Moments) => {
  // The playhead throws the ball back just before it says "Not again!".
  const leap = leapOf(cue("not-again").start - 4)
  const ball = ballAt(at, leap)
  const dragged = (at >= 50 && at < 56) || (at >= 84 && at < 90)
  const slammed = at >= leap.slam
  const tick = (frame: number) => 160 + frame * (1600 / 60)
  const playhead = Math.min(60, slammed ? 0 : ball.frame)
  const renders = at < 56 ? 1 : at < 90 ? 2 : 3
  const bonk = slammed ? bump((at - leap.slam) / 12) : 0
  return h.group(
    Solid(h, night),
    h.group
      .opacity(0.07)
      .children(
        ...Array.from({ length: 25 }, (_, index) =>
          h.rect.geometry({ x: index * 80, y: 0, width: 2, height }).style({ fill: white }),
        ),
        ...Array.from({ length: 14 }, (_, index) =>
          h.rect.geometry({ x: 0, y: index * 80, width, height: 2 }).style({ fill: white }),
        ),
      ),
    h.label
      .geometry({ x: 120, y: 196 })
      .style({
        fontSize: 32,
        fill: white,
        family: mono,
        lineHeight: 1.5,
        box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 28, y: 22 }, radius: 16 },
      })
      .children(
        h.span.style({ fill: lilac }).children("view"),
        ": (h, { ",
        h.span.style({ fill: lime }).children("frame"),
        " }) =>\n",
        "  h.ellipse.geometry({ cx: ",
        h.span.style({ fill: solar }).children("280 + 26"),
        " * ",
        h.span.style({ fill: lime }).children("frame"),
        " })",
      ),
    h.label
      .geometry({ x: 1290, y: 244 })
      .style({ fontSize: 32, fill: muted, family: mono })
      .children(
        "// frame = ",
        h.span.style({ fill: slammed ? red : lime }).children(String(Math.round(playhead))),
        ...(slammed ? [h.span.style({ fill: muted }).children("  (sorry)")] : []),
      ),
    ...(dragged
      ? [0.5, 0.3, 0.15].map((opacity, index) =>
          h.ellipse
            .geometry({ cx: ball.x + (index + 1) * 46, cy: ball.y, rx: 90, ry: 90 })
            .style({ fill: lime, opacity }),
        )
      : []),
    h.group
      .transform({
        rotation: slammed ? 0 : (at - leap.jump) * 18 * (at >= leap.jump ? 1 : 0),
        origin: { x: ball.x, y: ball.y },
      })
      .children(
        h.ellipse
          .geometry({ cx: ball.x, cy: ball.y, rx: 90 * (1 + 0.2 * bonk), ry: 90 * (1 - 0.2 * bonk) })
          .style({ fill: lime }),
        h.ellipse
          .geometry({ cx: ball.x - 34, cy: ball.y - 42, rx: 22, ry: 14 })
          .style({ fill: "#FFFFFF", opacity: 0.6 }),
        ...(slammed
          ? // Dizzy: its eyes are crosses.
            [-1, 1].map((side) =>
              h.path
                .geometry({
                  d: `M ${ball.x + side * 30 - 14} ${ball.y - 26} L ${ball.x + side * 30 + 14} ${ball.y + 2} M ${ball.x + side * 30 + 14} ${ball.y - 26} L ${ball.x + side * 30 - 14} ${ball.y + 2}`,
                })
                .style({ stroke: { color: ink, width: 7, cap: "round" } }),
            )
          : Eyes(h, ball.x + 8, ball.y - 12, 18, {
              x: dragged ? -1 : 1,
              y: at >= cue("again").start && at < leap.crouch ? -0.6 : 0,
            })),
      ),
    ...(bonk > 0 ? [h.path.geometry({ d: star(ball.x + 70, ball.y - 110, 60 * bonk) }).style({ fill: solar })] : []),
    ...(at >= 56
      ? [
          h.label
            .geometry({ x: 1372, y: 770 })
            .style({
              fontSize: 30,
              fill: white,
              family: mono,
              anchor: "middle",
              opacity: ease((at - 56) / 8),
              box: { fill: "#1E1A33", stroke: { color: lime, width: 3 }, padding: { x: 18, y: 10 }, radius: 12 },
            })
            .children(`frame 42 → the same picture, ${renders} times`),
        ]
      : []),
    h.rect.geometry({ x: 160, y: 880, width: 1600, height: 4 }).style({ fill: muted }),
    ...Array.from({ length: 13 }, (_, index) =>
      h.group(
        h.rect
          .geometry({ x: tick(index * 5) - 1, y: 868, width: 3, height: index % 2 === 0 ? 28 : 16 })
          .style({ fill: muted }),
        ...(index % 2 === 0
          ? [
              h.label
                .geometry({ x: tick(index * 5), y: 930 })
                .style({ fontSize: 22, fill: muted, family: mono, anchor: "middle" })
                .children(String(index * 5)),
            ]
          : []),
      ),
    ),
    h.label
      .geometry({ x: tick(42), y: 852 })
      .style({ fontSize: 24, fill: lime, family: mono, anchor: "middle" })
      .children("42"),
    h.rect.geometry({ x: tick(playhead) - 2, y: 860, width: 5, height: 48 }).style({ fill: slammed ? red : orange }),
    h.path
      .geometry({ d: `M ${tick(playhead) - 14} 848 L ${tick(playhead) + 14} 848 L ${tick(playhead)} 866 Z` })
      .style({ fill: slammed ? red : orange }),
  )
}

// 2. Text and layout: the walls close in, the text wraps to whatever room is left, and when there
// is none, it squirts out of the top like toothpaste.
const squeezed = "Textlaidoutfromthefont'sownmetrics"
const Text = (h: Video.H, at: number, cue: Moments) => {
  const squirt = cue("tight").end + 13
  const squeeze = easeInOut((at - 20) / (squirt - 8))
  const shake = at > 20 && at < squirt + 12 ? Math.sin(at * 2.3) * (3 + 6 * squeeze) : 0
  const left = mix(100, 930, squeeze) + shake
  const right = mix(1820, 990, squeeze) - shake
  const maxWidth = right - left - 110
  const squirting = at >= squirt
  const wall = (from: number, to: number, edge: number) =>
    h.group(
      h.rect.geometry({ x: from, y: 0, width: to - from, height }).style({ fill: "#3A3846" }),
      h.group
        .clip({ x: edge - 22, y: 0, width: 44, height })
        .children(
          h.rect.geometry({ x: edge - 22, y: 0, width: 44, height }).style({ fill: solar }),
          ...Array.from({ length: 20 }, (_, index) =>
            h.path
              .geometry({
                d: `M ${edge - 22} ${index * 64 - 40} L ${edge + 22} ${index * 64} L ${edge + 22} ${index * 64 + 30} L ${edge - 22} ${index * 64 - 10} Z`,
              })
              .style({ fill: ink }),
          ),
        ),
    )
  return h.group(
    Solid(h, paper),
    ...(squirting
      ? []
      : [
          h.label
            .geometry({ x: width / 2, y: 320 })
            .style({
              fontSize: 64,
              fill: ink,
              anchor: "middle",
              maxWidth: Math.max(40, maxWidth),
              lineHeight: 1.1,
              box: { fill: white, stroke: { color: ink, width: 4 }, padding: { x: 36, y: 28 }, radius: 22 },
            })
            .children("Text laid out from the font's own metrics wraps to whatever room it gets."),
        ]),
    wall(-40, left, left),
    wall(right, width + 40, right),
    // The letters, out through the top and up over the walls, then down where they may.
    ...(squirting
      ? Array.from(squeezed).flatMap((letter, index) => {
          const age = at - squirt - index * 0.7
          if (age <= 0) return []
          const x = 960 + (dice(index, 21) - 0.5) * 34 * age
          const y = 280 - (26 + dice(index, 22) * 18) * age + 0.9 * age * age
          return [
            h.group
              .transform({ rotation: (dice(index, 23) - 0.5) * 40 * age, origin: { x, y } })
              .shadow({ x: 0, y: 6, blur: 6, color: "#000000", opacity: 0.6 })
              .children(
                h.label.geometry({ x, y }).style({ fontSize: 84, fill: white, anchor: "middle" }).children(letter),
              ),
          ]
        })
      : []),
    h.label
      .geometry({ x: width / 2, y: 168 })
      .style({
        fontSize: 34,
        fill: ink,
        family: mono,
        anchor: "middle",
        box: { fill: white, padding: { x: 16, y: 8 }, radius: 10 },
      })
      .children("maxWidth: ", h.span.style({ fill: red }).children(String(Math.round(maxWidth)))),
  )
}

// 3. Effects: the gray button gets its makeover, one effect a beat, and then nobody stops: a
// rainbow, more saturation, shadows stacked on shadows, sparkles everywhere, BUY NOW.
const Effects = (h: Video.H, at: number, cue: Moments) => {
  const more0 = cue("more").start
  const card = { x: 510, y: 300, width: 900, height: 420, radius: 44 }
  const gradient = ease((at - 12) / 14)
  const shadow = ease((at - 28) / 12)
  const blurred = ease((at - 44) / 14)
  const glow = clamp((at - 58) / 34)
  const dash = ease((at - 70) / 10)
  const shine = clamp((at - 86) / 18)
  const after = at >= 100
  const more = clamp((at - more0) / 60)
  const wobble = at >= more0 + 34 ? Math.sin(at * 0.7) * 4 * more : 0
  const label = at < more0 + 30 ? "Button" : at < more0 + 44 ? "BUTTON™" : "!!! BUY NOW !!!"
  const lifted =
    shadow > 0.01
      ? h.group.shadow({ x: 0, y: 46 * shadow, blur: 54 * shadow, color: "#000000", opacity: 0.65 * shadow })
      : h.group
  const sparkle = (x: number, y: number, size: number, delay: number) =>
    h.path
      .geometry({ d: star(x, y, size * back((at - delay) / 8)) })
      .style({ fill: white, opacity: clamp((at - delay) / 3) })
  const button = (fill: Scene.Fill) => h.rect.geometry(card).style({ fill })
  const rainbow = h.rect.geometry(card).style({
    fill: {
      kind: "linear",
      from: { x: card.x, y: card.y },
      to: { x: card.x + card.width, y: card.y + card.height },
      stops: [
        { offset: 0, color: orange },
        { offset: 0.5, color: pink },
        { offset: 1, color: violet },
      ],
    },
  })
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: 960, y: 520 },
        radius: 1300,
        radiusY: 900,
        stops: [
          { offset: 0, color: "#3B2A8F" },
          { offset: 1, color: night },
        ],
      },
    }),
    h.group
      .blur(40)
      .opacity(blurred)
      .children(
        ...[lime, pink, solar, blue, orange, lilac].map((fill, index) =>
          h.ellipse
            .geometry({
              cx: 960 + 700 * Math.cos(index * 1.1 + at / 40),
              cy: 520 + 330 * Math.sin(index * 1.7 + at / 50),
              rx: 110,
              ry: 110,
            })
            .style({ fill, opacity: 0.8 }),
        ),
      ),
    // Everything from here turns round the color wheel, ever more vivid.
    h.group
      .hueRotate((at - more0) * 14 * (more > 0 ? 1 : 0))
      .saturate(1 + 1.6 * more)
      .transform({ rotation: wobble, origin: { x: 960, y: 510 } })
      .children(
        // A stack of shadows, like a word on a 2003 poster.
        ...Array.from({ length: Math.floor(9 * clamp((at - more0 - 10) / 20)) }, (_, layer) =>
          h.group
            .translateBy({ x: (9 - layer) * 9, y: (9 - layer) * 9 })
            .opacity(0.8)
            .children(button([lime, solar, orange, pink, violet][layer % 5] ?? lime)),
        ),
        lifted.children(
          button("#B9B6C4"),
          h.group
            .clip({
              x: card.x,
              y: card.y,
              width: Math.max(1, card.width * gradient),
              height: card.height,
              radius: card.radius,
            })
            .children(rainbow),
          h.label
            .geometry({ x: width / 2, y: 556 })
            .style({
              fontSize: label.length > 8 ? 96 : 130,
              fill: gradient > 0.6 ? white : "#7C7889",
              anchor: "middle",
              letterSpacing: at >= more0 + 44 ? 6 : 0,
            })
            .children(label),
        ),
        h.group
          .blend("screen")
          .opacity(bump(glow))
          .children(
            h.ellipse.geometry({ cx: mix(300, 1650, glow), cy: 420, rx: 460, ry: 320 }).style({
              fill: {
                kind: "radial",
                center: { x: mix(300, 1650, glow), y: 420 },
                radius: 460,
                radiusY: 320,
                stops: [
                  { offset: 0, color: solar, opacity: 0.9 },
                  { offset: 1, color: solar, opacity: 0 },
                ],
              },
            }),
          ),
        h.rect
          .geometry({
            x: card.x - 24,
            y: card.y - 24,
            width: card.width + 48,
            height: card.height + 48,
            radius: card.radius + 22,
          })
          .style({
            fill: tint(white, 0),
            stroke: { color: lime, width: 6, dash: [26, 18], dashOffset: -at * 3 },
            opacity: dash,
          }),
        h.group(
          h.mask(button("#FFFFFF")),
          h.path
            .geometry({
              d: `M ${mix(260, 1700, shine)} 260 L ${mix(260, 1700, shine) + 120} 260 L ${mix(260, 1700, shine) - 60} 760 L ${mix(260, 1700, shine) - 180} 760 Z`,
            })
            .style({ fill: white, opacity: 0.55 * bump(shine) }),
        ),
      ),
    h.label
      .geometry({ x: card.x, y: card.y - 46 })
      .style({ fontSize: 30, fill: after ? lime : muted, family: mono, letterSpacing: 6 })
      .children(at >= more0 + 10 ? "AFTER AFTER AFTER" : after ? "AFTER" : "BEFORE"),
    ...(after
      ? [
          sparkle(card.x - 30, card.y + 40, 46, 100),
          sparkle(card.x + card.width + 20, card.y + 60, 36, 103),
          sparkle(card.x + card.width - 60, card.y + card.height + 30, 52, 106),
          sparkle(card.x + 80, card.y + card.height + 10, 30, 109),
        ]
      : []),
    // And then sparkles everywhere.
    ...Array.from({ length: 34 }, (_, index) => {
      const delay = more0 + 20 + index * 1.3
      return at < delay
        ? []
        : [sparkle(120 + dice(index, 31) * 1680, 120 + dice(index, 32) * 760, 18 + dice(index, 33) * 40, delay)]
    }).flat(),
    ...(at >= more0 + 38 ? [Burst(h, "NEW!", 1460, 300, 0.32 * back((at - more0 - 38) / 8), 12)] : []),
    Chips(h, 846, [
      ["gradients", orange, (at - 12) / 6],
      [".shadow()", white, (at - 28) / 6],
      [".blur()", lilac, (at - 44) / 6],
      [".blend()", solar, (at - 58) / 6],
      ["dash", lime, (at - 70) / 6],
      ["h.mask", pink, (at - 86) / 6],
      [".hueRotate()", sky, (at - more0) / 6],
      [".saturate(2.6)", red, (at - more0 - 10) / 6],
    ]),
  )
}

// 4. Animation: three racers, three curves, and a spring that can't stop at the line, or at all.
const Motion = (h: Video.H, at: number, cue: Moments) => {
  const overshoots = cue("overshoots").start
  const still = cue("still-going").start
  const start = 270
  const finish = 1480
  const go = 34
  const lanes = [
    { name: "linear", color: white, progress: clamp((at - go) / 46) },
    { name: "easeInOut", color: lilac, progress: easeInOut((at - go) / 46) },
    { name: "spring", color: orange, progress: spring(at, go, 4) },
  ]
  // Past its overshoot the spring keeps swinging, wider every time, across the screen and round.
  const loose = at >= overshoots + 10 ? at - overshoots - 10 : 0
  const swing = loose > 0 ? Math.sin(loose * 0.34) * 260 * (1 + loose / 14) : 0
  const countdown = at < 10 ? "" : at < 18 ? "3" : at < 26 ? "2" : at < go ? "1" : at < go + 14 ? "GO!" : ""
  const call = at < still ? "AND THE SPRING OVERSHOOTS!" : "IT'S STILL GOING!!"
  const typed = call.slice(0, Math.max(0, Math.floor((at - (at < still ? overshoots : still)) * 1.2)))
  const flag = Animation.interpolate(
    at % 24,
    [
      [0, -14],
      [12, 14],
      [24, -14],
    ],
    "easeInOut",
  )
  // The crowd does the wave, bigger every time round, until heads leave for the sky.
  const wave = (column: number) => {
    const elapsed = at - 60 - column * 0.9
    if (elapsed < 0) return 0
    const round = Math.floor(elapsed / 34)
    const height = [36, 70, 140, 1400][Math.min(round, 3)] ?? 1400
    return height * (round >= 3 ? easeIn((elapsed - 102) / 20) : bump((elapsed % 34) / 12))
  }
  return h.group(
    Solid(h, lime),
    ...[0, 1, 2].flatMap((row) =>
      Array.from({ length: 36 }, (_, column) =>
        h.ellipse
          .geometry({ cx: 140 + column * 47 + (row % 2) * 23, cy: 118 + row * 40 - wave(column), rx: 16, ry: 16 })
          .style({ fill: [ink, violet, orange, pink, blue][(column + row * 2) % 5] ?? ink }),
      ),
    ),
    h.rect.geometry({ x: 0, y: 380, width, height: 440 }).style({ fill: "#2B2740" }),
    ...[0, 1].map((index) =>
      h.rect.geometry({ x: 0, y: 526 + index * 140, width, height: 4 }).style({ fill: white, opacity: 0.3 }),
    ),
    h.rect.geometry({ x: start - 3, y: 380, width: 6, height: 440 }).style({ fill: white }),
    ...Array.from({ length: 22 }, (_, index) =>
      h.rect
        .geometry({ x: finish + (index % 2) * 20, y: 380 + index * 20, width: 20, height: 20 })
        .style({ fill: "#FFFFFF" }),
    ),
    h.rect.geometry({ x: finish + 18, y: 250, width: 6, height: 130 }).style({ fill: ink }),
    h.group
      .transform({ rotation: flag, origin: { x: finish + 24, y: 256 } })
      .children(
        h.path
          .geometry({ d: `M ${finish + 24} 252 L ${finish + 130} 274 L ${finish + 24} 300 Z` })
          .style({ fill: red }),
      ),
    ...lanes.flatMap((lane, index) => {
      const y = 456 + index * 140
      const spun = index === 2 && loose > 0
      const raw = spun ? finish - 10 + swing : mix(start + 60, finish - 10, lane.progress)
      // Off one side, back in on the other.
      const x = spun ? ((((raw + 200) % 2320) + 2320) % 2320) - 200 : raw
      const over = Math.max(0, x - finish + 10)
      return [
        h.label
          .geometry({ x: 40, y: y + 12 })
          .style({ fontSize: 28, fill: white, family: mono, opacity: 0.85 })
          .children(lane.name),
        h.group
          .transform({ rotation: spun ? loose * 23 : over / 6, origin: { x, y } })
          .children(
            h.rect
              .geometry({ x: x - 50, y: y - 50, width: 100, height: 100, radius: 22 })
              .style({ fill: lane.color, stroke: { color: ink, width: 4 } }),
            ...Eyes(h, x + 4, y - 10, 13, { x: over > 4 ? -1 : 1, y: 0 }),
          ),
      ]
    }),
    ...(countdown === ""
      ? []
      : [
          h.label
            .geometry({ x: width / 2, y: 345 })
            .style({ fontSize: 110, fill: ink, anchor: "middle", opacity: 1 - clamp((((at - 10) % 8) - 5) / 3) })
            .children(countdown),
        ]),
    ...(typed === ""
      ? []
      : [
          h.label
            .geometry({ x: 120, y: 900 })
            .style({
              fontSize: 40,
              fill: white,
              family: mono,
              box: { fill: ink, padding: { x: 22, y: 14 }, radius: 12 },
            })
            .children(h.span.style({ fill: red }).children("● LIVE  "), typed),
        ]),
  )
}

// 5. Images and video: a television playing our last trailer, with a television in it, which has
// one in it too: and the camera goes in, all the way down.
const nested = { scale: 0.36, x: 44 + 540 - 760 * 0.36 - 22, y: 44 + 410 - 580 * 0.36 - 22 }
// The point every level shrinks toward: zooming on it turns one television into the next.
const vanishing = { x: 580 + nested.x / (1 - nested.scale), y: 190 + nested.y / (1 - nested.scale) }

// Recursive, so its return type is written out.
const Television = (h: Video.H, depth: number, at: number): Video.Content =>
  h.group(
    h.rect.geometry({ x: 90, y: 560, width: 40, height: 70 }).style({ fill: ink }),
    h.rect.geometry({ x: 630, y: 560, width: 40, height: 70 }).style({ fill: ink }),
    h.rect
      .geometry({ x: 0, y: 0, width: 760, height: 580, radius: 50 })
      .style({ fill: solar, stroke: { color: ink, width: 8 } }),
    h.group.clip({ x: 44, y: 44, width: 540, height: 410, radius: 34 }).children(
      h.rect.geometry({ x: 44, y: 44, width: 540, height: 410 }).style({ fill: night }),
      // Every level plays the same moment, so going one level in looks like where it started.
      h.video
        .source(asset.dailies)
        .time((at / fps) % 5)
        .geometry({ x: 44, y: 44, width: 540, height: 410 })
        .style({ fit: "cover" }),
      ...(depth > 0
        ? [
            h.group
              .translateBy({ x: nested.x, y: nested.y })
              .transform({ scale: nested.scale, origin: { x: 0, y: 0 } })
              .children(Television(h, depth - 1, at)),
          ]
        : []),
    ),
    h.rect
      .geometry({ x: 44, y: 44, width: 540, height: 410, radius: 34 })
      .style({ fill: tint(white, 0), stroke: { color: ink, width: 6 } }),
    h.ellipse.geometry({ cx: 672, cy: 150, rx: 40, ry: 40 }).style({ fill: ink }),
    h.ellipse.geometry({ cx: 672, cy: 270, rx: 40, ry: 40 }).style({ fill: ink }),
    ...Array.from({ length: 5 }, (_, index) =>
      h.rect.geometry({ x: 622, y: 350 + index * 24, width: 100, height: 8, radius: 4 }).style({ fill: ink }),
    ),
  )

const polaroids = [
  { image: asset.orbita, name: "orbita.png", x: 110, y: 150, rotation: -8 },
  { image: asset.terminal, name: "terminal.png", x: 140, y: 560, rotation: 7 },
  { image: asset.rupture, name: "rupture.png", x: 1470, y: 130, rotation: 6 },
  // Not every picture is ours: the browser got itself into one.
  { image: undefined, name: "not-a-browser.png", x: 1500, y: 540, rotation: -6 },
] as const

const Media = (h: Video.H, at: number, cue: Moments) => {
  const dive = cue("all-the-way-down").start - 10
  const levels = at < dive ? 0 : ((at - dive) / 26) ** 1.25
  const zoom = (1 / nested.scale) ** (levels % 1)
  const away = 1 - clamp((at - dive) / 12)
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: 960, y: 500 },
        radius: 1200,
        radiusY: 800,
        stops: [
          { offset: 0, color: "#2E2163" },
          { offset: 1, color: night },
        ],
      },
    }),
    h.group.transform({ scale: zoom, origin: vanishing }).children(
      h.group
        .translateBy({ x: 580, y: 190 })
        .shadow({ x: 0, y: 30, blur: 40, color: "#000000", opacity: 0.6 })
        .children(Television(h, 4, at)),
    ),
    h.group.opacity(away).children(
      ...polaroids.map((polaroid, index) => {
        const dealt = spring(at, 8 + index * 10, 15)
        return h.group
          .translateBy({ x: mix(810, polaroid.x, dealt), y: mix(1300, polaroid.y, dealt) })
          .transform({ rotation: mix(40, polaroid.rotation, dealt), origin: { x: 150, y: 175 } })
          .shadow({ x: 0, y: 16, blur: 18, color: "#000000", opacity: 0.55 })
          .children(
            h.rect.geometry({ x: 0, y: 0, width: 300, height: 350, radius: 6 }).style({ fill: "#FFFFFF" }),
            polaroid.image === undefined
              ? h.group
                  .clip({ x: 15, y: 15, width: 270, height: 270 })
                  .children(
                    h.rect.geometry({ x: 15, y: 15, width: 270, height: 270 }).style({ fill: sky }),
                    Browser(h, 150, 160, { scale: 0.5, look: { x: 0.7, y: -0.3 } }),
                  )
              : h.image
                  .source(polaroid.image)
                  .geometry({ x: 15, y: 15, width: 270, height: 270 })
                  .style({ fit: "cover" }),
            h.label
              .geometry({ x: 150, y: 330 })
              .style({ fontSize: 20, fill: ink, family: mono, anchor: "middle" })
              .children(polaroid.name),
          )
      }),
      Chips(h, 904, [
        ["h.image", lime, (at - 50) / 6],
        ["h.video", solar, (at - 56) / 6],
        ["PNG · JPEG · WebP · GIF", lilac, (at - 62) / 6],
        ["FFmpeg", white, (at - 68) / 6],
      ]),
    ),
  )
}

// 6. Sound: when anyone talks, the music ducks. Literally. Then the duck finds out it can do it
// too, and does it again, and again, until the pond is everywhere.
const SoundEffects = (h: Video.H, at: number, cue: Moments) => {
  const said = [cue("ducks"), cue("quack-1"), cue("quack-2"), cue("quack-3")]
  const quacks = [cue("quack-1").start, cue("quack-2").start, cue("quack-3").start] as const
  const [, second, third] = quacks
  const talking = Math.max(...said.map(({ start, end }) => during(at, start, end)))
  const depth = at >= third ? 1.3 : at >= second ? 0.92 : 0.72
  const level = Math.max(0, 1 - depth * talking)
  const pulse = Math.exp(-((at % 15) / 4))
  const bars = Array.from(
    { length: 22 },
    (_, index) =>
      (80 + 300 * Math.abs(Math.sin(at * 0.19 + index * 0.83) * Math.cos(at * 0.07 + index * 0.41)) + 70 * pulse) *
      level,
  )
  const under = ((bars[10] ?? 0) + (bars[11] ?? 0)) / 2
  const quacking = quacks.reduce((found, frame, index) => (at >= frame && at < frame + 18 ? index : found), -1)
  const quack = quacking === -1 ? 0 : bump((at - (quacks[quacking] ?? 0)) / 14)
  const duckSize = 340 * (1 + 0.12 * quack * (quacking + 1))
  const duckTop = 780 - under - duckSize * 0.92
  const splash = clamp((at - third - 4) / 24)
  const flung = at >= third + 4 ? at - third - 4 : 0
  const shake = at >= third && at < third + 20 ? 14 * (1 - (at - third) / 20) : 0
  return h.group.translateBy({ x: Math.sin(at * 3.1) * shake, y: Math.cos(at * 2.3) * shake }).children(
    h.rect.geometry({ x: -40, y: -40, width: width + 80, height: height + 80 }).style({
      fill: {
        kind: "linear",
        from: { x: 0, y: 0 },
        to: { x: 0, y: 1080 },
        stops: [
          { offset: 0, color: sky },
          { offset: 1, color: "#5BB8F0" },
        ],
      },
    }),
    ...bars.map((bar, index) =>
      h.rect
        .geometry({ x: 300 + index * 60, y: 780 - bar, width: 40, height: bar + 12, radius: 12 })
        .style({ fill: ink }),
    ),
    h.image.source(asset.duck).geometry({ x: 960 - duckSize / 2, y: duckTop, width: duckSize, height: duckSize }),
    // The browser, snorkelling in the background, hoping no one notices; the third quack sends it flying.
    ...(at >= 16
      ? [
          h.group
            .transform({ rotation: flung * 9, origin: { x: 1560, y: 760 - 30 * flung + 1.2 * flung * flung } })
            .children(
              Browser(h, 1560 + 22 * flung, 760 + 6 * Math.sin(at / 7) - 46 * flung + 1.6 * flung * flung, {
                scale: 0.32,
                snorkel: true,
                look: { x: -1, y: 0 },
                frown: flung > 0,
              }),
            ),
        ]
      : []),
    h.rect.geometry({ x: -40, y: 780, width: width + 80, height: 340 }).style({ fill: blue }),
    ...Array.from({ length: 6 }, (_, index) =>
      h.path
        .geometry({
          d: `M ${((index * 340 + at * 3) % 2200) - 200} ${830 + (index % 3) * 60} q 40 -16 80 0 q 40 16 80 0`,
        })
        .style({ stroke: { color: "#FFFFFF", width: 4, cap: "round" }, opacity: 0.5 }),
    ),
    ...(quack > 0
      ? [
          h.group
            .transform({
              scale: back((at - (quacks[quacking] ?? 0)) / 6) * (1 + 0.5 * quacking),
              origin: { x: 1240, y: duckTop + 90 },
            })
            .children(
              h.label
                .geometry({ x: 1240, y: duckTop + 110 })
                .style({
                  fontSize: 64,
                  fill: ink,
                  box: { fill: "#FFFFFF", stroke: { color: ink, width: 5 }, padding: { x: 26, y: 14 }, radius: 28 },
                })
                .children(quacking === 2 ? "QUACK!!!" : "QUACK!"),
            ),
        ]
      : []),
    // The pond comes up over everything.
    ...(splash > 0
      ? [
          h.path
            .geometry({
              d:
                `M -40 1120 L -40 ${mix(1080, 120, splash)} ` +
                Array.from(
                  { length: 13 },
                  (_, index) =>
                    `Q ${index * 160 + 40} ${mix(1080, 120, splash) - 90 * Math.sin(index + at / 3)} ${index * 160 + 120} ${mix(1080, 120, splash)}`,
                ).join(" ") +
                " L 2000 1120 Z",
            })
            .style({ fill: tint("#3D7BFF", 0.92) }),
          ...Array.from({ length: 26 }, (_, drop) => {
            const age = at - third - 4 - (drop % 6)
            if (age <= 0) return []
            const x = 960 + (dice(drop, 41) - 0.5) * 70 * age
            const y = 780 - (30 + dice(drop, 42) * 22) * age + 1.3 * age * age
            return [
              h.ellipse
                .geometry({ cx: x, cy: y, rx: 14 + dice(drop, 43) * 16, ry: 18 + dice(drop, 44) * 20 })
                .style({ fill: "#9FD8FF", opacity: 0.9 }),
            ]
          }).flat(),
        ]
      : []),
    h.label
      .geometry({ x: 1560, y: 170 })
      .style({
        fontSize: 30,
        fill: white,
        family: mono,
        anchor: "middle",
        box: { fill: ink, padding: { x: 18, y: 10 }, radius: 12 },
      })
      .children(
        "music ",
        h.span
          .style({ fill: talking > 0.5 ? orange : lime })
          .children(talking > 0.5 ? (at >= third ? "−∞ dB" : "−12 dB") : "0 dB"),
      ),
    h.label
      .geometry({ x: 360, y: 170 })
      .style({
        fontSize: 30,
        fill: ink,
        family: mono,
        anchor: "middle",
        box: { fill: white, padding: { x: 18, y: 10 }, radius: 12 },
      })
      .children("audio: { duckMusic: ", h.span.style({ fill: violet }).children("true"), " }"),
  )
}

// 7. Voices: a casting call for the three models that speak on your machine, and one of them
// won't stop showing off.
const contestants = [
  {
    name: "kitten-nano",
    specs: ["15M params · 28 MB", "English · 8 voices"],
    from: "kitten",
    to: "kitten",
    call: '"kitten-nano", voice: "Bella"',
  },
  {
    name: "kokoro",
    specs: ["82M params", "English · 28 voices"],
    from: "kokoro",
    to: "kokoro",
    call: '"kokoro", voice: "af_bella"',
  },
  {
    name: "supertonic-3",
    specs: ["31 languages", "español incluido"],
    from: "supertonic",
    to: "konnichiwa",
    call: '"supertonic-3", language: "es"',
  },
] as const
const greetings = [
  { text: "Bonjour !", language: "fr", cue: "bonjour", x: 1180, y: 300 },
  { text: "Hallo!", language: "de", cue: "hallo", x: 1720, y: 250 },
  { text: "Ciao!", language: "it", cue: "ciao", x: 1250, y: 470 },
  { text: "Konnichiwa!", language: "ja", cue: "konnichiwa", x: 1660, y: 430 },
] as const

const Voices = (h: Video.H, at: number, cue: Moments) => {
  const speaking = contestants.find((contestant) => at >= cue(contestant.from).start && at < cue(contestant.to).end + 4)
  const bonjour = cue("bonjour").start
  const showing = clamp((at - bonjour + 4) / 40)
  const call =
    at >= bonjour
      ? `"supertonic-3", language: "${[...greetings].reverse().find((greeting) => at >= cue(greeting.cue).start)?.language ?? "es"}"`
      : (speaking?.call ?? '"…"')
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "linear",
        from: { x: 0, y: 0 },
        to: { x: 0, y: 1080 },
        stops: [
          { offset: 0, color: night },
          { offset: 1, color: "#251C4A" },
        ],
      },
    }),
    h.rect.geometry({ x: 0, y: 860, width, height: 220 }).style({ fill: "#1A1530" }),
    h.label
      .geometry({ x: width / 2, y: 170 })
      .style({ fontSize: 92, fill: white, anchor: "middle", letterSpacing: 6, opacity: ease((at - 2) / 10) })
      .children("CASTING CALL"),
    h.label
      .geometry({ x: width / 2, y: 262 })
      .style({
        fontSize: 28,
        fill: white,
        family: mono,
        anchor: "middle",
        opacity: ease((at - 8) / 10),
        box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 18, y: 10 }, radius: 12 },
      })
      .children("Speech.say(text, { model: ", h.span.style({ fill: lime }).children(call), " })"),
    ...contestants.flatMap((contestant, index) => {
      const x = 440 + index * 520
      const rise = spring(at, index * 4, 14)
      const live = speaking === contestant
      const showOff = index === 2 ? showing : 0
      const meter = live
        ? Array.from({ length: 7 }, (_, bar) =>
            h.rect
              .geometry({
                x: x - 70 + bar * 20,
                y: 330 - 50 * Math.abs(Math.sin(at * 0.7 + bar * 1.3)),
                width: 12,
                height: 8 + 50 * Math.abs(Math.sin(at * 0.7 + bar * 1.3)),
                radius: 4,
              })
              .style({ fill: lime }),
          )
        : []
      return [
        h.group
          .blend("screen")
          .opacity(live ? 0.55 + 0.3 * showOff : 0.08)
          .children(
            h.path
              .geometry({
                d: `M ${x - 50 - 120 * showOff} 0 L ${x + 50 + 120 * showOff} 0 L ${x + 250 + 300 * showOff} 880 L ${x - 250 - 300 * showOff} 880 Z`,
              })
              .style({
                fill: {
                  kind: "linear",
                  from: { x, y: 0 },
                  to: { x, y: 880 },
                  stops: [
                    { offset: 0, color: "#FFFFFF", opacity: 0.9 },
                    { offset: 1, color: "#FFFFFF", opacity: 0 },
                  ],
                },
              }),
          ),
        h.group
          .translateBy({ x: 0, y: 500 * (1 - rise) })
          .transform({ rotation: showOff * 4 * Math.sin(at * 0.9), origin: { x, y: 700 } })
          .children(
            h.rect.geometry({ x: x - 4, y: 430, width: 8, height: 160 }).style({ fill: muted }),
            h.ellipse
              .geometry({ cx: x, cy: 410, rx: 40, ry: 56 })
              .style({ fill: "#2A2640", stroke: { color: live ? lime : muted, width: 5 } }),
            ...meter,
            h.rect
              .geometry({ x: x - 200, y: 590, width: 400, height: 250, radius: 24 })
              .style({ fill: "#1E1A33", stroke: { color: live ? lime : rule, width: live ? 5 : 3 } }),
            h.label
              .geometry({ x, y: 670 })
              .style({ fontSize: 52, fill: white, anchor: "middle", opacity: live ? 1 : 0.4 })
              .children(contestant.name),
            ...contestant.specs.map((line, row) =>
              h.label
                .geometry({ x, y: 730 + row * 40 })
                .style({ fontSize: 26, fill: live ? lime : muted, family: mono, anchor: "middle" })
                .children(line),
            ),
          ),
      ]
    }),
    // Every greeting it can think of, in every color, one over the other.
    ...greetings.flatMap((greeting, index) =>
      at < cue(greeting.cue).start
        ? []
        : [
            h.group
              .transform({
                scale: back((at - cue(greeting.cue).start) / 6),
                rotation: index % 2 === 0 ? -8 : 7,
                origin: { x: greeting.x, y: greeting.y },
              })
              .children(
                h.label
                  .geometry({ x: greeting.x, y: greeting.y })
                  .style({
                    fontSize: 54,
                    fill: ink,
                    anchor: "middle",
                    box: { fill: [lime, solar, pink, sky][index] ?? lime, padding: { x: 20, y: 10 }, radius: 14 },
                  })
                  .children(greeting.text),
              ),
          ],
    ),
  )
}

// 8. Layers: the security camera caught someone at the stage door. "Enhance." Each time, the
// picture is drawn to fewer pixels of its own, until the suspect is one pixel, and it talks.
const gameBoy = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] as const

/** Where the suspect's face is: tiptoeing toward the door the whole time. */
const suspect = (at: number) => ({ x: mix(560, 1010, clamp(at / 240)), y: 560 - Math.abs(Math.sin(at * 0.25)) * 10 })

/** The stage door at night, as the security camera sees it. */
const StageDoor = (h: Video.H, at: number) => {
  const face = suspect(at)
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#2A3033" }),
    // Brick by brick, every other row half a brick along.
    ...Array.from({ length: 15 }, (_, row) =>
      Array.from({ length: 17 }, (_, column) =>
        h.rect
          .geometry({ x: column * 120 - (row % 2) * 60, y: row * 52, width: 112, height: 46, radius: 3 })
          .style({ fill: (row * 7 + column * 3) % 5 === 0 ? "#4E535A" : "#41464C" }),
      ),
    ).flat(),
    h.rect.geometry({ x: 0, y: 770, width, height: 310 }).style({ fill: "#1C2023" }),
    h.rect.geometry({ x: 0, y: 766, width, height: 8 }).style({ fill: "#5A6066" }),
    h.ellipse.geometry({ cx: 1430, cy: 200, rx: 340, ry: 260 }).style({
      fill: {
        kind: "radial",
        center: { x: 1430, y: 200 },
        radius: 340,
        radiusY: 260,
        stops: [
          { offset: 0, color: "#FFF3C4", opacity: 0.45 },
          { offset: 1, color: "#FFF3C4", opacity: 0 },
        ],
      },
    }),
    h.rect.geometry({ x: 1400, y: 176, width: 60, height: 26, radius: 8 }).style({ fill: "#FFF6D8" }),
    h.rect
      .geometry({ x: 1280, y: 330, width: 300, height: 440, radius: 6 })
      .style({ fill: "#23272C", stroke: { color: "#8C9399", width: 6 } }),
    h.ellipse.geometry({ cx: 1540, cy: 560, rx: 12, ry: 12 }).style({ fill: "#C9CED2" }),
    h.label
      .geometry({ x: 1430, y: 290 })
      .style({
        fontSize: 40,
        fill: ink,
        family: mono,
        anchor: "middle",
        box: { fill: "#E8E3D3", padding: { x: 16, y: 6 }, radius: 6 },
      })
      .children("STAGE DOOR"),
    h.rect
      .geometry({ x: 220, y: 610, width: 150, height: 170, radius: 10 })
      .style({ fill: "#59606A", stroke: { color: "#2E3238", width: 5 } }),
    h.rect
      .geometry({ x: 206, y: 596, width: 178, height: 26, radius: 8 })
      .style({ fill: "#6B737D", stroke: { color: "#2E3238", width: 5 } }),
    Browser(h, face.x, face.y, { scale: 0.55, legs: true, disguise: true, look: { x: 1, y: -0.2 } }),
  )
}

const Layers = (h: Video.H, at: number, cue: Moments) => {
  // Each "Enhance" is done the moment it's said: the picture gets closer, and worse.
  const done = [cue("enhance-1").end + 7, cue("enhance-2").end + 7, cue("enhance-3").end + 7] as const
  const [first, second, third] = done
  const stage = at < first ? 0 : at < second ? 1 : at < third ? 2 : 3
  // The tape stops for the last look.
  const still = Math.min(at, third)
  const face = suspect(still)
  const levels = [1, 2.4, 5.2, 5.2]
  const zoom =
    stage === 0 ? 1 : mix(levels[stage - 1] ?? 1, levels[stage] ?? 1, ease((at - (done[stage - 1] ?? 0)) / 8))
  const toward = clamp(zoom - 1)
  const inner = h.group
    .translateBy({ x: (960 - face.x) * toward + 3 * Animation.noise(still / 3, 5), y: (470 - face.y) * toward })
    .transform({ scale: zoom, origin: face })
    .children(h.group.saturate(0.35).children(StageDoor(h, still)))
  const grain = (amount: number) => ({ kind: "grain" as const, amount, seed: Math.floor(still) })
  const layer =
    stage === 0
      ? h.layer.resolution(1 / 3).filters(grain(0.14))
      : stage === 1
        ? h.layer
            .resolution(1 / 14)
            .pixelated()
            .filters(grain(0.08))
        : h.layer
            .resolution(1 / 40)
            .pixelated()
            .filters({ kind: "dither", palette: gameBoy })
  // The last time, the camera goes into one of the layer's own pixels, 40 across: the one in its
  // right pupil, dark among lighter ones.
  const dive = stage === 3 ? easeInOut((at - third) / 14) : 0
  const pixel = { x: 1100, y: 460 }
  const closest = 12
  const awake = at >= third + 16
  const talking = at >= cue("one-pixel").start && at < cue("one-pixel").end
  const blink = Math.floor(at) % 50 < 3
  const thinking = (name: string, until: number) => at >= cue(name).start && at < until
  const working = thinking("enhance-1", first) || thinking("enhance-2", second) || thinking("enhance-3", third)
  const code =
    stage === 0
      ? 'h.layer.filters({ kind: "grain", seed: frame })'
      : stage === 1
        ? "h.layer.resolution(1 / 14).pixelated()"
        : stage === 2
          ? '.filters({ kind: "dither", palette: gameBoy })'
          : `h.group.transform({ scale: ${closest} }).children(layer)`
  const bracket = (x: number, y: number, dx: number, dy: number) =>
    h.path
      .geometry({ d: `M ${x} ${y + 60 * dy} L ${x} ${y} L ${x + 60 * dx} ${y}` })
      .style({ stroke: { color: white, width: 5, cap: "round" }, opacity: 0.8 })
  return h.group(
    Solid(h, "#000000"),
    h.group
      .translateBy({ x: (960 - pixel.x) * dive, y: (470 - pixel.y) * dive })
      .transform({ scale: closest ** dive, origin: pixel })
      .children(layer.children(inner)),
    // What the camera shows over its picture, sharp.
    ...(stage < 3
      ? [
          bracket(70, 70, 1, 1),
          bracket(1850, 70, -1, 1),
          bracket(70, 1010, 1, -1),
          bracket(1850, 1010, -1, -1),
          h.label
            .geometry({ x: 1830, y: 118 })
            .style({ fontSize: 30, fill: white, family: mono, anchor: "end" })
            .children(
              h.span.style({ fill: Math.floor(at / 15) % 2 === 0 ? red : tint(red, 0) }).children("● "),
              "REC  CAM 03",
            ),
          h.label
            .geometry({ x: 1830, y: 940 })
            .style({ fontSize: 30, fill: white, family: mono, anchor: "end" })
            .children(`2026-11-29 03:14:${String(7 + Math.floor(still / fps)).padStart(2, "0")}`),
        ]
      : []),
    ...(stage === 0 && at >= first - 40
      ? [
          h.rect
            .geometry({ x: face.x - 150, y: face.y - 120, width: 300, height: 340 })
            .style({ fill: tint(white, 0), stroke: { color: lime, width: 4, dash: [18, 12], dashOffset: -at * 2 } }),
        ]
      : []),
    ...(working
      ? [
          h.label
            .geometry({ x: width / 2, y: 900 })
            .style({
              fontSize: 34,
              fill: ink,
              family: mono,
              anchor: "middle",
              box: { fill: lime, padding: { x: 20, y: 10 }, radius: 10 },
            })
            .children(`ENHANCING ${"▮".repeat(1 + (Math.floor(at / 2) % 6)).padEnd(6, "▯")}`),
        ]
      : []),
    h.label
      .geometry({ x: width / 2, y: 180 })
      .style({
        fontSize: 30,
        fill: white,
        family: mono,
        anchor: "middle",
        opacity: ease((at - 20) / 8),
        box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 18, y: 10 }, radius: 12 },
      })
      .children(code),
    h.label
      .geometry({ x: 90, y: 940 })
      .style({
        fontSize: 30,
        fill: white,
        family: mono,
        box: { fill: tint(night, 0.75), padding: { x: 14, y: 8 }, radius: 8 },
      })
      .children(`ZOOM ${Math.round(zoom * closest ** dive * 100)}%`),
    // The pixel, 480 frame pixels across now: it has a face, and it has something to say.
    ...(awake
      ? [
          ...(blink
            ? [-1, 1].map((side) =>
                h.rect
                  .geometry({ x: 960 + side * 62 - 46, y: 414, width: 92, height: 12, radius: 6 })
                  .style({ fill: white }),
              )
            : Eyes(h, 960, 420, 50, { x: 0, y: 0.3 })),
          h.ellipse
            .geometry({ cx: 960, cy: 570, rx: 54, ry: talking ? 12 + 22 * Math.abs(Math.sin(at * 0.8)) : 7 })
            .style({ fill: gameBoy[3], stroke: { color: ink, width: 5 } }),
        ]
      : []),
  )
}

// 9. Pixels and 3D: the logo in 3D, modeled in Blender and drawn on the CPU, over rays drawn pixel
// by pixel. The director wants it to pop, then more, and it does.
const Sunburst = Pixels.source("Sunburst", {
  params: Schema.Struct({ turn: Schema.Finite, heat: Schema.Finite }),
  draw: ({ width: across, height: down, rgba }, { turn, heat }) => {
    const shade = (cool: Space.Vec3, hot: Space.Vec3) =>
      cool.map((value, channel) => mix(value, hot[channel] ?? value, heat))
    const [dark, bright] = [shade([22, 14, 54], [196, 22, 110]), shade([46, 30, 104], [255, 168, 38])]
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) {
        const [dx, dy] = [x - across / 2, y - down * 0.56]
        // Eighteen rays with soft edges, darker toward the corners.
        const ray = clamp(0.5 + 3 * Math.sin(9 * (Math.atan2(dy, dx) + turn)))
        const fade = 1 - 0.6 * clamp(Math.hypot(dx / across, dy / down) * 1.3)
        const pixel = (y * across + x) * 4
        for (let channel = 0; channel < 3; channel++) {
          rgba[pixel + channel] = Math.round(mix(dark[channel] ?? 0, bright[channel] ?? 0, ray) * fade)
        }
        rgba[pixel + 3] = 255
      }
    }
  },
})

// Each letter its own GLB, made by assets/logo3d/make.py, so each can fly off on its own.
const Studio = Space.source("Studio", {
  meshes: {
    ...Object.fromEntries(
      letters.map((letter) => [
        letter.name,
        Space.file(new URL(`./assets/logo3d/${letter.name}.glb`, import.meta.url)),
      ]),
    ),
    stage: Space.cylinder({ radius: 1, segments: 72 }),
    confetti: Space.box(),
  },
})
const logo = 2.6
const letterColors = [lime, orange, pink, sky, solar, red] as const
const triangles = letters.reduce((total, letter) => total + letter.triangles, 0)

/** A color between two `#RRGGBB` colors. */
const between = (from: string, to: string, amount: number) =>
  `#${[1, 3, 5]
    .map((at) =>
      Math.round(
        mix(Number.parseInt(from.slice(at, at + 2), 16), Number.parseInt(to.slice(at, at + 2), 16), clamp(amount)),
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`

const ThreeD = (h: Video.H, at: number, cue: Moments) => {
  const first = cue("pop-1").end
  const second = cue("pop-2").end
  const popped = second + 12
  const since = (at - popped) / fps
  const puffed = ease((at - first) / 16)
  const swelling = easeIn((at - second) / (popped - second))
  const whole = at < popped
  // It spins in from below, and sways; swelling, it shakes the camera.
  const turn = -540 * (1 - ease(at / 36)) + 10 * Animation.noise(at / 45, 3)
  const shake = whole ? 0.08 * swelling * Animation.noise(at * 0.9, 4) : 0
  const spreadAt = (puff: number, swell: number) => 1 + 0.18 * puff + 0.5 * swell
  const spread = spreadAt(puffed, swelling)
  const depth = 1 + 2.5 * puffed + 6 * swelling
  const camera: Space.Camera = {
    position: [0.8 * Animation.noise(at / 60, 5) + shake, 2.2 + shake, 10],
    target: [0, 0.62, 0],
    projection: { kind: "perspective", fov: 28 },
  }
  const box = { x: 0, y: 0, width, height }
  const angle = (turn * Math.PI) / 180
  const standing = letters.map((letter, index): Space.Thing => {
    const x = letter.x * logo * spread
    const wobble = (0.04 * puffed + 0.12 * swelling) * Math.sin(at * 1.3 + index)
    return {
      mesh: letter.name,
      position: [
        x * Math.cos(angle),
        0.4 * bump((at - first - index * 3) / 10) - 3 * (1 - ease(at / 20)),
        -x * Math.sin(angle),
      ],
      rotation: [0, turn, 0],
      scale: [logo * (spread + wobble), logo * (spread - wobble), logo * depth],
      color: between(letter.name === "dot" ? red : "#F4EFE4", letterColors[index] ?? lime, puffed),
    }
  })
  // Popped: the letters fly off, and the dot comes down on the stage and rolls to the middle.
  const dot = letters.find((letter) => letter.name === "dot")
  const flying = letters.flatMap((letter, index): ReadonlyArray<Space.Thing> => {
    const from = letter.x * logo * spreadAt(1, 1)
    if (letter === dot) {
      const hop = clamp((at - popped) / 16)
      const x = at < popped + 16 ? mix(from, 0.5, hop) : mix(0.5, 0, ease((at - popped - 16) / 18))
      const y = at < popped + 16 ? 8 * hop * (1 - hop) : 0
      // Rolled round its middle, which is half its height up.
      const radius = (letter.width * logo) / 2
      const middle = (letter.top * logo) / 2
      const rolled = (from - x) / radius
      return [
        {
          mesh: "dot",
          position: [x + Math.sin(rolled) * middle, y + middle - Math.cos(rolled) * middle, 0],
          rotation: [0, 0, (rolled * 180) / Math.PI],
          scale: logo,
          color: red,
        },
      ]
    }
    const random = (key: number) => Animation.random(91, index, key)
    const y = (5 + 5 * random(1)) * since - 9 * since * since
    if (y < -8) return []
    return [
      {
        mesh: letter.name,
        position: [from + (from * 1.6 + (random(0) - 0.5) * 3) * since, y, (2 + 6 * random(2)) * since],
        rotation: [
          (random(3) - 0.5) * 1400 * since,
          (random(4) - 0.5) * 1400 * since,
          (random(5) - 0.5) * 1400 * since,
        ],
        scale: logo,
        color: letterColors[index] ?? lime,
      },
    ]
  })
  const confetti = whole
    ? []
    : Array.from({ length: 80 }, (_, piece): ReadonlyArray<Space.Thing> => {
        const random = (key: number) => Animation.random(57, piece, key)
        const heading = random(0) * 2 * Math.PI
        const y = 0.6 + (3 + 6 * random(2)) * since - 7 * since * since
        if (y < -6) return []
        return [
          {
            mesh: "confetti",
            position: [Math.cos(heading) * (3 + 6 * random(1)) * 1.4 * since, y, (random(3) - 0.2) * 6 * since],
            rotation: [random(4) * 900 * since, random(5) * 900 * since, random(6) * 360],
            scale: [0.16, 0.03, 0.24],
            color: letterColors[piece % letterColors.length] ?? lime,
          },
        ]
      }).flat()
  const stage: Space.Thing = { mesh: "stage", position: [0, -0.17, 0], scale: [3.4, 0.3, 1.9], color: "#3A2C6E" }
  const project = (point: Space.Vec3) => Space.project(camera, box, point)
  // A tag over a point of the world, with a line down to it from the left or the right.
  const tag = (point: Space.Vec3, text: string, shown: number, side: -1 | 1): ReadonlyArray<Video.Content> => {
    const spot = project(point)
    return spot === undefined || shown <= 0
      ? []
      : [
          h.group.opacity(shown).children(
            h.path
              .geometry({ d: `M ${spot.x} ${spot.y} L ${spot.x + side * 44} ${spot.y - 70}` })
              .style({ stroke: { color: white, width: 4 } }),
            h.label
              .geometry({ x: spot.x + side * 50, y: spot.y - 82 })
              .style({
                fontSize: 28,
                fill: ink,
                family: mono,
                anchor: side === 1 ? "start" : "end",
                box: { fill: white, padding: { x: 14, y: 8 }, radius: 10 },
              })
              .children(text),
          ),
        ]
  }
  const first3d = letters[0]
  const code =
    at < first
      ? "h.pixels.source(Studio.with({ camera, light, things })).geometry(box)"
      : whole
        ? `{ mesh: "o", scale: [1, 1, ${depth.toFixed(1)}] }`
        : "Space.project(camera, box, dot)"
  // A lens flare, as every logo had in 1998.
  const flare = whole ? puffed : 0
  return h.group(
    h.pixels
      .source(
        Sunburst.with({
          turn: at * 0.004 + 0.6 * puffed + 2.4 * swelling + (whole ? 0 : 0.03 * (at - popped)),
          heat: whole ? 0.45 * puffed + 0.55 * swelling : 1 - 0.7 * ease((at - popped) / 24),
        }),
      )
      .geometry(box)
      .style({ resolution: 0.5 }),
    h.pixels
      .source(
        Studio.with({
          camera,
          light: { direction: [-0.45, 0.9, 1.4], ambient: 0.5 },
          samples: 2,
          things: [stage, ...(whole ? standing : flying), ...confetti],
        }),
      )
      .geometry(box),
    ...(flare > 0
      ? [
          h.group
            .blend("screen")
            .opacity(0.8 * flare)
            .children(
              ...[
                [0, 120, solar],
                [0.35, 40, pink],
                [0.62, 70, sky],
                [1.25, 30, lime],
                [1.6, 90, orange],
              ].map(([along = 0, size = 0, color]) =>
                h.ellipse
                  .geometry({
                    cx: mix(330, 960, Number(along)),
                    cy: mix(150, 560, Number(along)),
                    rx: Number(size),
                    ry: Number(size),
                  })
                  .style({
                    fill: {
                      kind: "radial",
                      center: { x: mix(330, 960, Number(along)), y: mix(150, 560, Number(along)) },
                      radius: Number(size),
                      stops: [
                        { offset: 0, color: String(color), opacity: 0.9 },
                        { offset: 1, color: String(color), opacity: 0 },
                      ],
                    },
                  }),
              ),
            ),
        ]
      : []),
    ...(first3d === undefined
      ? []
      : tag(
          [first3d.x * logo, first3d.top * logo + 0.1, 0],
          `${letters.length} × .glb from Blender · ${triangles.toLocaleString("en")} triangles`,
          ease((at - 40) / 8) * (1 - ease((at - first + 4) / 6)),
          1,
        )),
    ...tag([0, 0.42, 0], "dot.glb · survived", ease((at - popped - 36) / 6), -1),
    ...(at >= popped && at < popped + 12
      ? [Burst(h, "POP!", 960, 470, back((at - popped) / 4) * (1 - easeIn((at - popped - 7) / 5)), 10)]
      : []),
    ...Flash(h, at - popped),
    h.label
      .geometry({ x: width / 2, y: 180 })
      .style({
        fontSize: 30,
        fill: white,
        family: mono,
        anchor: "middle",
        opacity: ease((at - 20) / 8),
        box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 18, y: 10 }, radius: 12 },
      })
      .children(code),
    h.label
      .geometry({ x: width / 2, y: 248 })
      .style({
        fontSize: 26,
        fill: lime,
        family: mono,
        anchor: "middle",
        opacity: ease((at - 30) / 8),
        box: { fill: "#1E1A33", stroke: { color: rule, width: 2 }, padding: { x: 16, y: 8 }, radius: 10 },
      })
      .children('Pixels.source("Sunburst", { draw: (canvas, { turn, heat }) => … })'),
    h.label
      .geometry({ x: 90, y: 940 })
      .style({
        fontSize: 30,
        fill: white,
        family: mono,
        box: { fill: tint(night, 0.75), padding: { x: 14, y: 8 }, radius: 8 },
      })
      .children("GPU: ", h.span.style({ fill: red }).children("none")),
  )
}

// 10. Native rendering: a browser, definitely not a browser, tries to get on stage, and gets the hook.
const Render = (h: Video.H, at: number, cue: Moments) => {
  // Everything hangs on the director's "No.": the hook, then the frames, the file and the formats.
  const no = cue("no").start
  const walk = ease((at - 6) / 30)
  const yank = easeIn((at - no - 8) / 18)
  const browserX = mix(2200, 1240, walk) - 2600 * yank
  const bob = at < 36 ? Math.abs(Math.sin(at * 0.6)) * -14 : 0
  const hookTip = at < no ? -600 : mix(-600, browserX - 250, ease((at - no) / 8)) - (at >= no + 8 ? 2600 * yank : 0)
  // The disguise stays where it was when the hook takes the browser, and then falls.
  const dropped = at >= no + 8 ? at - no - 8 : 0
  const stream = Array.from({ length: 24 }, (_, index) => ({ index, flight: ease((at - no - 18 - index * 2) / 14) }))
  const typed = "$ corte render EveryCut.ts -o every-cut.mp4".slice(0, Math.max(0, Math.floor((at - no - 18) * 1.8)))
  const fileIn = back((at - no - 14) / 10)
  const fan = back((at - no - 52) / 12)
  // A hand of cards, pivoting on a point under the MP4.
  const file = (label: string, x: number, y: number, rotation: number, fill: string) =>
    h.group
      .transform({ rotation, origin: { x: 1300, y: 900 } })
      .shadow({ x: 0, y: 12, blur: 16, color: "#000000", opacity: 0.35 })
      .children(
        h.path
          .geometry({
            d: `M ${x} ${y} L ${x + 160} ${y} L ${x + 220} ${y + 60} L ${x + 220} ${y + 280} L ${x} ${y + 280} Z`,
          })
          .style({ fill, stroke: { color: ink, width: 6 } }),
        h.path
          .geometry({ d: `M ${x + 160} ${y} L ${x + 160} ${y + 60} L ${x + 220} ${y + 60}` })
          .style({ stroke: { color: ink, width: 6 } }),
        h.label
          .geometry({ x: x + 110, y: y + 190 })
          .style({ fontSize: 56, fill: ink, anchor: "middle" })
          .children(label),
      )
  return h.group(
    Solid(h, paper),
    h.rect.geometry({ x: 0, y: 820, width, height: 260 }).style({ fill: "#B97A4B" }),
    ...Array.from({ length: 8 }, (_, index) =>
      h.rect.geometry({ x: 0, y: 840 + index * 30, width, height: 3 }).style({ fill: "#8E5A35", opacity: 0.5 }),
    ),
    ...[0, 1].map((side) =>
      h.rect.geometry({ x: side === 0 ? 0 : width - 170, y: 0, width: 170, height: 860 }).style({
        fill: {
          kind: "linear",
          from: { x: 0, y: 0 },
          to: { x: 40, y: 0 },
          stops: [
            { offset: 0, color: "#B0182B" },
            { offset: 1, color: red },
          ],
        },
      }),
    ),
    h.rect.geometry({ x: 770, y: 0, width: 4, height: 110 }).style({ fill: ink }),
    h.rect.geometry({ x: 1146, y: 0, width: 4, height: 110 }).style({ fill: ink }),
    h.group.transform({ rotation: 3 * Math.sin(at / 9), origin: { x: 960, y: 0 } }).children(
      h.label
        .geometry({ x: 960, y: 172 })
        .style({
          fontSize: 52,
          fill: ink,
          anchor: "middle",
          box: { fill: "#FFFFFF", stroke: { color: red, width: 8 }, padding: { x: 30, y: 16 }, radius: 14 },
        })
        .children("NO BROWSERS ALLOWED"),
    ),
    h.group
      .transform({ rotation: -18 * yank, origin: { x: browserX, y: 630 + bob } })
      .children(
        Browser(h, browserX, 470 + bob, {
          legs: true,
          disguise: at < no + 8,
          frown: at >= no,
          look: { x: at < no ? -0.8 : -1, y: at >= no ? 0.6 : 0 },
        }),
      ),
    // The mustache and glasses, left in the air.
    ...(dropped > 0 && dropped < 40
      ? [
          h.group
            .translateBy({ x: 1240 - 2600 * yank * 0.04, y: 470 + 0.9 * dropped * dropped })
            .transform({ rotation: dropped * 6, origin: { x: 0, y: 30 } })
            .children(
              h.ellipse
                .geometry({ cx: -33, cy: 0, rx: 36, ry: 36 })
                .style({ fill: tint(white, 0), stroke: { color: ink, width: 7 } }),
              h.ellipse
                .geometry({ cx: 33, cy: 0, rx: 36, ry: 36 })
                .style({ fill: tint(white, 0), stroke: { color: ink, width: 7 } }),
              h.path
                .geometry({ d: "M -70 52 Q -35 30 0 50 Q 35 30 70 52 Q 40 74 0 60 Q -40 74 -70 52 Z" })
                .style({ fill: "#3B2414" }),
            ),
        ]
      : []),
    ...(at >= no
      ? [
          h.path
            .geometry({
              d: `M ${hookTip - 2400} 530 L ${hookTip} 530 Q ${hookTip + 90} 530 ${hookTip + 90} 610 Q ${hookTip + 90} 690 ${hookTip + 10} 690`,
            })
            .style({ stroke: { color: "#6B3B1F", width: 26, cap: "round" } }),
        ]
      : []),
    ...(at >= no + 52
      ? [
          file("GIF", 1190, 330, 33 * fan, lilac),
          file("WebM", 1190, 330, 22 * fan, solar),
          file("MOV", 1190, 330, 11 * fan, lime),
        ]
      : []),
    ...(at >= no + 14
      ? [
          h.group
            .transform({ scale: fileIn, origin: { x: 1300, y: 470 } })
            .children(file("MP4", 1190, 330, 0, "#FFFFFF")),
        ]
      : []),
    ...stream
      .filter(({ flight }) => flight > 0 && flight < 1)
      .map(({ index, flight }) => {
        const x = mix(-160, 1300, flight)
        const y = mix(300 + (index % 5) * 90, 470, flight) - 180 * bump(flight)
        const size = mix(1, 0.4, flight)
        return h.rect
          .geometry({ x: x - 70 * size, y: y - 40 * size, width: 140 * size, height: 80 * size, radius: 10 * size })
          .style({
            fill: [lime, solar, orange, lilac, pink, sky, white, blue][index % 8] ?? lime,
            stroke: { color: ink, width: 4 },
          })
      }),
    ...(typed === ""
      ? []
      : [
          h.label
            .geometry({ x: 220, y: 700 })
            .style({
              fontSize: 32,
              fill: white,
              family: mono,
              lineHeight: 1.6,
              box: { fill: ink, padding: { x: 26, y: 18 }, radius: 14 },
            })
            .children(
              typed,
              ...(at >= no + 52
                ? [
                    "\n",
                    h.span
                      .style({ fill: lime })
                      .children(`✓ ${video.durationInFrames.toLocaleString("en")} frames · Skia · no browser`),
                  ]
                : []),
            ),
        ]),
  )
}

const bits: Record<Feature, (h: Video.H, at: number, cue: Moments) => Video.Content> = {
  frames: Frames,
  text: Text,
  effects: Effects,
  motion: Motion,
  media: Media,
  sound: SoundEffects,
  voices: Voices,
  layers: Layers,
  space: ThreeD,
  render: Render,
}
const light: Record<Feature, boolean> = {
  frames: false,
  text: true,
  effects: false,
  motion: true,
  media: false,
  sound: true,
  voices: false,
  layers: false,
  space: false,
  render: true,
}

// The director's place in every cut, once he gets there: the right of the frame, in the light.
const home = { x: 1110, y: 220, size: 780 }

/** The capybara, in the pose of one cut. */
const Capybara = (h: Video.H, cut: Cut, x: number, y: number, size = home.size, opacity = 1) =>
  h.group.opacity(opacity).children(h.image.source(pose(cut)).geometry({ x, y, width: size, height: size }))

/** What "corte" means this time: the definition and its number, in the dark where the director shines. */
const Card = (h: Video.H, index: number, age: number, neon = false) => {
  // In a power cut, the words flicker on like a neon tube.
  const flicker = neon ? ([0, 1, 0, 1, 1, 0, 1][Math.floor(age / 2)] ?? 1) : 1
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: 1500, y: 600 },
        radius: 1300,
        radiusY: 900,
        stops: [
          { offset: 0, color: neon ? "#17121F" : "#2C1B45" },
          { offset: 1, color: neon ? "#000000" : night },
        ],
      },
    }),
    h.group
      .transform({ scale: mix(1.06, 1, ease(age / 8)), origin: { x: 600, y: 540 } })
      .opacity(flicker)
      .children(
        h.label
          .geometry({ x: 150, y: 290 })
          .style({ fontSize: 36, fill: lime, family: mono, letterSpacing: 4, opacity: 0.9 })
          .children("CORTE  /ˈkor.te/  n."),
        h.label
          .geometry({ x: 150, y: 520 })
          .style({ fontSize: 210, fill: red })
          .children(`${index + 1}.`),
        h.label
          .geometry({ x: 150, y: 660 })
          .style({ fontSize: 104, fill: white, maxWidth: 860, lineHeight: 1.05 })
          .children(segments[index]?.definition ?? ""),
        ...Array.from({ length: segments.length }, (_, dot) => {
          const size = dot === index ? 16 * back(age / 6) : 16
          return h.ellipse
            .geometry({ cx: 166 + dot * 56, cy: 930, rx: size, ry: size })
            .style({
              fill: dot <= index ? red : tint(white, 0),
              stroke: { color: dot <= index ? red : muted, width: 4 },
            })
        }),
      ),
  )
}

/** The picture of a feature as it was cut: black and white, a little darker. */
const Frozen = (h: Video.H, picture: Video.Content, amount: number) =>
  h.group
    .grayscale(amount)
    .brightness(1 - 0.25 * amount)
    .children(picture)

const Flash = (h: Video.H, age: number): ReadonlyArray<Video.Content> =>
  age >= 0 && age < 4
    ? [h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#FFFFFF", opacity: 0.6 * (1 - age / 4) })]
    : []

/** A comic-book burst: a jagged star with a word in it. */
const Burst = (h: Video.H, text: string, x: number, y: number, scale: number, rotation: number) => {
  const points = Array.from({ length: 26 }, (_, point) => {
    const angle = (point / 26) * 2 * Math.PI
    const reach = point % 2 === 0 ? 1 : 0.7
    return `${x + Math.cos(angle) * 390 * reach} ${y + Math.sin(angle) * 230 * reach}`
  })
  return h.group
    .transform({ scale, rotation, origin: { x, y } })
    .shadow({ x: 0, y: 14, blur: 16, color: "#000000", opacity: 0.5 })
    .children(
      h.path.geometry({ d: `M ${points.join(" L ")} Z` }).style({ fill: red, stroke: { color: ink, width: 10 } }),
      // As big as fits inside the points: a long word gets smaller letters.
      h.label
        .geometry({ x, y: y + 0.34 * Math.min(190, 860 / text.length) })
        .style({ fontSize: Math.min(190, 860 / text.length), fill: white, anchor: "middle" })
        .children(text),
    )
}

type CutDrawing = (h: Video.H, age: number, picture: Video.Content, index: number) => Video.Content
const cardAt = (index: number) => segments[index]?.cut.card ?? 0

// 1. The end of a take: the director storms in and yells it through his megaphone.
const Take: CutDrawing = (h, age, picture, index) => {
  const arrive = back(age / 7)
  const yell = age < 18 ? Math.sin(age * 3.1) * 8 * (1 - age / 18) : 0
  return h.group(
    age >= cardAt(index) ? Card(h, index, age - cardAt(index)) : Frozen(h, picture, ease((age - 4) / 4)),
    ...(age >= 4 && age < cardAt(index) + 8
      ? [Burst(h, "CUT!", 640, 470, back((age - 4) / 6) * (1 - easeIn((age - cardAt(index)) / 8)), -8)]
      : []),
    Capybara(h, "take", home.x + 900 * (1 - arrive) + yell, home.y),
    ...Flash(h, age - 4),
  )
}

// 2. A snip: he runs the dotted line with his scissors, and the halves fall away.
const Snip: CutDrawing = (h, age, picture, index) => {
  const size = 600
  const tip = mix(-300, 2500, ease((age - 2) / 18))
  const hop = Math.abs(Math.sin(age * 0.9)) * 16
  const fall = easeIn((age - 19) / 10)
  const half = (top: boolean) =>
    h.group
      .translateBy({ x: 0, y: (top ? -700 : 900) * fall })
      .transform({ rotation: (top ? -4 : 7) * fall, origin: { x: top ? 0 : width, y: 540 } })
      .children(
        h.group
          .clip({
            d: top ? "M -10 -10 L 1930 -10 L 1930 540 L -10 540 Z" : "M -10 540 L 1930 540 L 1930 1090 L -10 1090 Z",
          })
          .children(picture),
      )
  return h.group(
    ...(age >= cardAt(index) ? [Card(h, index, age - cardAt(index))] : []),
    half(true),
    half(false),
    ...(age < 20
      ? [
          h.path
            .geometry({ d: `M ${Math.max(0, tip)} 540 L 1920 540` })
            .style({ stroke: { color: "#FFFFFF", width: 10 } }),
          h.path
            .geometry({ d: `M ${Math.max(0, tip)} 540 L 1920 540` })
            .style({ stroke: { color: ink, width: 5, dash: [28, 18] } }),
          h.rect.geometry({ x: 0, y: 537, width: Math.max(0, tip), height: 6 }).style({ fill: red }),
          // In the picture, the blades' tips are at 96% across and 40% down.
          Capybara(h, "snip", tip - 0.96 * size, 540 - 0.4 * size - hop, size),
        ]
      : []),
    ...(age >= cardAt(index) + 2
      ? [Capybara(h, "snip", home.x + 900 * (1 - back((age - cardAt(index) - 2) / 8)), home.y)]
      : []),
  )
}

// 3. ⌘X: he comes up at the keyboard and cuts the lot to the clipboard.
const Keycap = (h: Video.H, x: number, label: string, pressed: boolean, shown: number) =>
  h.group
    .opacity(shown)
    .translateBy({ x, y: pressed ? 412 : 400 })
    .children(
      h.rect.geometry({ x: 0, y: pressed ? 4 : 16, width: 200, height: 200, radius: 32 }).style({ fill: "#BDB6A6" }),
      h.rect
        .geometry({ x: 0, y: 0, width: 200, height: 200, radius: 32 })
        .style({ fill: "#FFFFFF", stroke: { color: ink, width: 5 } }),
      h.label.geometry({ x: 100, y: 138 }).style({ fontSize: 110, fill: ink, anchor: "middle" }).children(label),
    )

const Clipboard: CutDrawing = (h, age, picture, index) => {
  const selected = ease(age / 7)
  const gone = easeIn((age - 16) / 6)
  const board = back((age - 12) / 8)
  const slam = (age >= 10 && age < 13) || (age >= 14 && age < 17) ? 22 : 0
  return h.group(
    age >= cardAt(index) ? Card(h, index, age - cardAt(index)) : Solid(h, night),
    ...(gone < 1
      ? [
          h.group
            .transform({ scale: 1 - gone, origin: { x: 1800, y: 110 } })
            .opacity(1 - gone * 0.5)
            .children(
              picture,
              h.rect
                .geometry({ x: 0, y: 0, width: width * selected, height: height * Math.min(1, selected * 1.4) })
                .style({ fill: tint(blue, 0.38) }),
            ),
        ]
      : []),
    ...(age >= 8 && age < 22
      ? [Keycap(h, 420, "⌘", age >= 10, ease((age - 8) / 3)), Keycap(h, 690, "X", age >= 14, ease((age - 11) / 3))]
      : []),
    ...(age >= 12 && age < cardAt(index) + 4
      ? [
          h.group
            .transform({ scale: board + 0.15 * bump((age - 20) / 4), origin: { x: 1800, y: 110 } })
            .children(
              h.rect
                .geometry({ x: 1740, y: 40, width: 120, height: 150, radius: 14 })
                .style({ fill: "#B97A4B", stroke: { color: ink, width: 5 } }),
              h.rect.geometry({ x: 1756, y: 70, width: 88, height: 104, radius: 6 }).style({ fill: "#FFFFFF" }),
              h.rect
                .geometry({ x: 1772, y: 26, width: 56, height: 30, radius: 8 })
                .style({ fill: muted, stroke: { color: ink, width: 4 } }),
            ),
        ]
      : []),
    Capybara(h, "clipboard", home.x, home.y + 900 * (1 - spring(age, 2, 12)) + slam),
  )
}

// 4. A clean slash: he crosses the frame in four frames, and only then does the picture fall apart.
const Slash: CutDrawing = (h, age, picture, index) => {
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
    ...(age >= cardAt(index) ? [Card(h, index, age - cardAt(index))] : []),
    h.group
      .translateBy({ x: -across.x * 1500 * part, y: -across.y * 1500 * part })
      .children(h.group.clip({ d: `M ${from.x} ${from.y} L ${to.x} ${to.y} L 2020 1180 Z` }).children(picture)),
    h.group
      .translateBy({ x: along.x * 90 * slip + across.x * 1500 * part, y: along.y * 90 * slip + across.y * 1500 * part })
      .transform({ rotation: -5 * part, origin: { x: 0, y: 0 } })
      .children(h.group.clip({ d: `M ${from.x} ${from.y} L ${to.x} ${to.y} L -100 -100 Z` }).children(picture)),
    ...(age < 9
      ? [
          h.group
            .blend("screen")
            .opacity(1 - clamp((age - 4) / 5))
            .shadow({ x: 0, y: 0, blur: 18, color: "#FFFFFF", opacity: 0.9 })
            .children(
              h.path
                .geometry({ d: `M ${from.x} ${from.y} L ${mix(from.x, to.x, drawn)} ${mix(from.y, to.y, drawn)}` })
                .style({ stroke: { color: "#FFFFFF", width: 14, cap: "round" } }),
            ),
        ]
      : []),
    // Too fast to see: two ghosts trail him across.
    ...(age < 4
      ? [0.3, 0.15].map((opacity, ghost) => Capybara(h, "slash", x - 300 * (ghost + 1), home.y, home.size, opacity))
      : []),
    Capybara(h, "slash", x, home.y),
  )
}

// 5. A power cut: the lights flicker and go, and he's left holding a candle.
const Blackout: CutDrawing = (h, age, picture, index) => {
  if (age >= cardAt(index)) {
    const lit = ease((age - cardAt(index) - 6) / 8)
    return h.group(Card(h, index, age - cardAt(index), true), Capybara(h, "blackout", home.x, home.y, home.size, lit))
  }
  const darkness = [0, 0.92, 0, 0, 0.75, 0, 0.96, 0.4, 0, 0.97, 0.2, 0.95, 0.98, 1][age] ?? 1
  return h.group(
    Frozen(h, picture, age / 12),
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#000000", opacity: darkness }),
  )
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

const Butcher: CutDrawing = (h, age, picture, index) => {
  const swung = chops.filter((at) => age >= at).length
  const chopping = chops.some((at) => age >= at && age < at + 3)
  return h.group(
    ...(age >= cardAt(index) ? [Card(h, index, age - cardAt(index))] : []),
    ...regions.map((region, piece) => {
      const apart = ease((age - 17) / 5)
      const drop = easeIn((age - 19 - piece) / 12)
      const dx = (region.at.x - 960) / 960
      const dy = (region.at.y - 540) / 540
      return h.group
        .translateBy({ x: dx * 50 * apart, y: dy * 40 * apart + 1300 * drop })
        .transform({ rotation: (piece % 2 === 0 ? -1 : 1) * 14 * drop, origin: region.at })
        .children(h.group.clip({ d: region.d }).children(picture))
    }),
    // Each chop marks two of the six cuts.
    ...(age < 18
      ? regions.slice(0, swung * 2).flatMap((region, piece) => [
          h.path.geometry({ d: region.d }).style({ stroke: { color: "#FFFFFF", width: 6, dash: [22, 14] } }),
          h.group
            .transform({ scale: back((age - (chops[Math.floor(piece / 2)] ?? 0)) / 5), origin: region.at })
            .children(
              h.label
                .geometry({ x: region.at.x, y: region.at.y })
                .style({
                  fontSize: 30,
                  fill: white,
                  family: mono,
                  anchor: "middle",
                  box: { fill: ink, padding: { x: 14, y: 8 }, radius: 10 },
                })
                .children(region.name),
            ),
        ])
      : []),
    Capybara(h, "butcher", home.x + 800 * (1 - back(age / 6)), home.y + (chopping ? 28 : 0)),
  )
}

// 7. A price cut: he tags the price with his labeler, and it was free all along.
const Price: CutDrawing = (h, age, picture, index) => {
  const swing =
    age < 14 ? 30 * Math.cos(age * 0.55) * Math.exp(-age * 0.13) * (1 - ease(age / 30)) : 2 * Math.sin(age / 3)
  const drop = ease(age / 6)
  const struck = ease((age - 12) / 3)
  const tagged = back((age - 15) / 6)
  const recoil = (age >= 12 && age < 14) || (age >= 15 && age < 17) ? 18 : 0
  return h.group(
    age >= cardAt(index) ? Card(h, index, age - cardAt(index)) : Frozen(h, picture, 0.6),
    ...(age < cardAt(index)
      ? [
          h.group
            .translateBy({ x: -300, y: mix(-700, 0, drop) })
            .transform({ rotation: swing, origin: { x: 960, y: -40 } })
            .children(
              h.rect.geometry({ x: 957, y: -40, width: 6, height: 380 }).style({ fill: ink }),
              h.group
                .shadow({ x: 0, y: 16, blur: 18, color: "#000000", opacity: 0.4 })
                .children(
                  h.path
                    .geometry({ d: "M 700 400 L 1220 400 L 1300 540 L 1220 680 L 700 680 Z" })
                    .style({ fill: "#FFFFFF", stroke: { color: ink, width: 8 } }),
                ),
              h.ellipse
                .geometry({ cx: 1210, cy: 540, rx: 18, ry: 18 })
                .style({ fill: tint(white, 0), stroke: { color: ink, width: 6 } }),
              h.label
                .geometry({ x: 940, y: 590 })
                .style({ fontSize: 140, fill: ink, anchor: "middle" })
                .children("$99.99"),
              ...(struck > 0
                ? [
                    h.path
                      .geometry({ d: `M 700 600 L ${mix(700, 1190, struck)} ${mix(600, 470, struck)}` })
                      .style({ stroke: { color: red, width: 20, cap: "round" } }),
                  ]
                : []),
              ...(tagged > 0
                ? [
                    h.group.transform({ scale: tagged, rotation: -10, origin: { x: 1000, y: 700 } }).children(
                      h.label
                        .geometry({ x: 1000, y: 760 })
                        .style({
                          fontSize: 96,
                          fill: ink,
                          anchor: "middle",
                          box: { fill: lime, stroke: { color: ink, width: 6 }, padding: { x: 26, y: 4 }, radius: 16 },
                        })
                        .children("$0 · MIT"),
                    ),
                  ]
                : []),
            ),
        ]
      : []),
    Capybara(h, "price", home.x + recoil, home.y + 900 * (1 - spring(age, 0, 12))),
  )
}

/** A rubber stamp slammed onto the frame. */
const Stamp = (h: Video.H, text: string, x: number, age: number) => {
  const slam = 1 + 1.6 * (1 - easeIn(age / 6))
  return h.group
    .translateBy({ x, y: 500 })
    .transform({ rotation: -8, scale: slam })
    .shadow({ x: 0, y: 10, blur: 12, color: "#000000", opacity: 0.5 })
    .opacity(clamp(age / 2))
    .children(
      h.label
        .geometry({ x: 0, y: 60 })
        .style({
          fontSize: 150,
          fill: red,
          anchor: "middle",
          letterSpacing: 4,
          box: { fill: tint(red, 0.16), stroke: { color: red, width: 12 }, padding: { x: 40, y: 14 }, radius: 22 },
        })
        .children(text),
    )
}

/** A court's seal, its name around the rim: text along a curve, above and below. */
const Seal = (h: Video.H, x: number, y: number, age: number) =>
  h.group
    .translateBy({ x, y })
    .transform({ rotation: -14, scale: 1 + 1.4 * (1 - easeIn(age / 5)) })
    .opacity(clamp(age / 2))
    .children(
      h.ellipse
        .geometry({ cx: 0, cy: 0, rx: 170, ry: 170 })
        .style({ fill: tint(red, 0.12), stroke: { color: red, width: 10 } }),
      h.ellipse
        .geometry({ cx: 0, cy: 0, rx: 110, ry: 110 })
        .style({ fill: tint(red, 0), stroke: { color: red, width: 5 } }),
      h.label
        .geometry({ x: 0, y: 0, path: { d: "M -126 0 A 126 126 0 0 1 126 0", offset: 0.5 } })
        .style({ fontSize: 30, fill: red, family: mono, anchor: "middle", letterSpacing: 3 })
        .children("SUPREMA CORTE"),
      h.label
        .geometry({ x: 0, y: 0, path: { d: "M -150 0 A 150 150 0 0 0 150 0", offset: 0.5 } })
        .style({ fontSize: 30, fill: red, family: mono, anchor: "middle", letterSpacing: 3 })
        .children("· ORDER · ORDER ·"),
      h.label.geometry({ x: 0, y: 44 }).style({ fontSize: 120, fill: red, anchor: "middle" }).children("§"),
    )

// 8. A court of law: the judge calls for order, twice, and the second time the picture goes off
// like an old television, to a line, to a dot, to nothing.
const Court: CutDrawing = (h, age, picture, index) => {
  const [first, second] = [8, 17]
  const hit = (at: number) => (age >= at ? Math.exp(-(age - at) / 3) : 0)
  const knock = Math.max(hit(first), hit(second))
  const fold = easeIn((age - second - 1) / 5)
  const squeeze = easeIn((age - second - 6) / 4)
  const dot = 1 - clamp((age - second - 10) / 5)
  return h.group(
    age >= cardAt(index) ? Card(h, index, age - cardAt(index)) : Solid(h, "#000000"),
    ...(age >= cardAt(index) + 4 ? [Seal(h, 880, 330, age - cardAt(index) - 4)] : []),
    ...(age < second + 10
      ? [
          h.group
            .translateBy({
              x: 22 * knock * Animation.noise(age * 1.9, 11),
              y: 22 * knock * Animation.noise(age * 1.9, 12),
            })
            .transform({
              scaleX: mix(1 + 0.05 * hit(first), 0.004, squeeze),
              scaleY: mix(1 - 0.12 * hit(first), 0.006, fold),
              origin: { x: 960, y: 540 },
            })
            .children(
              Frozen(h, picture, ease(age / 6)),
              h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#FFFFFF", opacity: 0.9 * fold }),
            ),
        ]
      : []),
    ...(age >= second + 10 && dot > 0
      ? [h.ellipse.geometry({ cx: 960, cy: 540, rx: 9 * dot, ry: 9 * dot }).style({ fill: "#FFFFFF" })]
      : []),
    ...(age >= first && age < second + 2 ? [Burst(h, "ORDER!", 620, 470, 0.85 * back((age - first) / 6), -8)] : []),
    Capybara(h, "court", home.x, home.y + 900 * (1 - spring(age, 0, 12)) + 26 * knock),
  )
}

// 9. A sudden stop in a tango: he steps in, leads the picture into a dip, and holds it there.
const Tango: CutDrawing = (h, age, picture, index) => {
  const step = back(age / 7)
  const dip = back((age - 10) / 5)
  const x = home.x + 900 * (1 - step)
  return h.group(
    age >= cardAt(index) ? Card(h, index, age - cardAt(index)) : Solid(h, "#000000"),
    ...(age < cardAt(index)
      ? [
          h.group
            .transform({
              rotation: -5 * ease(age / 10) - 13 * dip,
              scale: 1 - 0.05 * ease(age / 10) - 0.12 * dip,
              origin: { x: 140, y: 1020 },
            })
            .children(Frozen(h, picture, ease(age / 6))),
          // The dip lands in the dark, under one light.
          h.rect.geometry({ x: 0, y: 0, width, height }).style({
            opacity: clamp((age - 10) / 2),
            fill: {
              kind: "radial",
              center: { x: 1150, y: 520 },
              radius: 1150,
              radiusY: 820,
              stops: [
                { offset: 0.4, color: "#000000", opacity: 0 },
                { offset: 1, color: "#000000", opacity: 0.88 },
              ],
            },
          }),
        ]
      : []),
    // He leads with his right arm, toward the picture.
    h.group.transform({ scaleX: -1, origin: { x: x + home.size / 2, y: 0 } }).children(Capybara(h, "tango", x, home.y)),
  )
}

// 10. ¡Corten!: what the director yells, in his own language at last.
const Corten: CutDrawing = (h, age, picture) =>
  h.group(
    Frozen(h, picture, 1),
    Capybara(h, "corten", 1000, 160 + 900 * (1 - back(age / 8)), 880),
    ...(age >= 2 ? [Stamp(h, "¡CORTEN!", 620, age - 2)] : []),
  )

const cuts: Record<Cut, CutDrawing> = {
  take: Take,
  snip: Snip,
  clipboard: Clipboard,
  slash: Slash,
  blackout: Blackout,
  butcher: Butcher,
  price: Price,
  court: Court,
  tango: Tango,
  corten: Corten,
}

/** A feature at a frame of its segment, keeping time with its cues: playing, or being cut. */
export const SegmentPicture = (h: Video.H, frame: number, index: number, cues: Audio.Cues) => {
  const segment = segments[index]
  if (segment === undefined) return h.group()
  const draw = bits[segment.feature]
  const cue: Moments = (name) => cues[name] ?? { start: 0, end: 0 }
  if (frame < segment.bit) return h.group(draw(h, frame, cue), Hud(h, index, light[segment.feature], frame))
  return cuts[segment.cut.kind](h, frame - segment.bit, draw(h, segment.bit, cue), index)
}

// The storm: the director sets `cuts` to Infinity, and the film obeys.

/** A number in [0, 1), the same for the same numbers on every render: the storm's dice. */
const dice = (seed: number, ...keys: ReadonlyArray<number>) => Animation.random(seed, ...keys)

const stormColors = [lime, solar, orange, lilac, pink, sky, red, violet]

/** The count on the storm's counter: eight, doubling faster and faster, then infinity. */
const counted = (progress: number) =>
  progress >= 0.9 ? "∞" : Math.round(8 * 2 ** (progress * progress * 40)).toLocaleString("en")

const Typing = (h: Video.H, at: number) => {
  const hot = at >= storm.typed
  const value = hot ? "Infinity".slice(0, Math.max(1, Math.ceil((at - storm.typed + 1) / 3))) : "8"
  const keystroke = hot && at < storm.typed + 24 && (at - storm.typed) % 3 === 0
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: 1500, y: 600 },
        radius: 1300,
        radiusY: 900,
        stops: [
          { offset: 0, color: "#2C1B45" },
          { offset: 1, color: night },
        ],
      },
    }),
    h.label.geometry({ x: 150, y: 330 }).style({ fontSize: 40, fill: muted, family: mono }).children("// every-cut.ts"),
    h.label
      .geometry({ x: 150, y: 500 })
      .style({ fontSize: 150, fill: white, family: mono })
      .children(
        h.span.style({ fill: lilac }).children("cuts"),
        ": ",
        h.span.style({ fill: hot ? orange : solar }).children(value),
        ...(Math.floor(at / 6) % 2 === 0 ? [h.span.style({ fill: lime }).children("▌")] : []),
      ),
    Capybara(h, "clipboard", home.x, home.y + (keystroke ? 22 : 0)),
  )
}

/** One shot of the storm at full size: a feature at some moment, or the director slamming in. */
const StormShot = (h: Video.H, cut: number) => {
  if (cut % 2 === 0) {
    const index = Math.floor(dice(cut, 1) * segments.length)
    return SegmentPicture(h, 24 + Math.floor(dice(cut, 2) * ((segments[index]?.bit ?? 48) - 30)), index, {})
  }
  const cutKind = poses[Math.floor(dice(cut, 3) * poses.length)] ?? "take"
  return h.group(
    Solid(h, stormColors[Math.floor(dice(cut, 4) * stormColors.length)] ?? red),
    h.group
      .transform({ rotation: (dice(cut, 5) - 0.5) * 30, origin: { x: 960, y: 540 } })
      .children(Capybara(h, cutKind, 510, 90, 900)),
  )
}

/** The frame split in `grid` by `grid` pieces, a capybara on a color in every one. */
const StormTiles = (h: Video.H, grid: number, cut: number) => {
  const [tileWidth, tileHeight] = [width / grid, height / grid]
  return h.group(
    ...Array.from({ length: grid * grid }, (_, tile) => {
      const [column, row] = [tile % grid, Math.floor(tile / grid)]
      const [x, y] = [column * tileWidth, row * tileHeight]
      const size = tileHeight * 1.1
      return h.group
        .clip({ x, y, width: tileWidth, height: tileHeight })
        .children(
          h.rect
            .geometry({ x, y, width: tileWidth, height: tileHeight })
            .style({ fill: stormColors[Math.floor(dice(cut, tile, 6) * stormColors.length)] ?? red }),
          h.group
            .transform({
              rotation: (dice(cut, tile, 7) - 0.5) * 40,
              origin: { x: x + tileWidth / 2, y: y + tileHeight / 2 },
            })
            .children(
              Capybara(
                h,
                poses[Math.floor(dice(cut, tile, 8) * poses.length)] ?? "take",
                x + tileWidth / 2 - size / 2,
                y - size * 0.02,
                size,
              ),
            ),
        )
    }),
    ...Array.from({ length: grid - 1 }, (_, line) =>
      h.group(
        h.rect.geometry({ x: (line + 1) * tileWidth - 2, y: 0, width: 4, height }).style({ fill: "#FFFFFF" }),
        h.rect.geometry({ x: 0, y: (line + 1) * tileHeight - 2, width, height: 4 }).style({ fill: "#FFFFFF" }),
      ),
    ),
  )
}

/** The storm up to its last cut: cuts ever closer, the frame split ever finer, and the counter. */
const CutStorm = (h: Video.H, at: number) => {
  const progress = clamp((at - storm.infinity) / (storm.burst - storm.infinity))
  const cut = stormCuts.filter((frame) => frame <= at).length - 1
  const age = at - (stormCuts[cut] ?? at)
  const grid = [1, 1, 1, 1, 2, 2, 3, 4, 6, 8, 12, 12][Math.floor(progress * 11.99)] ?? 12
  const flicker = age < 3 ? 1 - age / 3 : 0
  // Every cut lands with a mark of one of the eight kinds: a slash, a flash, a selection, a dotted line.
  const mark = Math.floor(dice(cut, 9) * 4)
  const shake = 12 * progress
  return h.group(
    h.group
      .translateBy({ x: Math.sin(at * 2.9) * shake, y: Math.cos(at * 3.7) * shake })
      .children(grid === 1 ? StormShot(h, cut) : StormTiles(h, grid, cut)),
    ...(flicker > 0
      ? [
          mark === 0
            ? h.group
                .blend("screen")
                .opacity(flicker)
                .children(
                  h.path
                    .geometry({ d: `M ${-100} ${1180 - dice(cut, 10) * 400} L 2020 ${dice(cut, 11) * 400 - 100}` })
                    .style({ stroke: { color: "#FFFFFF", width: 16, cap: "round" } }),
                )
            : mark === 1
              ? h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: tint(red, 0.45 * flicker) })
              : mark === 2
                ? h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: tint(blue, 0.4 * flicker) })
                : h.path
                    .geometry({ d: `M 0 ${200 + dice(cut, 12) * 680} L 1920 ${200 + dice(cut, 12) * 680}` })
                    .style({ stroke: { color: "#FFFFFF", width: 6, dash: [28, 18] }, opacity: flicker }),
        ]
      : []),
    h.group.translateBy({ x: Math.sin(at * 5.1) * 4 * progress, y: 0 }).children(
      h.label
        .geometry({ x: 70, y: 150 })
        .style({ fontSize: 104, fill: white, box: { fill: tint(night, 0.85), padding: { x: 26, y: 12 }, radius: 18 } })
        .children(h.span.style({ fontSize: 34, fill: lime, family: mono }).children("CUTS  "), counted(progress)),
    ),
  )
}

/** The storm: `cuts: Infinity` typed in, the film obeying, one cut that outgrows the frame, then nothing. */
export const StormPicture = (h: Video.H, at: number) => {
  if (at >= storm.black) {
    return h.group(
      Solid(h, "#000000"),
      ...(at >= storm.black + 12
        ? [
            h.label
              .geometry({ x: width / 2, y: 570 })
              .style({ fontSize: 90, fill: red, anchor: "middle", opacity: ease((at - storm.black - 12) / 6) })
              .children("∞"),
          ]
        : []),
    )
  }
  if (at < storm.infinity) return Typing(h, at)
  const frenzy = CutStorm(h, Math.min(at, storm.burst))
  if (at < storm.burst) return frenzy
  // One cut that won't stop growing, until it is all there is.
  const blow = clamp((at - storm.burst) / (storm.black - storm.burst - 3))
  const shake = 24 * blow
  return h.group(
    h.group.translateBy({ x: Math.sin(at * 2.7) * shake, y: Math.cos(at * 3.3) * shake }).children(frenzy),
    Burst(h, "CUT!", 960, 540, 0.8 * 40 ** (blow * blow), -8 + 24 * blow),
    ...(at >= storm.black - 3 ? [Solid(h, "#FFFFFF")] : []),
  )
}

/** The cold open: a dictionary entry, and the director calling the first take. */
export const IntroPicture = (h: Video.H, frame: number) => {
  const definition = "1. a cut.".slice(0, Math.max(0, Math.floor((frame - 30) / 2.5)))
  const rise = ease((frame - 96) / 12)
  const arm = frame < intro.clap ? -28 * (1 - easeIn((frame - intro.clap + 4) / 4)) : 0
  const stripes = (y: number) =>
    h.group
      .clip({ x: 0, y, width: 760, height: 60 })
      .children(
        h.rect.geometry({ x: 0, y, width: 760, height: 60 }).style({ fill: white }),
        ...Array.from({ length: 11 }, (_, stripe) =>
          h.path
            .geometry({
              d: `M ${stripe * 80 - 60} ${y} L ${stripe * 80 - 20} ${y} L ${stripe * 80 + 20} ${y + 60} L ${stripe * 80 - 20} ${y + 60} Z`,
            })
            .style({ fill: ink }),
        ),
      )
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: 1500, y: 600 },
        radius: 1300,
        radiusY: 900,
        stops: [
          { offset: 0, color: "#2C1B45" },
          { offset: 1, color: night },
        ],
      },
    }),
    h.group
      .transform({ scale: mix(1.15, 1, back((frame - 4) / 10)), origin: { x: 160, y: 470 } })
      .opacity(ease((frame - 4) / 6))
      .children(
        h.label
          .geometry({ x: 160, y: 470 })
          .style({ fontSize: 280, fill: white })
          .children("corte", h.span.style({ fill: red }).children(".")),
      ),
    h.label
      .geometry({ x: 172, y: 572 })
      .style({ fontSize: 44, fill: muted, family: mono, opacity: ease((frame - 14) / 8) })
      .children("/ˈkor.te/  ·  noun  ·  Spanish"),
    h.label.geometry({ x: 168, y: 730 }).style({ fontSize: 110, fill: white }).children(definition),
    Capybara(h, "take", home.x + 1000 * (1 - back((frame - 66) / 10)), home.y),
    ...(frame >= 96
      ? [
          h.group
            .translateBy({ x: 200, y: mix(1200, 600, rise) })
            .shadow({ x: 0, y: 20, blur: 20, color: "#000000", opacity: 0.5 })
            .children(
              stripes(-62),
              h.group.transform({ rotation: arm, origin: { x: 0, y: -64 } }).children(stripes(-126)),
              h.rect.geometry({ x: 0, y: 0, width: 760, height: 360, radius: 10 }).style({ fill: "#1A1826" }),
              h.label
                .geometry({ x: 30, y: 110 })
                .style({ fontSize: 84, fill: white })
                .children("every cut", h.span.style({ fill: lime }).children(".")),
              h.label
                .geometry({ x: 30, y: 230 })
                .style({ fontSize: 44, fill: muted, family: mono })
                .children("FEATURE REEL  ·  TAKE 1"),
              h.label
                .geometry({ x: 30, y: 320 })
                .style({ fontSize: 30, fill: muted, family: mono })
                .children("DIRECTOR: CAPYBARA"),
            ),
        ]
      : []),
    ...Flash(h, frame - intro.clap),
  )
}

/** The dictionary, complete: every cut in the film, and the last one is this library. */
export const FinalePicture = (h: Video.H, frame: number) =>
  h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: 1440, y: 560 },
        radius: 1300,
        radiusY: 900,
        stops: [
          { offset: 0, color: "#2C1B45" },
          { offset: 1, color: night },
        ],
      },
    }),
    h.label
      .geometry({ x: 150, y: 220 })
      .style({ fontSize: 150, fill: white })
      .children("corte", h.span.style({ fill: red }).children(".")),
    h.label
      .geometry({ x: 158, y: 290 })
      .style({ fontSize: 34, fill: muted, family: mono })
      .children("/ˈkor.te/  ·  noun  ·  Spanish"),
    ...segments.map((segment, index) => {
      const shown = ease((frame - 8 - index * 5) / 8)
      const last = index === segments.length - 1
      return h.group.opacity(shown).children(
        h.label
          .geometry({ x: 150 + 40 * (1 - shown), y: 348 + index * 47 })
          .style({
            fontSize: 35,
            fill: last ? ink : white,
            ...(last ? { box: { fill: lime, padding: { x: 14, y: 6 }, radius: 10 } } : {}),
          })
          .children(h.span.style({ fill: red }).children(`${index + 1}. `), segment.definition),
      )
    }),
    h.group.opacity(ease((frame - 8 - segments.length * 5) / 8)).children(
      h.label
        .geometry({ x: 150, y: 348 + segments.length * 47 })
        .style({ fontSize: 35, fill: muted })
        .children(h.span.style({ fill: red }).children("∞. "), "all of them, at once."),
    ),
    h.label
      .geometry({ x: 1440, y: 920 })
      .style({
        fontSize: 22,
        fill: muted,
        family: mono,
        anchor: "middle",
        opacity: ease((frame - 60) / 10),
        maxWidth: 720,
        lineHeight: 1.4,
      })
      .children(
        "Every voice in this film is AI, made on a laptop with Speech.say: Kokoro, Kitten TTS and Supertonic 3.",
      ),
    h.group
      .transform({ scale: back((frame - 4) / 10), origin: { x: 1440, y: 900 } })
      .children(Capybara(h, "corten", 1060, 120, 760)),
    h.group.opacity(ease((frame - 40) / 8)).children(
      h.label
        .geometry({ x: 150, y: 930 })
        .style({ fontSize: 44, fill: ink, family: mono, box: { fill: lime, padding: { x: 30, y: 14 }, radius: 999 } })
        .children(h.span.style({ fill: violet }).children("$ "), "bun add corte"),
    ),
  )

const Segment = Video.view({
  name: "Segment",
  props: Schema.Struct({ index: Schema.Int, cues: Audio.Cues }),
  reads: { time: Video.Time },
  view: (h, { index, cues }) => SegmentPicture(h, h.reads.time.frame, index, cues),
})

const Intro = Video.view({
  name: "Intro",
  reads: { time: Video.Time },
  view: (h) => IntroPicture(h, h.reads.time.frame),
})

const Storm = Video.view({
  name: "Storm",
  reads: { time: Video.Time },
  view: (h) => StormPicture(h, h.reads.time.frame),
})

const Finale = Video.view({
  name: "Finale",
  reads: { time: Video.Time },
  view: (h) => FinalePicture(h, h.reads.time.frame),
})

/** Who says what, by the color of the tag before their line. */
export const speakerColor = new Map<string, string>([
  ["NARRATOR", lilac],
  ["DIRECTOR", orange],
  ["BALL", lime],
  ["TEXT", solar],
  ["DUCK", solar],
  ["ANNOUNCER", pink],
  ["KITTEN", lime],
  ["KOKORO", lilac],
  ["SUPERTONIC", sky],
  ["PIXEL", gameBoy[3]],
  ["BROWSER", white],
])

// Who says what, subtitled once over the whole picture.
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) => {
    const speaker = caption.speaker ?? ""
    return h.group
      .transform({ scale: mix(0.86, 1, back(caption.age / 7)), origin: { x: width / 2, y: 1000 } })
      .children(
        h.label
          .geometry({ x: width / 2, y: 1018 })
          .style({
            fontSize: 40,
            fill: white,
            anchor: "middle",
            box: { fill: night, padding: { x: 20, y: 13 }, radius: 14 },
          })
          .children(
            h.span
              .style({
                fontSize: 22,
                fill: ink,
                family: mono,
                box: { fill: speakerColor.get(speaker) ?? lilac, padding: { x: 14, y: 7 }, radius: 8 },
              })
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
  // A voice as small as it is: Kitten, down a telephone line.
  PIXEL: { model: "kitten-nano", voice: "Luna", speed: 1.15, gain: 1.8, filters: Audio.telephone },
  BROWSER: { model: "kitten-nano", voice: "Leo", speed: 1.25, gain: 1.6 },
}

const lines = (list: ReadonlyArray<Line>) =>
  list.map((line) =>
    Speech.say(line.text, {
      ...cast[line.speaker],
      ...(line.speed === undefined ? {} : { speed: line.speed }),
      ...(line.language === undefined ? {} : { language: line.language }),
      ...(line.frame === undefined ? {} : { startFrame: line.frame }),
      ...(line.id === undefined ? {} : { id: line.id }),
      ...(line.after === undefined ? {} : { after: line.after, ...(line.gap === undefined ? {} : { gap: line.gap }) }),
      ...(line.at === undefined ? {} : { at: line.at, ...(line.offset === undefined ? {} : { offset: line.offset }) }),
      speaker: line.speaker.replace("_ES", ""),
      caption: line.caption ?? line.text,
    }),
  )

const image = (file: string) => new URL(`./assets/${file}`, import.meta.url)

/** Everything the film draws with: its fonts, the capybara's poses, the pictures and the dailies. */
export const assets = {
  fonts: { Inter: inter, [mono]: image("final-final/JetBrainsMono-Medium.ttf") },
  defaultFont: "Inter",
  images: {
    orbita: image("orbita.png"),
    terminal: image("terminal.png"),
    rupture: image("rupture.png"),
    piloto: image("piloto.png"),
    duck: image("cuts/duck.webp"),
    ...Object.fromEntries(poses.map((cut) => [`director-${cut}`, image(`cuts/${cut}.webp`)])),
  },
  videos: { dailies: image("corten/dailies.mp4") },
  sources: [Sunburst, Studio],
}

/** Which picture draws a scene: the intro, the storm, the finale, or a feature's segment by its index. */
export type SceneName = "intro" | "storm" | "finale" | number

/** The film's scenes in order, with their lines, each drawn by what `draw` makes of its name. */
export const scenes = <R>(draw: (scene: SceneName) => R) =>
  [
    { name: "intro", durationInFrames: intro.durationInFrames, clips: lines(intro.lines), render: draw("intro") },
    ...segments.map((segment, index) => ({
      name: segment.feature,
      durationInFrames: segment.bit + segment.cut.frames,
      clips: lines(segment.lines),
      render: draw(index),
    })),
    { name: "storm", durationInFrames: storm.durationInFrames, clips: lines(storm.lines), render: draw("storm") },
    { name: "finale", durationInFrames: finale.durationInFrames, clips: lines(finale.lines), render: draw("finale") },
  ] as const

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps },
    audio: soundtrack,
    captions: { lingerFrames: 6, draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
    assets,
    scenes: scenes((scene) =>
      scene === "intro"
        ? VideoUI.shot(Intro)
        : scene === "storm"
          ? VideoUI.shot(Storm)
          : scene === "finale"
            ? VideoUI.shot(Finale)
            : VideoUI.shot(Segment, (_, at) => ({ index: scene, cues: segmentCues(scene, at) })),
    ),
  }),
)
