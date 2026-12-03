import { Schema } from "effect"
import { Animation, Captions, Composition, Sequence, Speech, Video, VideoUI } from "corte"
import { AssetId } from "corte/Scene"
import { inter } from "../hello-video/settings.ts"
import { soundtrack } from "./corten-score.ts"
import { credits, fps, type Line, lines, logo, start, takes, transition, video } from "./corten-timeline.ts"

// ¡Corten! A day on set: every take tries to sell corte, the director cuts it, and one line of
// code fixes it for the next take. Freezing a frame is calling the view with an earlier frame.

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

const mono = "JetBrains Mono"
const grain = AssetId.make("grain")
const dailies = AssetId.make("dailies")
const { width, height } = video
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const ease = (value: number) => Animation.Easing.easeOut(clamp(value))
const easeIn = (value: number) => Animation.Easing.easeIn(clamp(value))
const back = (value: number) => Animation.Easing.backOut(clamp(value))
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress
const pad = (value: number, digits: number) => String(Math.max(0, Math.floor(value))).padStart(digits, "0")
const spring = (frame: number, delay: number, damping = 13) => Animation.spring({ frame, fps, delay, damping })

type TakeName = keyof typeof takes
const takeNumber = { first: 1, second: 2, third: 3, last: 4 } as const

const title = "Make videos in TypeScript, with Effect UI, and absolutely no browser."
const chips = [
  { text: "Video.view", fill: lime },
  { text: "h.stack", fill: solar },
  { text: "maxWidth", fill: lilac },
  { text: ".shadow()", fill: paper },
  { text: ".blend()", fill: orange },
  { text: "h.video", fill: lime },
  { text: "Skia", fill: solar },
]

// The fixes, as the director's script supervisor writes them down.
const notes: Record<Exclude<TakeName, "last">, ReadonlyArray<string>> = {
  first: ["  h.label.style({", "-   fontSize: 150,", "+   fontSize: 104,", "+   maxWidth: 1500,", "  })"],
  second: ["  h.group", "+   .shadow({ y: 26, blur: 22 })", "+   .blur(26)", '+   .blend("screen")'],
  third: ["- h.group.children(...chips)", "+ h.stack.row().gap(16)", "+   .children(...chips)"],
}

const tokenPattern = /"[^"]*"|\d+|[A-Za-z_]\w*|\s+|./g
const tokenColor = (token: string, previous: string) =>
  token.startsWith('"')
    ? lime
    : /^\d/.test(token)
      ? solar
      : previous === "."
        ? lilac
        : /^[A-Za-z_]/.test(token)
          ? white
          : muted

/** One line of a diff as styled runs: the marker, then each token in its color. */
const DiffRuns = (h: Video.H, line: string): ReadonlyArray<Video.Content | string> => {
  const marker = line.slice(0, 2)
  let previous = ""
  return [
    h.span.style({ fill: marker.startsWith("+") ? lime : marker.startsWith("-") ? red : muted }).children(marker),
    ...(line.slice(2).match(tokenPattern) ?? []).map((token) => {
      const fill = tokenColor(token, previous)
      previous = token
      return h.span.style({ fill }).children(token)
    }),
  ]
}

const Film = (h: Video.H, frame: number) => {
  const step = Math.floor(frame / 2)
  return h.image
    .source(grain)
    .geometry({ x: -((step * 7919) % 160), y: -((step * 104_729) % 90), width: 2112, height: 1188 })
}

const Vignette = (h: Video.H, strength: number) =>
  h.rect.geometry({ x: 0, y: 0, width, height }).style({
    fill: {
      kind: "radial",
      center: { x: width / 2, y: height / 2 },
      radius: 1200,
      radiusY: 675,
      stops: [
        { offset: 0.5, color: night, opacity: 0 },
        { offset: 1, color: night, opacity: strength },
      ],
    },
  })

/** The camera's viewfinder: corners, REC, the take, and the timecode. */
const Viewfinder = (h: Video.H, take: number, at: number) => {
  const corner = (x: number, y: number, dx: number, dy: number) => [
    h.rect.geometry({ x: dx > 0 ? x : x - 60, y: y - 2, width: 60, height: 4 }).style({ fill: white }),
    h.rect.geometry({ x: x - 2, y: dy > 0 ? y : y - 60, width: 4, height: 60 }).style({ fill: white }),
  ]
  const blink = Math.floor(at / 15) % 2 === 0
  return h.group.opacity(0.9).children(
    ...corner(64, 64, 1, 1),
    ...corner(width - 64, 64, -1, 1),
    ...corner(64, height - 64, 1, -1),
    ...corner(width - 64, height - 64, -1, -1),
    ...(blink ? [h.ellipse.geometry({ cx: 112, cy: 110, rx: 9, ry: 9 }).style({ fill: red })] : []),
    h.label.geometry({ x: 132, y: 119 }).style({ fontSize: 24, fill: white, family: mono }).children("REC"),
    h.label
      .geometry({ x: width - 112, y: 119 })
      .style({ fontSize: 24, fill: white, family: mono, anchor: "end" })
      .children(`TOMA ${take}`),
    h.label
      .geometry({ x: 112, y: height - 92 })
      .style({ fontSize: 22, fill: white, family: mono })
      .children(`TC 00:00:${pad(at / fps, 2)}:${pad(at % fps, 2)}`),
    h.label
      .geometry({ x: width - 112, y: height - 92 })
      .style({ fontSize: 22, fill: white, family: mono, anchor: "end" })
      .children(`${width}×${height} · ${fps} fps`),
  )
}

/** The clapperboard: rises into shot, claps, and is pulled out of it. */
const Clapper = (h: Video.H, take: number, at: number, enter: number, clap: number): ReadonlyArray<Video.Content> => {
  if (at > clap + 18) return []
  const rise = enter < 0 ? 1 : spring(at, enter, 14)
  const out = easeIn((at - clap - 5) / 12)
  const angle = at < clap - 6 ? -26 : at < clap ? -26 * (1 - easeIn((at - clap + 6) / 6)) : at === clap + 1 ? 3 : 0
  const stripes = (y: number) =>
    h.group.clip({ x: 0, y, width: 820, height: 62 }).children(
      h.rect.geometry({ x: 0, y, width: 820, height: 62 }).style({ fill: paper }),
      ...Array.from({ length: 12 }, (_, index) => {
        const x = index * 80 - 60
        return h.path
          .geometry({ d: `M ${x} ${y} L ${x + 40} ${y} L ${x + 80} ${y + 62} L ${x + 40} ${y + 62} Z` })
          .style({ fill: ink })
      }),
    )
  const cell = (x: number, label: string, value: string, size = 96) => [
    h.label
      .geometry({ x: x + 22, y: 192 })
      .style({ fontSize: 20, fill: muted, family: mono, letterSpacing: 2 })
      .children(label),
    h.label
      .geometry({ x: x + 22, y: 282 })
      .style({ fontSize: size, fill: paper })
      .children(value),
  ]
  return [
    h.group
      .translateBy({ x: 550, y: 410 + 760 * (1 - rise) + 820 * out })
      .transform({ rotation: -9 * out, origin: { x: 410, y: 220 } })
      .shadow({ x: 0, y: 24, blur: 20, color: "#000000", opacity: 0.55 })
      .children(
        stripes(-64),
        h.group.transform({ rotation: angle, origin: { x: 0, y: -66 } }).children(stripes(-130)),
        h.rect.geometry({ x: 0, y: 0, width: 820, height: 440, radius: 10 }).style({ fill: "#1A1826" }),
        h.rect.geometry({ x: 0, y: 150, width: 820, height: 2 }).style({ fill: paper, opacity: 0.4 }),
        h.rect.geometry({ x: 0, y: 300, width: 820, height: 2 }).style({ fill: paper, opacity: 0.4 }),
        h.rect.geometry({ x: 273, y: 152, width: 2, height: 148 }).style({ fill: paper, opacity: 0.4 }),
        h.rect.geometry({ x: 546, y: 152, width: 2, height: 148 }).style({ fill: paper, opacity: 0.4 }),
        h.rect.geometry({ x: 410, y: 302, width: 2, height: 138 }).style({ fill: paper, opacity: 0.4 }),
        h.label
          .geometry({ x: 22, y: 42 })
          .style({ fontSize: 20, fill: muted, family: mono, letterSpacing: 2 })
          .children("PRODUCCIÓN"),
        h.label
          .geometry({ x: 22, y: 126 })
          .style({ fontSize: 80, fill: paper })
          .children("corte", h.span.style({ fill: lime }).children(".")),
        h.label
          .geometry({ x: 798, y: 126 })
          .style({ fontSize: 26, fill: muted, family: mono, anchor: "end" })
          .children("29.11.26"),
        ...cell(0, "ESCENA", "1"),
        ...cell(273, "TOMA", String(take)),
        ...cell(546, "ROLLO", "A"),
        h.label
          .geometry({ x: 22, y: 342 })
          .style({ fontSize: 20, fill: muted, family: mono, letterSpacing: 2 })
          .children("DIRECCIÓN"),
        h.label.geometry({ x: 22, y: 404 }).style({ fontSize: 44, fill: paper }).children("TypeScript"),
        h.label
          .geometry({ x: 432, y: 342 })
          .style({ fontSize: 20, fill: muted, family: mono, letterSpacing: 2 })
          .children("CÁMARA"),
        h.label.geometry({ x: 432, y: 404 }).style({ fontSize: 44, fill: paper }).children("resvg · Skia"),
      ),
  ]
}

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

/** A rubber stamp slammed onto the frame. */
const Stamp = (h: Video.H, text: string, age: number, good: boolean) => {
  const slam = 1 + 1.6 * (1 - easeIn(age / 6))
  const color = good ? lime : red
  const label = h.label
    .geometry({ x: 0, y: 60 })
    .style({
      fontSize: 160,
      fill: color,
      anchor: "middle",
      letterSpacing: 4,
      box: {
        fill: good ? night : tint(red, 0.16),
        stroke: { color, width: 12 },
        padding: { x: 46, y: 16 },
        radius: 22,
      },
    })
    .children(text)
  return h.group
    .translateBy({ x: 800, y: 380 })
    .transform({ rotation: good ? -5 : -8, scale: slam })
    .shadow({ x: 0, y: 10, blur: 12, color: "#000000", opacity: 0.5 })
    .opacity(clamp(age / 2))
    .children(label)
}

/** The fix: the lines of code the next take is shot with. */
const Note = (h: Video.H, lines: ReadonlyArray<string>, age: number) => {
  const runs = lines.flatMap((line, index) => [...(index === 0 ? [] : ["\n"]), ...DiffRuns(h, line)])
  return h.stack
    .gap(12)
    .translateBy({ x: 1180 + 900 * (1 - ease(age / 14)), y: 640 })
    .children(
      h.label
        .geometry({ x: 0, y: 0 })
        .style({ fontSize: 22, fill: muted, family: mono })
        .children(
          h.span.style({ fill: ink, box: { fill: lime, padding: { x: 10, y: 4 }, radius: 6 } }).children("FIX"),
          "  Corten.ts",
        ),
      h.group.shadow({ x: 0, y: 18, blur: 18, color: "#000000", opacity: 0.6 }).children(
        h.label
          .geometry({ x: 0, y: 0 })
          .style({
            fontSize: 28,
            fill: white,
            family: mono,
            lineHeight: 1.5,
            box: { fill: night, stroke: { color: rule, width: 2 }, padding: { x: 28, y: 22 }, radius: 16 },
          })
          .children(...runs),
      ),
    )
}

const Chip = (h: Video.H, text: string, fill: string) =>
  h.label
    .geometry({ x: 0, y: 0 })
    .style({ fontSize: 30, fill: ink, family: mono, box: { fill, padding: { x: 18, y: 9 }, radius: 10 } })
    .children(text)

/** Lights you only get on a film set: blurred bokeh and a leak of warm light across the lens. */
const Atmosphere = (h: Video.H, at: number): ReadonlyArray<Video.Content> => [
  h.rect.geometry({ x: 0, y: 0, width, height }).style({
    fill: {
      kind: "radial",
      center: { x: 1250, y: 380 },
      radius: 1400,
      radiusY: 900,
      stops: [
        { offset: 0, color: "#2E2163" },
        { offset: 1, color: night },
      ],
    },
  }),
  h.group
    .blur(26)
    .opacity(0.75)
    .children(
      ...[violet, orange, lilac, solar, violet, lilac, orange, violet].map((fill, index) => {
        const drift = at / 50 + index * 1.7
        return h.ellipse
          .geometry({
            cx: 1080 + 640 * Math.sin(index * 2.4) + 40 * Math.sin(drift),
            cy: 300 + 260 * Math.cos(index * 1.9) + 30 * Math.cos(drift),
            rx: 44 + ((index * 37) % 70),
            ry: 44 + ((index * 37) % 70),
          })
          .style({ fill, opacity: 0.45 })
      }),
    ),
  h.group.blend("screen").children(
    h.ellipse.geometry({ cx: mix(-200, 900, at / 220), cy: 180, rx: 900, ry: 520 }).style({
      fill: {
        kind: "radial",
        center: { x: mix(-200, 900, at / 220), y: 180 },
        radius: 900,
        radiusY: 520,
        stops: [
          { offset: 0, color: orange, opacity: 0.55 },
          { offset: 1, color: orange, opacity: 0 },
        ],
      },
    }),
  ),
]

const Letterbox = (h: Video.H, progress: number): ReadonlyArray<Video.Content> => [
  h.rect.geometry({ x: 0, y: 0, width, height: 110 * progress }).style({ fill: "#000000" }),
  h.rect.geometry({ x: 0, y: height - 110 * progress, width, height: 110 * progress }).style({ fill: "#000000" }),
]

/** What the camera sees at a frame of a take, before any "¡Corten!". */
const Picture = (h: Video.H, take: TakeName, at: number) => {
  const plan = takes[take]
  const rolling = at - plan.clap
  const number = takeNumber[take]
  const enter = take === "first" ? 4 : -1
  const kicker = (fill: string, x: number, y: number, anchor: "start" | "middle") =>
    h.label
      .geometry({ x, y })
      .style({ fontSize: 26, fill, family: mono, letterSpacing: 6, anchor, opacity: ease((rolling - 4) / 10) })
      .children("INTRODUCING")
  const subject = (() => {
    switch (take) {
      // Too long for one line, and nothing told it to wrap.
      case "first":
        return [
          h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: ink }),
          ...(rolling < 0
            ? []
            : [
                kicker(lime, 116, 470, "start"),
                h.label
                  .geometry({ x: mix(-2600, 110, spring(at, plan.clap + 6, 15)), y: 610 })
                  .style({ fontSize: 150, fill: white })
                  .children(title),
              ]),
          Vignette(h, 0.5),
        ]
      // It fits now. It's also gray.
      case "second":
        return [
          h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#3A3846" }),
          ...(rolling < 0
            ? []
            : [
                kicker("#B9B6C4", width / 2, 286, "middle"),
                h.label
                  .geometry({ x: width / 2, y: 410 })
                  .style({
                    fontSize: 104,
                    fill: "#E8E6EF",
                    anchor: "middle",
                    maxWidth: 1500,
                    lineHeight: 1.1,
                    opacity: ease((rolling - 6) / 12),
                  })
                  .children(title),
              ]),
        ]
      case "third":
      case "last": {
        const ready = take === "last"
        const settle = ease((rolling - 4) / 18)
        return [
          ...Atmosphere(h, at),
          ...(rolling < 0
            ? []
            : [
                kicker(lime, 120, 236, "start"),
                h.group
                  .shadow({ x: 0, y: 26, blur: 22, color: "#000000", opacity: 0.75 })
                  .transform({ scale: mix(1.05, 1, settle), origin: { x: 120, y: 450 } })
                  .opacity(settle)
                  .children(
                    h.label
                      .geometry({ x: 120, y: 340 })
                      .style({ fontSize: 104, fill: white, maxWidth: 1050, lineHeight: 1.08 })
                      .children(
                        "Make videos in ",
                        h.span.style({ fill: lime }).children("TypeScript"),
                        ", with Effect UI, and absolutely no browser.",
                      ),
                  ),
                ...(ready
                  ? [
                      // A line that draws itself under the last word, a dash as long as the curve.
                      h.path
                        .geometry({ d: "M 116 818 C 230 838 400 836 610 806" })
                        .style({
                          stroke: {
                            color: lime,
                            width: 9,
                            cap: "round",
                            dash: [560, 560],
                            dashOffset: 560 * (1 - ease((rolling - 30) / 22)),
                          },
                        }),
                      // The dailies on the director's monitor: the last trailer, played back.
                      h.group.translateBy({ x: 1240 + 700 * (1 - spring(at, plan.clap + 10, 16)), y: 292 }).children(
                        h.label
                          .geometry({ x: 0, y: -18 })
                          .style({ fontSize: 20, fill: white, family: mono })
                          .children(
                            h.span.style({ fill: red }).children("● "),
                            "PLAYBACK  ",
                            h.span.style({ fill: muted }).children("final-final.mp4"),
                          ),
                        h.group
                          .shadow({ x: 0, y: 20, blur: 24, color: "#000000", opacity: 0.6 })
                          .children(
                            h.rect
                              .geometry({ x: 0, y: 0, width: 560, height: 330, radius: 16 })
                              .style({ fill: night, stroke: { color: lilac, width: 3 } }),
                          ),
                        h.group.clip({ x: 12, y: 12, width: 536, height: 306, radius: 8 }).children(
                          h.video
                            .source(dailies)
                            .time(Math.max(0, rolling - 10) / fps)
                            .geometry({ x: 12, y: 12, width: 536, height: 306 })
                            .style({ fit: "cover" }),
                        ),
                      ),
                      // Every chip in its place: the stack lays them out.
                      h.stack
                        .row()
                        .gap(16)
                        .align("center")
                        .justify("center")
                        .translateBy({ x: width / 2, y: 890 + 30 * (1 - ease((rolling - 24) / 14)) })
                        .children(
                          ...chips.map(({ text, fill }, index) =>
                            h.group.opacity(ease((rolling - 24 - index * 3) / 8)).children(Chip(h, text, fill)),
                          ),
                        ),
                    ]
                  : // Every chip dropped on the same spot.
                    chips.map(({ text, fill }, index) => {
                      const fall = easeIn((rolling - 34 - index * 4) / 12)
                      return h.group
                        .translateBy({ x: 960 + (index - 3) * 22, y: mix(-120, 846 + (index % 3) * 10, fall) })
                        .transform({ rotation: ((index % 2 === 0 ? 14 : -11) * (index - 2.5)) / 2.5 })
                        .children(
                          h.label
                            .geometry({ x: 0, y: 0 })
                            .style({
                              fontSize: 30,
                              fill: ink,
                              family: mono,
                              anchor: "middle",
                              box: { fill, padding: { x: 18, y: 9 }, radius: 10 },
                            })
                            .children(text),
                        )
                    })),
              ]),
          ...Letterbox(h, ease((rolling - 2) / 16)),
          Vignette(h, 0.55),
        ]
      }
    }
  })()
  return h.group(...subject, Viewfinder(h, number, at), ...Clapper(h, number, at, enter, plan.clap))
}

const shake = (age: number, strength: number) => {
  if (age < 0 || age > 14) return { x: 0, y: 0 }
  const kick = (1 - age / 14) ** 2 * strength
  return { x: Math.sin(age * 2.9) * 16 * kick, y: Math.cos(age * 3.7) * 9 * kick }
}

const Take = Video.view({
  name: "Take",
  props: Schema.Struct({ take: Schema.Literals(["first", "second", "third", "last"]) }),
  reads: { time: Video.Time },
  view: (h, { take }) => {
    const { frame } = h.reads.time
    const plan = takes[take]
    const good = take === "last"
    // The last take plays on to its stamp; the others stop dead on "¡Corten!".
    const freeze = good ? plan.stamp : plan.cut
    const frozen = frame >= freeze
    const clapShake = shake(frame - plan.clap, 0.6)
    const stampShake = shake(frame - plan.stamp, good ? 0.7 : 1.2)
    const punch = frozen ? 1 + 0.05 * ease((frame - freeze) / 6) : 1
    const fix = take === "last" ? undefined : notes[take]
    return h.group(
      h.group
        .translateBy({ x: clapShake.x + stampShake.x, y: clapShake.y + stampShake.y })
        .transform({ scale: punch, origin: { x: width / 2, y: height / 2 } })
        .children(Picture(h, take, Math.min(frame, freeze))),
      // The clap's flash, and the freeze: black and white, a little darker.
      ...(frame >= plan.clap && frame < plan.clap + 4
        ? [
            h.rect
              .geometry({ x: 0, y: 0, width, height })
              .style({ fill: white, opacity: 0.45 * (1 - (frame - plan.clap) / 4) }),
          ]
        : []),
      ...(frozen && !good
        ? [
            h.group
              .blend("saturation")
              .children(h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#808080" })),
            h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: night, opacity: 0.3 }),
          ]
        : []),
      Film(h, frame),
      ...(frame >= plan.stamp ? [Stamp(h, good ? "¡ESA VA!" : "¡CORTEN!", frame - plan.stamp, good)] : []),
      ...(fix !== undefined && "note" in plan && frame >= plan.note ? [Note(h, fix, frame - plan.note)] : []),
    )
  },
})

const roles = [
  ["DIRECTED BY", "TypeScript"],
  ["STARRING", "Effect UI"],
  ["SCREENPLAY", "Video.view"],
  ["BLOCKING", "h.stack"],
  ["LIGHTING", '.blend("screen")'],
  ["DRAMA", ".shadow() & .blur()"],
  ["SUBTITLES", "VideoUI.overlay"],
  ["PLAYBACK", "h.video"],
  ["CINEMATOGRAPHY", "resvg & Skia"],
  ["SOUND", "FFmpeg"],
  ["THE DIRECTOR'S VOICE", "Speech.say · Supertonic 3 (AI)"],
  ["CATERING", "Bun"],
] as const

const Credits = Video.view({
  name: "Credits",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    // The roll stops with "corte." on center; then the iris closes on it.
    const rolled = Math.min(frame, credits.irisFrom)
    const end = 600 + 9 * (credits.irisFrom - rolled)
    const radius = Animation.interpolate(
      frame,
      [
        [credits.irisFrom, 1300],
        [credits.irisFrom + 34, 0],
      ],
      "easeIn",
    )
    const space = (size: number) =>
      h.rect.geometry({ x: 0, y: 0, width: 2, height: size }).style({ fill: night, opacity: 0 })
    // A fixed-width row keeps every role's divider on the center line.
    const row = (role: string, name: string) =>
      h.group(
        h.rect.geometry({ x: -760, y: -44, width: 1520, height: 58 }).style({ fill: night, opacity: 0 }),
        h.label
          .geometry({ x: -26, y: 0 })
          .style({ fontSize: 26, fill: muted, family: mono, letterSpacing: 4, anchor: "end" })
          .children(role),
        h.label.geometry({ x: 26, y: 0 }).style({ fontSize: 38, fill: white }).children(name),
      )
    const roll = h.stack
      .gap(18)
      .align("center")
      .justify("end")
      .translateBy({ x: width / 2, y: end })
      .children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 130, fill: white }).children("¡Corten!"),
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 32, fill: lilac }).children("a corte production"),
        space(64),
        ...roles.map(([role, name]) => row(role, name)),
        space(64),
        h.label
          .geometry({ x: 0, y: 0 })
          .style({ fontSize: 34, fill: muted, anchor: "middle", lineHeight: 1.35 })
          .children("No browsers were harmed\nin the making of this film."),
        space(90),
        h.label
          .geometry({ x: 0, y: 0 })
          .style({ fontSize: 110, fill: white })
          .children("corte", h.span.style({ fill: lime }).children(".")),
      )
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#000000" }),
      ...(radius <= 0
        ? []
        : [
            h.group(
              h.mask(h.ellipse.geometry({ cx: width / 2, cy: 535, rx: radius, ry: radius }).style({ fill: "#FFFFFF" })),
              h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: night }),
              ...Atmosphere(h, frame + 200).slice(2),
              roll,
              Vignette(h, 0.6),
              Film(h, frame),
            ),
          ]),
    )
  },
})

const Logo = Video.view({
  name: "Logo",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    // "¡Corten!" — and it does, mid-shot.
    if (frame >= logo.cut) return h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#000000" })
    const pop = back(frame / 9)
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: night }),
      h.group.transform({ scale: mix(1.3, 1, pop), origin: { x: width / 2, y: 520 } }).children(
        h.label
          .geometry({ x: width / 2, y: 610 })
          .style({ fontSize: 300, fill: white, anchor: "middle" })
          .children("corte", h.span.style({ fill: lime }).children(".")),
      ),
      h.label
        .geometry({ x: width / 2, y: 712 })
        .style({ fontSize: 46, fill: lilac, anchor: "middle", opacity: ease((frame - 6) / 8) })
        .children("TypeScript in. MP4 out."),
      Vignette(h, 0.6),
      Film(h, frame),
    )
  },
})

// The director's lines, subtitled once over the picture, cuts and wipes included.
const DirectorCaption = Video.view({
  name: "DirectorCaption",
  props: Schema.Struct({ caption: Captions.Active, hidden: Schema.Boolean }),
  view: (h, { caption, hidden }) =>
    hidden
      ? h.group()
      : h.group.transform({ scale: mix(0.86, 1, back(caption.age / 7)), origin: { x: width / 2, y: 1000 } }).children(
          h.label
            .geometry({ x: width / 2, y: 1012 })
            .style({
              fontSize: 42,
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
                  box: { fill: orange, padding: { x: 14, y: 7 }, radius: 8 },
                })
                .children("DIRECTORA"),
              `  ${caption.text}`,
            ),
        ),
})

// The director's lines, said in Spanish by a synthesized voice on this machine, subtitled in English.
const voices = (list: ReadonlyArray<Line>) =>
  list.map(({ text, frame, caption }) =>
    Speech.say(text, { startFrame: frame, language: "es", voice: "F1", gain: 1.6, caption }),
  )

const shot = (take: TakeName) => VideoUI.shot(Take, () => ({ take }))
const wipe = { kind: "wipe", durationInFrames: transition.wipe } as const

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps },
    audio: soundtrack,
    captions: {
      lingerFrames: 8,
      draw: VideoUI.overlay(DirectorCaption, (caption, at) => ({ caption, hidden: at.frame >= start.logo + logo.cut })),
    },
    assets: {
      fonts: { Inter: inter, [mono]: new URL("./assets/final-final/JetBrainsMono-Medium.ttf", import.meta.url) },
      defaultFont: "Inter",
      images: { grain: new URL("./assets/final-final/grain.png", import.meta.url) },
      videos: { dailies: new URL("./assets/corten/dailies.mp4", import.meta.url) },
    },
    scenes: [
      {
        name: takes.first.name,
        durationInFrames: takes.first.durationInFrames,
        clips: voices(lines.first),
        render: shot("first"),
      },
      {
        name: takes.second.name,
        durationInFrames: takes.second.durationInFrames,
        transition: wipe,
        clips: voices(lines.second),
        render: shot("second"),
      },
      {
        name: takes.third.name,
        durationInFrames: takes.third.durationInFrames,
        transition: wipe,
        clips: voices(lines.third),
        render: shot("third"),
      },
      {
        name: takes.last.name,
        durationInFrames: takes.last.durationInFrames,
        transition: wipe,
        clips: voices(lines.last),
        render: shot("last"),
      },
      {
        name: credits.name,
        durationInFrames: credits.durationInFrames,
        transition: { kind: "fade", durationInFrames: credits.fade },
        render: VideoUI.shot(Credits),
      },
      {
        name: logo.name,
        durationInFrames: logo.durationInFrames,
        clips: voices(lines.logo),
        render: VideoUI.shot(Logo),
      },
    ],
  }),
)
