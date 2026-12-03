import { Schema } from "effect"
import { Easing, graphemes, keyframesUnsafe } from "corte/Animation"
import { FrameIndex } from "corte/Composition"
import { Captions, Composition, Moment, Sequence, Video, VideoUI } from "corte"
import { AssetId, type TextBox } from "corte/Scene"
import { inter } from "../hello-video/settings.ts"
import { soundtrack, voiceClip } from "./audio.ts"
import { wav } from "./final-final-score.ts"
import {
  cut,
  frameCommand,
  impacts,
  orbitCut,
  output,
  renderCommand,
  shot,
  typing,
  video,
  voices,
} from "./final-final-timeline.ts"

const ink = "#141222"
const night = "#0E0C18"
const panel = "#1D1A30"
const rule = "#3A3557"
const paper = "#F0E7D5"
const white = "#FFFAED"
const lime = "#DCFF47"
const solar = "#FFD048"
const orange = "#FF6443"
const lilac = "#CCB7FF"
const violet = "#5B3DD5"
const muted = "#8E86A3"

const monoFamily = "JetBrains Mono"
const orbit = AssetId.make("orbit")
const grain = AssetId.make("grain")
const { width, height } = video
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const ease = (value: number) => Easing.easeOut(clamp(value))
const back = (value: number) => Easing.backOut(clamp(value))
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress
const wrap = (value: number, span: number) => ((value % span) + span) % span
const pad = (value: number, digits: number) => String(Math.max(0, Math.round(value))).padStart(digits, "0")
const typed = (line: string, from: number, to: number, frame: number) =>
  line.slice(0, Math.ceil(line.length * clamp((frame - from) / (to - from))))
const timecode = (frame: number) => {
  const seconds = frame / video.fps
  return `00:${pad(Math.floor(seconds), 2)}.${Math.floor((seconds % 1) * 10)}`
}

const latest = <A extends { readonly frame: number }>(items: ReadonlyArray<A>, frame: number) => {
  let index = 0
  items.forEach((item, at) => {
    if (item.frame <= frame) index = at
  })
  return index
}

const reel = [
  { frame: 0, color: "#2B2645" },
  { frame: cut.space, color: "#B04BC4" },
  { frame: cut.undo, color: lilac },
  { frame: shot.beats[0], color: violet },
  { frame: shot.beats[1], color: solar },
  { frame: shot.beats[2], color: orange },
  { frame: shot.beats[3], color: lime },
  { frame: cut.delivery, color: rule },
  { frame: cut.release, color: white },
  { frame: cut.stinger, color: "#2B2645" },
  { frame: shot.logo, color: lime },
]

const features = [
  {
    word: "Compose.",
    chip: "h.label.style({ fontSize: 96 })",
    line: "Effect UI components. Pure views of a frame.",
    field: violet,
    fill: white,
    accent: lime,
  },
  {
    word: "Animate.",
    chip: "keyframes([{ frame, value, easing }])",
    line: "Keyframes, easing, or plain math on frame.",
    field: solar,
    fill: ink,
    accent: violet,
  },
  {
    word: "Score.",
    chip: "sine(42 * t) * Math.exp(-16 * t)",
    line: "Synthesize the soundtrack in TypeScript.",
    field: orange,
    fill: ink,
    accent: white,
  },
  {
    word: "Render.",
    chip: "--backend skia-cpu",
    line: "resvg or Skia, straight to MP4. No browser.",
    field: lime,
    fill: ink,
    accent: violet,
  },
] as const

const source = (space: string, scale?: string) => [
  `const space = ${space}`,
  "",
  "view: (h, { frame }) =>",
  "  h.group",
  "    .translateBy({ x: space, y: 0 })",
  ...(scale === undefined ? [] : [`    .transform({ scale: ${scale} })`]),
  "    .children(",
  "      h.rect.style({ fill: paper }),",
  "      h.label.style({ fontSize: 96 })",
  '        .children("HELLO, WORLD."),',
  "    )",
]
const brief = source("0")
const briefLength = brief.reduce((total, line) => total + line.length + 1, 0)
const offsetOf = (index: number) => brief.slice(0, index).reduce((total, line) => total + line.length + 1, 0)
const cardTyped = offsetOf(8)
const labelTyped = offsetOf(9) + (brief[9]?.indexOf('"') ?? 0) + 1
const typingEnd = typing[0]?.to ?? 62
const briefTyped = (frame: number) => Math.floor(briefLength * clamp((frame - shot.typing) / (typingEnd - shot.typing)))
const typedAt = (characters: number) => shot.typing + ((typingEnd - shot.typing) * characters) / briefLength

const tokenPattern = /"[^"]*"?|\d+|[A-Za-z_]\w*|\s+|./g
const tokenColor = (token: string, previous: string) =>
  token.startsWith('"')
    ? lime
    : /^\d/.test(token) || token === "Infinity"
      ? solar
      : token === "const"
        ? orange
        : previous === "."
          ? lilac
          : /^[A-Za-z_]/.test(token)
            ? white
            : muted

const moonDodge = keyframesUnsafe([
  { frame: orbitCut.dodge, value: 0 },
  { frame: orbitCut.dodge + 24, value: 1, easing: "easeOut" },
])
const orbitExit = keyframesUnsafe([
  { frame: orbitCut.departure, value: 0 },
  { frame: orbitCut.durationInFrames - 4, value: 1 },
])

// Every shot draws from the film's frame, so the whole film is one timeline. The wordmark and the
// logo measure their text with the declared fonts.
const FinalFinal = Video.view({
  name: "FinalFinal",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const frame = Moment.toFrame(h.reads.time.at, h.reads.time.fps)
    const { fonts } = h.reads
    const measure = (line: string, fontSize: number) => Video.textWidth(fonts, line, fontSize)
    type Shot = Video.Content
    const rect = (x: number, y: number, width: number, height: number, fill: string, radius = 0) =>
      h.rect.geometry({ x, y, width, height, radius }).style({ fill })
    // Opacities past 1 or under 0, from fades that start early or overshoot, are clamped by corte.
    const text = (line: string, x: number, y: number, fontSize: number, fill = white, opacity = 1) =>
      h.label.geometry({ x, y }).style({ fontSize, fill, opacity }).children(line)
    const mono = (line: string, x: number, y: number, fontSize: number, fill = white, opacity = 1) =>
      h.label.geometry({ x, y }).style({ fontSize, fill, opacity, family: monoFamily }).children(line)
    const monoRight = (line: string, x: number, y: number, fontSize: number, fill = white) =>
      h.label.geometry({ x, y }).style({ fontSize, fill, family: monoFamily, anchor: "end" }).children(line)
    const right = (line: string, x: number, y: number, fontSize: number, fill = white) =>
      h.label.geometry({ x, y }).style({ fontSize, fill, anchor: "end" }).children(line)
    const centered = (line: string, y: number, fontSize: number, fill = white, opacity = 1) =>
      h.label
        .geometry({ x: width / 2, y })
        .style({ fontSize, fill, opacity, anchor: "middle" })
        .children(line)
    const background = (fill: string) => rect(0, 0, width, height, fill)
    const scaled = (scale: number, origin: { readonly x: number; readonly y: number }) =>
      h.group.transform({ scale, origin })
    const slam = (age: number, x: number, y: number, ...children: ReadonlyArray<ReturnType<typeof text>>) =>
      age < 0 ? [] : [scaled(mix(1.7, 1, back(age / 10)), { x, y }).children(...children)]

    // Coloured bars that retract to the right, revealing the shot under them.
    const wipe = (age: number, fill: string) =>
      age >= 14
        ? []
        : Array.from({ length: 6 }, (_, index) => {
            const open = ease((age - index) / 7)
            return rect(width * open, (index * height) / 6, width * (1 - open), height / 6 + 1, fill)
          })

    // One label per line; each token is a span with its own colour.
    const codeLine = (line: string, x: number, y: number, size: number, box?: TextBox) => {
      let previous = ""
      const spans = (line.match(tokenPattern) ?? []).map((token) => {
        const fill = tokenColor(token, previous)
        previous = token
        return h.span.style({ fill }).children(token)
      })
      return spans.length === 0
        ? []
        : [
            h.label
              .geometry({ x, y })
              .style({ fontSize: size, fill: white, family: monoFamily, ...(box === undefined ? {} : { box }) })
              .children(...spans),
          ]
    }

    const card = (
      x: number,
      y: number,
      scale: number,
      accent: string,
      options: { readonly blink?: boolean; readonly rotation?: number; readonly label?: string } = {},
    ) =>
      h.group
        .translateBy({ x, y })
        .transform({ scale, rotation: options.rotation ?? 0 })
        .children(
          rect(-214, -85, 454, 200, "#0B0A14", 10),
          rect(-227, -100, 454, 200, accent, 10),
          rect(-222, -95, 444, 181, white, 7),
          rect(-200, -74, 12, 12, accent, 3),
          text("TITLE CARD", -177, -61, 20, ink),
          rect(161, -75, 8, options.blink === true ? 3 : 13, ink, 3),
          rect(180, -75, 8, options.blink === true ? 3 : 13, ink, 3),
          ...(options.label === "" ? [] : [text(options.label ?? "HELLO, WORLD.", -199, 38, 49, ink)]),
        )

    const streaks = (x: number, y: number, scale: number, count: number) =>
      Array.from({ length: count }, (_, index) =>
        rect(x - 230 * scale - index * 43, y + (index - 3) * 17, 17 + index * 16, 3, index % 2 === 0 ? lilac : orange),
      )

    const reelBar = (x: number, y: number, span: number, thickness: number, until = cut.end) =>
      reel.map(({ frame: start, color }, index) => {
        const from = Math.min(start, until)
        const to = Math.min(reel[index + 1]?.frame ?? cut.end, until)
        return rect(x + (span * from) / cut.end, y, (span * (to - from)) / cut.end, thickness, color)
      })

    // A frame of this very video, drawn small and clipped to its own box.
    const thumbnail = (
      at: number,
      x: number,
      y: number,
      span: number,
      depth: number,
    ): ReadonlyArray<Shot | ReturnType<typeof rect>> => {
      const local = Math.max(0, Math.min(cut.end - 1, Math.round(at)))
      const color = reel[latest(reel, local)]?.color ?? rule
      return [
        depth > 1
          ? rect(x, y, span, (span * height) / width, color)
          : h.group
              .translateBy({ x, y })
              .transform({ scale: span / width })
              .clip({ x: 0, y: 0, width, height })
              .children(scene(local, depth)),
      ]
    }

    const dot = (x: number, y: number, radius: number, fill: string) =>
      h.ellipse.geometry({ cx: x, cy: y, rx: radius, ry: radius }).style({ fill })

    // The opening and the stinger share one editor window: code on the left, live preview on the right.
    const editor = (at: number, mode: "brief" | "stinger") => {
      const stinger = mode === "stinger"
      const editing = !stinger && at >= shot.edit
      const space = editing ? "Infinity".slice(0, Math.ceil(8 * clamp((at - shot.edit + 1) / 8))) : "0"
      const scaleValue = stinger
        ? at >= shot.scale
          ? "Infinity".slice(0, Math.ceil(8 * clamp((at - shot.scale + 1) / 12)))
          : "1"
        : undefined
      const lines = stinger ? source("0", scaleValue) : source(space)
      const count = stinger || editing ? Number.POSITIVE_INFINITY : briefTyped(at)
      let remaining = count
      const visible = lines.map((line) => {
        const shown = line.slice(0, Math.max(0, remaining))
        remaining -= line.length + 1
        return shown
      })
      const activeLine = stinger
        ? at >= shot.scale
          ? 5
          : -1
        : editing
          ? 0
          : visible.findIndex((line, index) => line.length < (lines[index]?.length ?? 0))
      const caretLine = activeLine === -1 && !stinger && !editing ? lines.length - 1 : activeLine
      const caretOn = Math.floor(at / 8) % 2 === 0 || (count < briefLength && !stinger)
      const codeSize = 30
      const lineY = (index: number) => 272 + index * 52
      const caretColumn = graphemes(visible[caretLine] ?? "").length

      const cardAge = stinger ? 99 : at - typedAt(cardTyped)
      const label = stinger ? "HELLO, WORLD." : "HELLO, WORLD.".slice(0, Math.max(0, Math.min(13, count - labelTyped)))
      const shake = stinger ? clamp((at - shot.scale) / 12) : clamp((at - shot.shake) / 12)
      const jitter = at >= (stinger ? shot.scale : shot.shake) ? shake : 0
      const launch = stinger ? 0 : clamp((at - shot.launch) / (cut.space - shot.launch))
      const blow = stinger ? clamp((at - shot.scale - 12) / (shot.pop - shot.scale - 12)) : 0
      const cardX = 1420 + Math.sin(at * 2.3) * 9 * jitter + 2600 * launch ** 3
      const cardY = 398 + Math.cos(at * 3.1) * 6 * jitter - 700 * launch ** 2
      const cardScale = (0.78 + 0.4 * launch) * mix(0.3, 1, back(cardAge / 10)) * 34 ** (blow ** 2)
      const push = stinger ? 1 + 0.03 * clamp((at - cut.stinger) / 60) : 1 + 0.035 * ease(at / cut.space)

      const editedAt = stinger ? shot.scale : shot.edit
      const flash = at >= editedAt && at < editedAt + 14 ? 1 - (at - editedAt) / 14 : 0
      const props = [
        { key: stinger ? "scale" : "space", value: (stinger ? scaleValue : space) || " ", hot: at >= editedAt },
        { key: "frame", value: pad(at, 4), hot: false },
      ]

      return h.group(
        background(ink),
        scaled(push, { x: 1420, y: 398 }).children(
          rect(78, 58, 1764, 924, "#2C2848", 22),
          rect(80, 60, 1760, 920, "#17152A", 20),
          dot(112, 88, 8, "#FF5F57"),
          dot(138, 88, 8, "#FEBC2E"),
          dot(164, 88, 8, "#28C840"),
          h.label
            .geometry({ x: 960, y: 95 })
            .style({ fontSize: 20, fill: muted, family: monoFamily, anchor: "middle" })
            .children("corte — TitleCard.ts"),
          rect(80, 116, 1760, 2, "#24213A"),
          // Code pane.
          rect(80, 118, 260, 52, "#1F1C35"),
          rect(80, 118, 260, 3, lime),
          mono("TS", 104, 152, 18, "#7FB2FF"),
          mono("TitleCard.ts", 140, 152, 20, white),
          mono("Score.ts", 372, 152, 20, "#5D5680"),
          rect(80, 170, 920, 2, "#24213A"),
          mono("examples › launch › TitleCard.ts", 108, 214, 18, "#5D5680"),
          ...(activeLine >= 0
            ? [rect(80, lineY(activeLine) - 36, 920, 50, "#211E3A"), rect(80, lineY(activeLine) - 36, 3, 50, lime)]
            : []),
          ...lines.flatMap((_, index) => [
            monoRight(String(index + 1), 152, lineY(index), 22, index === activeLine ? muted : "#4F4970"),
            ...codeLine(visible[index] ?? "", 186, lineY(index), codeSize),
          ]),
          ...(caretOn && caretLine >= 0
            ? [rect(187 + caretColumn * 0.6 * codeSize, lineY(caretLine) - 28, 3, 36, lime)]
            : []),
          // Preview pane.
          rect(1000, 118, 2, 802, "#24213A"),
          mono("PREVIEW", 1032, 158, 18, muted),
          rect(1716, 134, 92, 34, "#24213A", 8),
          dot(1734, 151, 5, lime),
          mono("live", 1748, 158, 18, lime),
          rect(1032, 180, 776, 436, paper, 8),
          rect(1032, 646, 776, 6, "#2C2848", 3),
          rect(1032, 646, (776 * at) / cut.end, 6, lime, 3),
          dot(1032 + (776 * at) / cut.end, 649, 9, white),
          mono(timecode(at), 1032, 694, 18, muted),
          monoRight(timecode(cut.end), 1808, 694, 18, rule),
          rect(1032, 728, 776, 168, "#1D1A30", 12),
          mono("props", 1056, 766, 18, muted),
          ...props.flatMap(({ key, value, hot }, row) => {
            const y = 818 + row * 50
            const tone = hot ? (value.startsWith("I") ? orange : solar) : white
            return [
              ...(row === 0 && flash > 0 ? [rect(1036, y - 34, 768, 46, "#2E2A50", 8)] : []),
              mono(key, 1056, y, 26, muted),
              h.label
                .geometry({ x: 1770, y })
                .style({
                  fontSize: 26,
                  fill: tone,
                  family: monoFamily,
                  anchor: "end",
                  box: { fill: hot ? "#2E2240" : "#24213A", padding: { x: 14, y: 4 }, radius: 8 },
                })
                .children(value),
            ]
          }),
          // Status bar.
          rect(80, 920, 1760, 2, "#24213A"),
          dot(110, 950, 5, lime),
          mono("live reload", 124, 957, 18, lime),
          mono("TypeScript", 290, 957, 18, muted),
          monoRight(
            `Ln ${Math.max(1, caretLine + 1)}, Col ${caretColumn + 1} · ${video.fps} fps · 1920×1080`,
            1810,
            957,
            18,
            muted,
          ),
        ),
        ...(cardAge >= 0
          ? [
              ...(launch > 0 ? streaks(cardX, cardY, cardScale, 9) : []),
              card(cardX, cardY, cardScale, lilac, {
                label,
                rotation: Math.sin(at * 4.7) * 3 * jitter - 18 * launch,
                blink: at % 47 < 3,
              }),
            ]
          : []),
      )
    }

    const bracket = (x: number, y: number, dx: number, dy: number) => [
      rect(dx > 0 ? x : x - 56, y - 2, 56, 4, white),
      rect(x - 2, dy > 0 ? y : y - 56, 4, 56, white),
    ]

    const space = (at: number) => {
      const local = at - cut.space
      const wide = local < orbitCut.lunarPass
      const age = local - (wide ? 0 : orbitCut.lunarPass)
      const drift = ease(age / (wide ? orbitCut.lunarPass : 60))
      const dodge = moonDodge(FrameIndex.make(local))
      const depart = orbitExit(FrameIndex.make(local))
      const x = wide ? mix(235, 1150, drift) : mix(730, 1300, drift) + 960 * depart
      const y = wide ? mix(752, 465, drift) : mix(625, 640, drift) - 290 * dodge - 300 * depart
      const scale = wide ? mix(1.16, 0.54, drift) : 1.38 - 0.36 * dodge - 0.34 * depart
      const zoom = wide ? mix(190, 42, drift) : 325 - 114 * dodge + 96 * depart
      const speed = wide ? 29 : 22 + 44 * depart
      const readout = "x: Infinity"
      const altitude = "alt: unreasonable"
      return h.group(
        h.image
          .source(orbit)
          .geometry({
            x: -zoom * (wide ? 0.2 : 0.7),
            y: -zoom * 0.39,
            width: width + zoom,
            height: height + (zoom * height) / width,
          }),
        ...Array.from({ length: 56 }, (_, index) => {
          const starX = wrap(index * 391 - age * (speed + (index % 10)), width + 200) - 100
          return rect(
            starX,
            108 + ((index * 131) % 838),
            (9 + (index % 5) * 13) * (1 - dodge * 0.78),
            2 + (index % 3),
            index % 6 === 0 ? orange : "#9684B9",
          )
        }),
        ...streaks(x, y, scale, 7),
        card(x, y, scale, lilac, {
          blink: local >= orbitCut.dodge && local < orbitCut.dodge + 4,
          rotation: -13 + 35 * dodge - 40 * depart,
        }),
        ...bracket(72, 72, 1, 1),
        ...bracket(width - 72, 72, -1, 1),
        ...bracket(72, height - 72, 1, -1),
        ...bracket(width - 72, height - 72, -1, -1),
        ...(Math.floor(local / 10) % 2 === 0 ? [dot(112, 116, 9, orange)] : []),
        mono("REC · ORBITAL CAM", 132, 124, 24, white),
        monoRight(timecode(local), width - 104, 124, 24, white),
        h.label
          .geometry({ x: 124, y: 900 })
          .style({
            fontSize: 30,
            fill: lime,
            family: monoFamily,
            box: { fill: "#0E0C18", padding: { x: 24, y: 12 }, radius: 12 },
          })
          .children(readout, h.span.style({ fontSize: 24, fill: lilac }).children(`  ${altitude}`)),
      )
    }

    const undo = (at: number, depth: number): Shot => {
      const target = mix(cut.undo - 1, 0, ease((at - shot.rewind) / 34))
      const headline = at >= shot.headline
      return h.group(
        background(night),
        ...thumbnail(target, 1010, 150, 800, depth + 1),
        rect(1006, 146, 808, 4, lilac),
        rect(110, 150, 840, 250, panel, 16),
        mono("$", 150, 236, 30, lime),
        mono(typed(frameCommand, shot.command, shot.command + 14, at), 186, 236, 30),
        ...(at >= shot.rewind
          ? [mono(`seeking ${pad(cut.undo - 1, 3)} → ${pad(target, 3)}`, 150, 320, 26, lilac)]
          : []),
        ...reelBar(1010, 640, 800, 14),
        rect(1010 + (800 * target) / cut.end - 3, 626, 6, 42, white, 3),
        text(`FRAME ${pad(target, 3)}`, 1010, 740, 56, lilac),
        monoRight(timecode(target), 1810, 740, 26, muted),
        ...(headline
          ? [
              ...slam(at - shot.headline, 110, 600, text("Every frame", 110, 610, 104)),
              ...slam(at - shot.headline - 4, 110, 720, text("is a function.", 110, 730, 104, lime)),
              text("Seek any frame. Re-render any scene.", 114, 820, 40, lilac, (at - shot.headline - 10) / 8),
            ]
          : at >= shot.rewind
            ? [text(pad(target, 3), 104, 760, 300, "#2B2450")]
            : []),
      )
    }

    const montage = (at: number) => {
      const index = latest(
        shot.beats.map((start) => ({ frame: start })),
        at,
      )
      const feature = features[index] ?? features[0]
      const start = shot.beats[index] ?? cut.montage
      const age = at - start
      const beatAge = (at - cut.montage) % 12
      const visual = () => {
        switch (index) {
          case 0:
            return Array.from({ length: 6 }, (_, cell) => {
              const pop = back((age - 4 - cell * 2) / 9)
              const accents = [lime, lilac, orange, solar, white, lime]
              return card(1330 + (cell % 3) * 200, 690 + Math.floor(cell / 3) * 140, 0.4 * pop, accents[cell] ?? lime, {
                rotation: (cell % 2 === 0 ? -4 : 4) * (1 - pop),
              })
            })
          case 1: {
            const travel = ease(age / 26)
            return [
              rect(1290, 600, 520, 340, "#F2BE2E", 14),
              rect(1320, 900, 460, 3, ink),
              rect(1320, 640, 3, 263, ink),
              ...Array.from({ length: 24 }, (_, dot) =>
                rect(1316 + (460 * dot) / 23, 896 - 256 * ease(dot / 23), 8, 8, violet, 4),
              ),
              rect(1308 + 460 * clamp(age / 26), 884 - 256 * travel, 30, 30, ink, 15),
              text("easeOut", 1340, 670, 26, ink),
            ]
          }
          case 2:
            return Array.from({ length: 20 }, (_, bar) => {
              const level =
                Math.exp(-beatAge * 0.28) * (0.35 + 0.65 * Math.abs(Math.sin(bar * 1.7 + Math.floor(age / 12))))
              const tall = 24 + 280 * level
              return rect(1300 + bar * 26, 930 - tall, 16, tall, bar % 4 === 0 ? white : ink, 4)
            })
          default: {
            const filled = Math.floor(104 * clamp(age / 22))
            return Array.from({ length: 104 }, (_, cell) => {
              const column = cell % 13
              const row = Math.floor(cell / 13)
              const inside = column >= 2 && column <= 10 && row >= 2 && row <= 5
              const border = column >= 1 && column <= 11 && row >= 1 && row <= 6
              const color = cell >= filled ? "#C5E83A" : inside ? white : border ? violet : ink
              return rect(1290 + column * 40, 610 + row * 40, 36, 36, color, 4)
            })
          }
        }
      }
      return h.group(
        background(feature.field),
        text(`0${index + 1}  /  04`, 110, 130, 30, feature.fill),
        right("corte", 1810, 130, 30, feature.fill),
        ...Array.from({ length: 4 }, (_, dot) =>
          rect(110 + dot * 34, 160, 24, 6, dot === index ? feature.fill : feature.accent, 3),
        ),
        ...slam(age, 110, 520, text(feature.word, 104, 540, 270, feature.fill)),
        ...codeLine(feature.chip, 140 - (1 - ease((age - 3) / 8)) * 200, 658, 30, {
          fill: ink,
          padding: { x: 30, y: 18 },
          radius: 12,
        }),
        text(feature.line, 112, 800, 44, feature.fill, (age - 6) / 8),
        ...visual(),
        ...wipe(age, index === 0 ? night : (features[index - 1]?.field ?? night)),
      )
    }

    const delivery = (at: number, depth: number): Shot => {
      const progress = clamp((at - shot.render) / (shot.renderDone - shot.render))
      const rendered = progress * cut.end
      const done = at >= shot.renderDone
      const stride = 340
      const thumbs = Array.from({ length: Math.floor((rendered - 1) / 36) + 1 }, (_, index) => index)
        .filter(() => at >= shot.render)
        .map((index) => ({ index, x: 1510 - (rendered / 36 - index) * stride }))
        .filter(({ x }) => x > -stride && x < width)
      return h.group(
        background(night),
        rect(110, 110, 1700, 200, panel, 16),
        mono("$", 150, 192, 40, lime),
        mono(typed(renderCommand, cut.delivery + 10, cut.delivery + 22, at), 198, 192, 40),
        ...(at >= shot.render
          ? [
              mono(
                `${video.width}×${video.height} · ${video.fps} fps · ${cut.end} frames · picture + sound`,
                152,
                262,
                26,
                lilac,
              ),
            ]
          : []),
        ...thumbs.flatMap(({ index, x }) => thumbnail(index * 36, x, 370, 300, depth + 1)),
        rect(110, 600, 1700, 10, rule, 5),
        rect(110, 600, 1700 * progress, 10, lime, 5),
        h.label
          .geometry({ x: 106, y: 760 })
          .style({ fontSize: 120, fill: done ? lime : white })
          .children(
            `FRAME ${pad(rendered, 4)}`,
            h.span.style({ fontSize: 50, fill: muted }).children(`  / ${cut.end}`),
          ),
        ...(done
          ? [
              rect(1690, 680, 120, 120, lime, 60),
              text("✓", 1722, 768, 64, ink),
              mono(`Wrote ${output}`, 110, 860, 38, lime),
            ]
          : [mono(at >= shot.render ? "compositing picture · mixing sound" : " ", 110, 860, 34, lilac)]),
      )
    }

    const release = (at: number) => {
      if (at < shot.lockup) {
        const age = at - cut.release
        return h.group(
          background(ink),
          ...Array.from({ length: 14 }, (_, index) =>
            rect(
              wrap(1500 + index * 37 - age * (4 + (index % 4)), 600) + 1250,
              150 + index * 58,
              110,
              8,
              index % 5 === 0 ? lime : "#443C64",
            ),
          ),
          rect(110, 104, 193, 62, lime, 5),
          text("LAUNCH", 140, 147, 34, ink),
          ...slam(age, 110, 450, text("TypeScript in.", 104, 500, 200)),
          ...slam(at - shot.slogan, 110, 690, text("MP4 out.", 104, 740, 200, lime)),
          ...wipe(age, lime),
        )
      }
      const age = at - shot.lockup
      const name = "corte"
      const mark = measure(name, 300)
      const reveal = ease(age / 16)
      const bob = Math.sin(age / 11)
      const pill = "This video was made with it."
      return h.group(
        background(ink),
        rect(110, 104, 193, 62, lime, 5),
        text("LAUNCH", 140, 147, 34, ink),
        text("A VIDEO LIBRARY FOR TYPESCRIPT", 340, 147, 30, lilac),
        text(name, 96, 480, 300),
        rect(104 + mark * reveal, 230, width, 280, ink),
        mono("/ˈkor.te/", 160 + mark, 404, 36, lilac, (age - 12) / 8),
        mono('Spanish for "cut".', 160 + mark, 458, 30, muted, (age - 16) / 8),
        rect(110, 530, 1700 * ease((age - 6) / 18), 3, lilac),
        text("TypeScript in. MP4 out.", 108, 660, 84, lime, (age - 10) / 10),
        text("Compose with Effect UI. Render natively.", 112, 740, 46, white, (age - 16) / 10),
        h.label
          .geometry({ x: 140, y: 906 })
          .style({
            fontSize: 40,
            fill: white,
            opacity: clamp((age - 20) / 8),
            box: { fill: "#2B2450", padding: { x: 30, y: 18 }, radius: 12 },
          })
          .children(pill),
        card(1560, 860 + 10 * bob, 0.7 * back((age - 18) / 12), lime, { rotation: -7 + 3 * bob, blink: age % 53 < 3 }),
        ...wipe(age, lime),
      )
    }

    const logo = (at: number) => {
      const age = at - shot.logo
      const name = "corte"
      const span = measure(name, 240)
      return h.group(
        background(ink),
        ...slam(age, width / 2, 520, centered(name, 580, 240)),
        rect((width - span * ease((age - 4) / 10)) / 2, 630, span * ease((age - 4) / 10), 6, lime),
        centered("TypeScript in. MP4 out.", 712, 46, lilac, (age - 8) / 8),
      )
    }

    const stinger = (at: number) =>
      at < shot.pop ? editor(at, "stinger") : h.group(background(at < shot.pop + 6 ? white : night))

    const scene = (at: number, depth: number): Shot =>
      at < cut.space
        ? editor(at, "brief")
        : at < cut.undo
          ? space(at)
          : at < cut.montage
            ? undo(at, depth)
            : at < cut.delivery
              ? montage(at)
              : at < cut.release
                ? delivery(at, depth)
                : at < cut.stinger
                  ? release(at)
                  : at < shot.logo
                    ? stinger(at)
                    : logo(at)

    const camera = (at: number) => {
      let strength = 0
      let age = 99
      for (const impact of impacts) {
        if (impact.frame > at) break
        strength = impact.strength
        age = at - impact.frame
      }
      const kick = age < 14 ? (1 - age / 14) ** 2 * strength : 0
      return h.group
        .translateBy({ x: Math.sin(age * 2.9) * 16 * kick, y: Math.cos(age * 3.7) * 9 * kick })
        .transform({ scale: 1 + 0.045 * kick, origin: { x: width / 2, y: height / 2 } })
        .children(scene(at, 0))
    }

    const step = Math.floor(frame / 2)
    return h.group(
      camera(frame),
      h.rect.geometry({ x: 0, y: 0, width, height, radius: 0 }).style({
        fill: {
          kind: "radial",
          center: { x: width / 2, y: height / 2 },
          radius: 1200,
          radiusY: 675,
          stops: [
            { offset: 0.45, color: "#0D0A14", opacity: 0 },
            { offset: 1, color: "#0D0A14", opacity: 0.4 },
          ],
        },
      }),
      h.image
        .source(grain)
        .geometry({ x: -((step * 7919) % 160), y: -((step * 104_729) % 90), width: 2112, height: 1188 }),
    )
  },
})

// The client's line, drawn once over the picture by the sequence, so it stays put through cuts.
const Caption = Video.view({
  name: "FinalFinalCaption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) =>
    h.group.transform({ scale: mix(0.85, 1, back(caption.age / 8)), origin: { x: width / 2, y: 990 } }).children(
      h.label
        .geometry({ x: width / 2, y: 1006 })
        .style({
          fontSize: 46,
          fill: white,
          anchor: "middle",
          box: { fill: night, padding: { x: 20, y: 14 }, radius: 14 },
        })
        .children(
          h.span
            .style({ fontSize: 24, fill: ink, box: { fill: lime, padding: { x: 16, y: 8 }, radius: 8 } })
            .children("CLIENT"),
          `  ${caption.text}`,
        ),
    ),
})

// Every shot draws from the one timeline, so it renders at the sequence's global frame.
const everyShot = VideoUI.shot(FinalFinal)

const section = (name: string, start: number, end: number) => ({
  name,
  durationInFrames: end - start,
  clips: voices
    .filter(({ frame }) => frame >= start && frame < end)
    .map((voice) => voiceClip({ ...voice, frame: voice.frame - start })),
  render: everyShot,
})

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps: video.fps },
    audio: soundtrack({ score: wav, voices: [] }),
    captions: { draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
    assets: {
      fonts: { Inter: inter, [monoFamily]: new URL("./assets/final-final/JetBrainsMono-Medium.ttf", import.meta.url) },
      defaultFont: "Inter",
      images: {
        orbit: new URL("./assets/final-final/orbit.png", import.meta.url),
        grain: new URL("./assets/final-final/grain.png", import.meta.url),
      },
    },
    scenes: [
      section("brief", 0, cut.space),
      section("orbit", cut.space, cut.undo),
      section("undo", cut.undo, cut.montage),
      section("montage", cut.montage, cut.delivery),
      section("delivery", cut.delivery, cut.release),
      section("release", cut.release, cut.stinger),
      section("stinger", cut.stinger, cut.end),
    ],
  }),
)
