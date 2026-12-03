import { Schema } from "effect"
import { Animation, Captions, Composition, Sequence, Speech, Video, VideoUI } from "corte"
import { AssetId } from "corte/Scene"
import { inter } from "../hello-video/settings.ts"
import { soundtrack } from "./mano-score.ts"
import { beats, cast, endFrames, fps, lines, skitFrames, sliceFrames, video } from "./mano-timeline.ts"

// Mano: rock, paper, scissors on an isometric table, drawn in one bit by a layer, with the
// captions sharp over it. Everything here is the library's own primitives: projected paths,
// transforms, clips, text along curves, seeded randomness and noise.

const { width, height } = video
const mono = "JetBrains Mono"
const ink = "#2A1A17"
const paper = "#E9DEC8"
const white = "#FFFFFF"
const light = "#D2C6B2"
const mid = "#8C7B6A"
const dark = "#4A3A31"

const capi = AssetId.make("capi")
const bara = AssetId.make("bara")
const shocked = AssetId.make("shocked")

const clamp = (value: number) => Math.max(0, Math.min(1, value))
const ease = (value: number) => Animation.Easing.easeOut(clamp(value))
const easeIn = (value: number) => Animation.Easing.easeIn(clamp(value))
const back = (value: number) => Animation.Easing.backOut(clamp(value))
const mix = (from: number, to: number, share: number) => from + (to - from) * share
/** How far through `length` frames from `from` the frame is, from 0 to 1. */
const through = (frame: number, from: number, length: number) => clamp((frame - from) / length)
const points = (list: ReadonlyArray<{ readonly x: number; readonly y: number }>) =>
  `M ${list.map(({ x, y }) => `${x} ${y}`).join(" L ")} Z`

// The table: a square seen as a diamond, in plane units that are pixels along its half-diagonals.
const center = { x: 960, y: 560 }
const reach = 290
const thickness = 46
const iso = (u: number, v: number, lift = 0) => ({ x: center.x + (u - v), y: center.y + (u + v) / 2 - lift })
const corner = {
  back: iso(-reach, -reach),
  right: iso(reach, -reach),
  front: iso(reach, reach),
  left: iso(-reach, reach),
}
const down = (point: { readonly x: number; readonly y: number }) => ({ x: point.x, y: point.y + thickness })
// Where each player throws: halfway from the middle to their corner.
const spot = { capi: iso(-reach / 2, reach / 2), bara: iso(reach / 2, -reach / 2) }

/** How far the table's halves have parted, from 0 to 1. */
const parted = (frame: number) => ease(through(frame, beats.tableSplit, 22))

/** One half of the table: its top, its front side, its shadow, and what lies on it. */
const Half = (h: Video.H, side: "left" | "right", frame: number, things: ReadonlyArray<Video.Content>) => {
  const apart = parted(frame)
  const top = side === "left" ? [corner.back, corner.front, corner.left] : [corner.back, corner.right, corner.front]
  const face =
    side === "left"
      ? [corner.left, corner.front, down(corner.front), down(corner.left)]
      : [corner.front, corner.right, down(corner.right), down(corner.front)]
  const mat = side === "left" ? spot.capi : spot.bara
  return h.group
    .translateBy(side === "left" ? { x: -90 * apart, y: 8 * apart } : { x: 120 * apart, y: 34 * apart })
    .transform({ rotation: side === "left" ? 0 : 7 * apart, origin: corner.front })
    .children(
      h.ellipse
        .geometry({ cx: side === "left" ? 760 : 1160, cy: 905, rx: 260, ry: 46 })
        .style({ fill: ink, opacity: 0.22 }),
      h.path
        .geometry({ d: points(face) })
        .style({ fill: side === "left" ? mid : dark, stroke: { color: ink, width: 4, join: "round" } }),
      h.path.geometry({ d: points(top) }).style({
        fill: {
          kind: "linear",
          from: corner.back,
          to: corner.front,
          stops: [
            { offset: 0, color: white },
            { offset: 1, color: light },
          ],
        },
        stroke: { color: ink, width: 4, join: "round" },
      }),
      // A ring where each throw lands, flat on the table.
      h.ellipse
        .geometry({ cx: mat.x, cy: mat.y, rx: 96, ry: 48 })
        .style({ stroke: { color: ink, width: 3, dash: [10, 8] } }),
      ...things,
    )
}

/** The scissors, lying on the table, open by `angle` degrees, their pivot at the origin. */
const Scissors = (h: Video.H, angle: number) => {
  const blade = (turn: number) =>
    h.group.transform({ rotation: turn }).children(
      h.path.geometry({ d: "M -12 -8 L 150 -2 L 152 2 L -12 9 Z" }).style({
        fill: {
          kind: "linear",
          from: { x: 0, y: -8 },
          to: { x: 0, y: 9 },
          stops: [
            { offset: 0, color: white },
            { offset: 1, color: mid },
          ],
        },
        stroke: { color: ink, width: 3, join: "round" },
      }),
      h.ellipse
        .geometry({ cx: -48, cy: turn > 0 ? 16 : -16, rx: 30, ry: 18 })
        .style({ stroke: { color: ink, width: 9 } }),
    )
  return h.group(
    blade(angle / 2),
    blade(-angle / 2),
    h.ellipse.geometry({ cx: 0, cy: 0, rx: 6, ry: 6 }).style({ fill: ink }),
  )
}

/** The scissors' opening at a frame: wide while they wait, shut on each snip. */
const opening = (frame: number) => {
  const snips = [beats.snip, beats.snip + 5, beats.snipPaper, beats.tableSplit - 4]
  const closed = Math.max(...snips.map((at) => (frame >= at - 3 && frame < at + 3 ? 1 - Math.abs(frame - at) / 3 : 0)))
  return mix(26, 0, clamp(closed))
}

// The rock: a lump with a random outline, the same on every render.
const rockOutline = Array.from({ length: 11 }, (_, index) => {
  const angle = (index / 11) * Math.PI * 2 + 0.25 * Animation.random(3, index, 0)
  const radius = 86 * (0.78 + 0.32 * Animation.random(3, index, 1))
  return { x: Math.cos(angle) * radius * 1.15, y: Math.sin(angle) * radius }
})

const Rock = (h: Video.H, frame: number) => {
  const split = ease(through(frame, beats.rockSplit, 14))
  // After the split, the halves slide off the table and drop out of sight.
  const fall = easeIn(through(frame, beats.rockSplit + 40, 26))
  const body = h.path.geometry({ d: points(rockOutline) }).style({
    fill: {
      kind: "radial",
      center: { x: -32, y: -36 },
      radius: 150,
      stops: [
        { offset: 0, color: white },
        { offset: 0.55, color: light },
        { offset: 1, color: dark },
      ],
    },
    stroke: { color: ink, width: 4, join: "round" },
  })
  // One straight cut through the middle, slanted, and each half pushed off it.
  const piece = (sign: 1 | -1) =>
    h.group
      .translateBy({ x: sign * (36 * split + 260 * fall), y: sign * -20 * split + 520 * fall })
      .transform({ rotation: sign * 12 * split })
      .children(
        h.group
          .clip({
            d:
              sign === 1
                ? "M 200 -300 L -120 300 L 400 300 L 400 -300 Z"
                : "M 200 -300 L -120 300 L -400 300 L -400 -300 Z",
          })
          .children(body),
      )
  const whole = frame < beats.rockSplit
  return h.group
    .translateBy({ x: spot.bara.x, y: spot.bara.y - 70 })
    .opacity(1 - fall)
    .children(...(whole ? [body] : [piece(1), piece(-1)]))
}

/** The paper: a sheet that slides in, folds three times into a blade, and is cut in two. */
const Sheet = (h: Video.H, frame: number) => {
  const slid = ease(through(frame, beats.paperIn, 12))
  const folds = beats.folds.filter((at) => frame >= at).length
  const folding = beats.folds.reduce((sum, at) => sum + ease(through(frame, at, 6)), 0)
  const across = 240 * 0.5 ** folding
  const along = 180 + 90 * folding
  const split = ease(through(frame, beats.paperSplit, 14))
  const piece = (sign: 1 | -1) =>
    h.group
      .translateBy({ x: 0, y: sign * 40 * split })
      .transform({ rotation: sign * 8 * split })
      .children(
        h.group
          .clip({ x: -200, y: sign === 1 ? 0 : -400, width: 400, height: 400 })
          .children(
            h.rect
              .geometry({ x: -across / 2, y: -along / 2, width: across, height: along })
              .style({ fill: white, stroke: { color: ink, width: 3 } }),
            ...(folds === 0
              ? [
                  h.path
                    .geometry({ d: `M 0 ${-along / 2} L 0 ${along / 2}` })
                    .style({ stroke: { color: ink, width: 2, dash: [8, 6] } }),
                ]
              : []),
          ),
      )
  // Flat on the table: squashed to half its height, and turned to lie along it. Its two halves
  // meet until the cut parts them.
  return h.group
    .translateBy({ x: spot.bara.x + 220 * (1 - slid), y: spot.bara.y })
    .opacity(slid)
    .children(
      h.group.transform({ scaleY: 0.5 }).children(h.group.transform({ rotation: 45 }).children(piece(1), piece(-1))),
    )
}

/** A player, standing behind their corner: bobbing through the count, popping up on the throw. */
const Player = (h: Video.H, who: "capi" | "bara", frame: number) => {
  const bob = beats.count.reduce((sum, at) => sum + Math.sin(Math.PI * through(frame, at - 6, 12)), 0)
  const lift = who === "capi" ? 40 * ease(through(frame, beats.raise, 10)) : 0
  const scared = who === "bara" && frame >= beats.tableSplit + 30
  const jump = scared ? Math.sin(Math.PI * through(frame, beats.tableSplit + 30, 10)) : 0
  const asset = who === "capi" ? capi : scared ? shocked : bara
  const x = who === "capi" ? 40 : 1360
  return h.group.translateBy({ x: 0, y: -22 * bob - lift - 40 * jump }).children(
    // BARA faces CAPI: drawn mirrored around the middle of his picture.
    h.group
      .transform(who === "bara" && !scared ? { scaleX: -1, origin: { x: x + 270, y: 0 } } : { scale: 1 })
      .children(h.image.source(asset).geometry({ x, y: 190, width: 540, height: 540 })),
  )
}

/** Lines from beyond the frame toward a point, at random angles, redrawn every other frame. */
const FocusLines = (
  h: Video.H,
  frame: number,
  at: { readonly x: number; readonly y: number },
): ReadonlyArray<Video.Content> => {
  const boil = Math.floor(frame / 2)
  return Array.from({ length: 64 }, (_, index) => {
    const angle = Animation.random(boil, index, 0) * Math.PI * 2
    const spread = 0.004 + 0.014 * Animation.random(boil, index, 1)
    const near = 360 + 240 * Animation.random(boil, index, 2)
    const point = (turn: number, radius: number) =>
      `${at.x + Math.cos(turn) * radius} ${at.y + Math.sin(turn) * radius * 0.62}`
    return h.path
      .geometry({ d: `M ${point(angle - spread, 1700)} L ${point(angle, near)} L ${point(angle + spread, 1700)} Z` })
      .style({ fill: ink })
  })
}

/** A face cut in on a slanted band that slides across, with speed lines rushing behind it. */
const CutIn = (
  h: Video.H,
  frame: number,
  { from, to }: { readonly from: number; readonly to: number },
  face: { readonly asset: AssetId; readonly x: number; readonly y: number; readonly size: number },
): ReadonlyArray<Video.Content> => {
  if (frame < from || frame > to) return []
  const slide = 1920 * (1 - ease(through(frame, from, 7))) - 2100 * easeIn(through(frame, to - 7, 7))
  const band = "M -60 250 L 1980 170 L 1980 590 L -60 670 Z"
  const streaks = Array.from({ length: 18 }, (_, index) => {
    const y = 190 + 470 * Animation.random(7, index, 0)
    const length = 300 + 700 * Animation.random(7, index, 1)
    const x = ((((Animation.random(7, index, 2) * 2400 - frame * 70) % 2400) + 2400) % 2400) - 300
    return h.rect.geometry({ x, y, width: length, height: 3 + 5 * Animation.random(7, index, 3) }).style({ fill: ink })
  })
  return [
    h.group
      .translateBy({ x: slide, y: 0 })
      .children(
        h.group
          .clip({ d: band })
          .children(
            h.rect.geometry({ x: -100, y: 100, width: 2200, height: 700 }).style({ fill: white }),
            ...streaks,
            h.image.source(face.asset).geometry({ x: face.x, y: face.y, width: face.size, height: face.size }),
          ),
        h.path.geometry({ d: "M -60 250 L 1980 170" }).style({ stroke: { color: ink, width: 10 } }),
        h.path.geometry({ d: "M -60 670 L 1980 590" }).style({ stroke: { color: ink, width: 10 } }),
      ),
  ]
}

/** A comic title along an arch: slanted, outlined, with a stack of copies under it for depth. */
const Title = (
  h: Video.H,
  frame: number,
  { from, to }: { readonly from: number; readonly to: number },
  words: string,
  y: number,
  size: number,
): ReadonlyArray<Video.Content> => {
  if (frame < from || frame > to) return []
  const pop = back(through(frame, from, 8))
  const arch = "M -700 0 Q 0 -220 700 0"
  const word = (dx: number, dy: number, fill: string, outline: boolean) =>
    h.label
      .geometry({ x: dx, y: dy, path: { d: arch, offset: 0.5 } })
      .style({
        fontSize: size,
        fill,
        anchor: "middle",
        letterSpacing: 3,
        ...(outline ? { stroke: { color: ink, width: size * 0.16, join: "round" as const } } : {}),
      })
      .children(words)
  return [
    h.group
      .translateBy({ x: 960, y })
      .transform({ scale: mix(0.55, 1, pop), skewX: -12, rotation: -3 + 2 * Math.sin(frame / 5) })
      .children(
        ...Array.from({ length: 10 }, (_, index) => word(index * 1.6, index * 2.2, ink, true)),
        word(0, 0, white, true),
        word(0, 0, white, false),
      ),
  ]
}

/** How hard the picture shakes: a jolt on each hit, dying away. */
const shake = (frame: number) => {
  const hits: ReadonlyArray<readonly [number, number]> = [
    [beats.rockSplit, 20],
    [beats.tableSplit, 30],
    [beats.infinite.from, 8],
    [beats.forbidden.from, 8],
  ]
  const strength = hits.reduce((sum, [at, size]) => sum + (frame >= at ? size * Math.exp(-(frame - at) / 6) : 0), 0)
  return { x: strength * Animation.noise(frame / 1.5, 1), y: strength * Animation.noise(frame / 1.5, 2) }
}

const flash = (frame: number) => [beats.rockSplit, beats.tableSplit].some((at) => frame >= at && frame < at + 2)

/** Everything that's drawn in one bit. */
const World = (h: Video.H, frame: number) => {
  const shown = frame >= beats.shoot
  const pop = back(through(frame, beats.shoot, 9))
  const lying = (at: { readonly x: number; readonly y: number }, content: Video.Content) =>
    h.group
      .translateBy(at)
      .transform({ scale: pop })
      .children(h.group.transform({ scaleY: 0.5 }).children(content))
  const capiThrow = shown
    ? [
        lying(
          { x: spot.capi.x - 90, y: spot.capi.y },
          h.group.transform({ scale: 1.9 }).children(Scissors(h, opening(frame))),
        ),
      ]
    : []
  const baraThrow = shown
    ? [h.group.translateBy({ x: 0, y: 0 }).transform({ scale: pop, origin: spot.bara }).children(Rock(h, frame))]
    : []
  const titles = [
    ...Title(h, frame, beats.infinite, "INFINITE SCISSORS", 390, 120),
    ...Title(h, frame, beats.forbidden, "FORBIDDEN TECHNIQUE", 390, 108),
  ]
  const lines =
    (frame >= beats.infinite.from && frame <= beats.infinite.to) ||
    (frame >= beats.forbidden.from && frame <= beats.forbidden.to)
      ? FocusLines(h, frame, { x: 960, y: 420 })
      : []
  return h.group.translateBy(shake(frame)).children(
    h.rect.geometry({ x: -100, y: -100, width: width + 200, height: height + 200 }).style({ fill: white }),
    ...lines,
    Player(h, "capi", frame),
    Player(h, "bara", frame),
    Half(h, "left", frame, capiThrow),
    Half(h, "right", frame, [...baraThrow, ...(frame >= beats.paperIn ? [Sheet(h, frame)] : [])]),
    ...CutIn(h, frame, beats.capiCutIn, { asset: capi, x: 120, y: 190, size: 1650 }),
    ...CutIn(h, frame, beats.baraCutIn, { asset: bara, x: 90, y: 260, size: 1700 }),
    ...titles,
    // A frame in negative on each cut.
    ...(flash(frame)
      ? [
          h.group
            .blend("difference")
            .children(
              h.rect.geometry({ x: -100, y: -100, width: width + 200, height: height + 200 }).style({ fill: white }),
            ),
        ]
      : []),
  )
}

const Game = Video.view({
  name: "Game",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    return h.group(
      h.layer
        .resolution(1 / 3)
        .pixelated()
        .filters({ kind: "dither", palette: [ink, paper] })
        .children(World(h, frame)),
      // The stakes, sharp in the corner.
      h.label
        .geometry({ x: 72, y: 96 })
        .style({
          fontSize: 26,
          fill: paper,
          family: mono,
          letterSpacing: 3,
          box: { fill: ink, padding: { x: 16, y: 10 } },
        })
        .children(frame >= 955 ? "BEST OF THREE" : "BEST OF ONE"),
    )
  },
})

/** The last card: the word and what it means, with CAPI and his scissors, in one bit. */
const End = Video.view({
  name: "End",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    // Already there under the slice, so the cut opens onto it; the rest follows once it's open.
    const shown = (from: number) => ease((frame - from) / 10)
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: paper }),
      h.layer
        .resolution(1 / 4)
        .pixelated()
        .filters({ kind: "dither", palette: [ink, paper] })
        .children(h.image.source(capi).geometry({ x: 150, y: 220, width: 640, height: 640 })),
      h.label.geometry({ x: 880, y: 500 }).style({ fontSize: 240, fill: ink, letterSpacing: -6 }).children("mano"),
      h.label
        .geometry({ x: 890, y: 590 })
        .style({ fontSize: 40, fill: ink, opacity: shown(sliceFrames), maxWidth: 900, lineHeight: 1.35 })
        .children(h.span.style({ fill: "#C0392B" }).children("(f.) "), "a hand; one round of a game."),
      h.label
        .geometry({ x: 890, y: 760 })
        .style({ fontSize: 32, fill: ink, opacity: shown(sliceFrames + 8) })
        .children(
          h.span.style({ fill: paper, box: { fill: ink, padding: { x: 12, y: 6 } } }).children("corte"),
          "  TypeScript in. MP4 out.",
        ),
    )
  },
})

/** Who's talking, in a tag over the line, both sharp over the picture. */
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) =>
    h.group.transform({ scale: mix(0.9, 1, back(caption.age / 6)), origin: { x: width / 2, y: 1000 } }).children(
      h.label
        .geometry({ x: width / 2, y: 1012 })
        .style({
          fontSize: 42,
          fill: ink,
          anchor: "middle",
          baseline: "last",
          maxWidth: 1400,
          box: { fill: paper, padding: { x: 26, y: 14 }, stroke: { color: ink, width: 3 } },
        })
        .children(caption.text),
      h.label
        .geometry({ x: width / 2, y: 932 - (caption.text.length > 52 ? 52 : 0) })
        .style({
          fontSize: 22,
          fill: paper,
          family: mono,
          anchor: "middle",
          letterSpacing: 3,
          box: { fill: ink, padding: { x: 12, y: 6 } },
        })
        .children(caption.speaker ?? ""),
    ),
})

const image = (file: string) => new URL(`./assets/${file}`, import.meta.url)

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps },
    audio: soundtrack,
    captions: { lingerFrames: 6, draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
    assets: {
      fonts: { Inter: inter, [mono]: image("final-final/JetBrainsMono-Medium.ttf") },
      defaultFont: "Inter",
      images: { capi: image("cuts/snip.webp"), bara: image("cuts/slash.webp"), shocked: image("cuts/blackout.webp") },
    },
    scenes: [
      {
        name: "game",
        durationInFrames: skitFrames,
        clips: lines.map((line) =>
          Speech.say(line.text, { ...cast[line.speaker], startFrame: line.frame, speaker: line.speaker }),
        ),
        render: VideoUI.shot(Game),
      },
      {
        name: "end",
        durationInFrames: endFrames,
        transition: { kind: "slice", durationInFrames: sliceFrames },
        render: VideoUI.shot(End),
      },
    ],
  }),
)
