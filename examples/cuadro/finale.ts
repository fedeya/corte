import { Easing, Animation, Moment, Scene, Space, Text, Video } from "corte-video"
import { Duration, Result, Schema } from "effect"
import { type Ctx, clamp01, cycle, Film, full, lerp, type Part, Stamp, type Token, Typed } from "./look.ts"
import { Stage, type StageThing } from "./sources.ts"
import { type Era, eras, height, width } from "./timeline.ts"
import { Black, Bold, Fell, FellItalic, Mono } from "./fonts.ts"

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

/**
 * Where the playhead jumps while the narrator speaks: anywhere before today, instantly. Each point
 * is a frame of the film, by its number, and when the playhead is on it: a jump every 0.4 seconds
 * or so.
 */
const jumps: Animation.Track<Video.Edge> = [
  ["0 seconds", 0],
  ["0.6 seconds", 0],
  ["1.1 seconds", 1940],
  ["1.5 seconds", 160],
  ["1.9 seconds", 1290],
  ["2.3 seconds", 610],
  ["2.7 seconds", 1730],
  ["3.1 seconds", 960],
  ["3.5 seconds", 1500],
  ["3.9 seconds", 1979],
]

/** The frame of the film the playhead is on. */
const scrub = (now: Video.Now) => Math.round(Animation.interpolate(now, jumps, { easing: Easing.easeInOut }))

const yearAt = (ctx: Ctx, at: Moment.Moment) =>
  [...eras].reverse().find(({ name }) => Moment.isGreaterThanOrEqualTo(at, ctx.placed(name).start))?.year ?? 1878

/** The film drawn at a frame, as the frame lays it out, shrunk to `width` wide in a box with rounded corners. */
const Thumbnail = (
  h: Video.H,
  key: string,
  draw: Video.Content,
  size: { width: number; height: number },
  radius = 16,
) =>
  h.group
    .geometry(size)
    .style({ fill: "#000000", clip: { x: 0, y: 0, width: "100%", height: "100%", radius } })
    .children(
      h.group
        .style({ transform: { origin: "start", scale: size.width / width } })
        .children(Video.sized(h, { key, width, height }, () => draw)),
    )

/** A year on a tag, in a corner of a thumbnail. */
const Tag = (h: Video.H, year: string, fill: string, padding: { x: number; y: number }, radius: number) =>
  h.group
    .overlap({ padding })
    .style({ fill, radius })
    .children(h.label.style({ fontSize: 22, fill: night, font: Mono }).children(year))

/** The eras on the wall, and how many seconds into itself each is when the wall comes up. */
const wall: ReadonlyArray<readonly [Era, number]> = [
  ["horse", 5.7],
  ["jam", 5.8],
  ["moon", 2.7],
  ["talkie", 3.2],
  ["color", 2.3],
  ["tv", 5],
  ["pixels", 3.2],
  ["demo", 3.3],
  ["triangles", 2.3],
]

const cardIn: Video.Window = { length: "0.6 seconds" }
const slamPunch = Easing.spring({ overshoot: 0.33 })

/** The four slams, one a beat: no camera, no browser, no GPU, just TypeScript. */
export const NowMarks = Schema.Struct({
  /** The code gives way to the wall of eras. */
  wall: Moment.Moment,
  camera: Moment.Moment,
  browser: Moment.Moment,
  gpu: Moment.Moment,
  typescript: Moment.Moment,
  /** The wall goes dark for the setup. */
  setup: Moment.Moment,
  /** The narrator sets it up: "And in Spanish, a cut is called…" */
  spanish: Moment.Range,
})

export const Now: Part<typeof NowMarks.Type> = (h, now, ctx, marks) => {
  // What shakes is new on every frame.
  const frame = Video.frame(now)
  // What each slam says, the last first.
  const slams = [
    { mark: marks.typescript, text: "JUST TYPESCRIPT." },
    { mark: marks.gpu, text: "NO GPU." },
    { mark: marks.browser, text: "NO BROWSER." },
    { mark: marks.camera, text: "NO CAMERA." },
  ] as const
  // A night with a violet glow, ruled every 120 pixels.
  const backdrop = h.group
    .geometry(full)
    .style({ fill: night })
    .children(
      h.rect
        .style({
          fill: Scene.Gradient.Radial({
            center: { x: "68%", y: "52%" },
            radius: 1100,
            stops: [
              { offset: 0, color: violet, opacity: 0.32 },
              { offset: 1, color: violet, opacity: 0 },
            ],
          }),
        })
        .geometry(full),
      ...Array.from({ length: 17 }, (_, index) =>
        h.rect
          .geometry({ at: { x: index * 120, y: 0 }, width: 1, height: "fill" })
          .style({ fill: "#FFFFFF", opacity: 0.04 }),
      ),
      ...Array.from({ length: 10 }, (_, index) =>
        h.rect
          .geometry({ at: { x: 0, y: index * 120 }, width: "fill", height: 1 })
          .style({ fill: "#FFFFFF", opacity: 0.04 }),
      ),
    )
  // Today, the code: a view that draws the film from a frame number, typed at 72 characters a
  // second from a quarter of a second in.
  if (!Video.within(now, { start: marks.wall })) {
    let left = Math.max(0, (now.age - 0.25) * 72)
    const lines = code.map((tokens) => {
      const count = Math.min(
        left,
        tokens.reduce((sum, [chunk]) => sum + chunk.length, 0),
      )
      left -= count
      return h.label
        .style({ fontSize: 31, fill: plain, font: Mono })
        .children(...(count === 0 ? [" "] : Typed(h, tokens, count)))
    })
    const card = Animation.progress(now, cardIn, { easing: Easing.backOut })
    // The frame the playhead is on, by its number, and the moment of the film it is.
    const on = scrub(now)
    const at = Moment.fromFrameUnsafe(on, now.fps)
    const frames = Moment.toFrame(ctx.end, now.fps)
    const length = Moment.toSeconds(ctx.end)
    const screen = { width: 704, height: 396 }
    // The editor, sliding in from the left: its window's buttons and name, and the code typed in it.
    const editor = h.group
      .geometry({ width: 975, height: 420 })
      .column({ gap: 46, padding: { x: 32, top: 26 } })
      .style({
        fill: "#14121C",
        stroke: { color: "#2A2638", width: 2 },
        radius: 22,
        opacity: card,
        translate: { x: -120 * (1 - card), y: 0 },
        shadow: { x: 0, y: 24, blur: 40, color: "#000000", opacity: 0.55 },
      })
      .children(
        h.group.geometry({ width: "fill" }).children(
          h.group
            .geometry({ align: { y: "center" } })
            .row({ gap: 14 })
            .children(
              ...[coral, "#FFC83D", "#4ADE80"].map((fill) =>
                h.ellipse.geometry({ width: 16, height: 16 }).style({ fill }),
              ),
            ),
          h.label.geometry({ align: "center" }).style({ fontSize: 22, fill: muted, font: Mono }).children("history.ts"),
        ),
        h.group.column({ gap: 18, padding: { left: 18 } }).children(...lines),
      )
    // The frame it draws, as the playhead jumps about the film, under its number.
    const player = h.group
      .geometry({ width: screen.width })
      .column({ gap: 0 })
      .style({
        opacity: Animation.progress(now, { start: "0.3 seconds", length: "0.35 seconds" }, { easing: Easing.easeOut }),
      })
      .children(
        h.label.style({ fontSize: 26, fill: lilac, font: Bold, letterSpacing: 8 }).children("FRAME"),
        h.label
          .style({ fontSize: 132, fill: cream, font: Mono })
          .children(String(on).padStart(4, "0"), h.span.style({ fontSize: 44, fill: muted }).children(` / ${frames}`)),
        h.group
          .style({ shadow: { x: 0, y: 20, blur: 36, color: "#000000", opacity: 0.6 } })
          .children(
            Thumbnail(h, "now", ctx.film(h, at), screen),
            h.group
              .overlap({ padding: { left: 8, top: 14 } })
              .children(Tag(h, String(yearAt(ctx, at)), lime, { x: 10, y: 5 }, 6)),
          ),
        // The film's timeline: where each era starts, and the playhead.
        h.group
          .geometry({ width: "fill", height: 48 })
          .overlap({ padding: { top: 34 } })
          .children(
            h.rect.geometry({ align: { y: "center" }, width: "fill", height: 4 }).style({ fill: "#2A2638", radius: 2 }),
            ...eras.map(({ name }) =>
              h.rect
                .geometry({
                  at: { x: `${(Moment.toSeconds(ctx.placed(name).start) / length) * 100}%`, y: "50%" },
                  anchor: "center",
                  width: 2,
                  height: 24,
                })
                .style({ fill: muted }),
            ),
            h.rect
              .geometry({ at: { x: `${(on / frames) * 100}%`, y: "50%" }, anchor: "center", width: 6, height: 48 })
              .style({ fill: lime, radius: 3 }),
          ),
      )
    return h.group.geometry(full).children(
      backdrop,
      h.group
        .geometry(full)
        .row({ gap: 39, align: "center", justify: "center", padding: { top: 30 } })
        .children(editor, player),
      Stamp(h, now, ctx, { text: "2026", font: Black, fill: cream }),
    )
  }
  // Every frame you just saw: the wall of eras, all playing, each round and round from where it was.
  const walled = Video.since(now, marks.wall)
  const out = Animation.progress(now, { start: marks.wall, length: "1.8 seconds" }, { easing: Easing.easeInOut })
  const scale = lerp(3.2, 0.9, out)
  const tile = { width: 600, height: 337.5 }
  const tiles = wall.map(([era, into], index) => {
    const { start, end } = ctx.placed(era)
    const length = Duration.toSeconds(Moment.distance(start, end))
    const playing = Moment.add(start, Duration.seconds(cycle(into + walled, length) * length))
    return h.group(
      Thumbnail(h, `wall ${index}`, ctx.film(h, playing), tile, 14),
      h.group
        .geometry(full)
        .overlap({ padding: { left: 8, bottom: 9 }, align: { x: "start", y: "end" } })
        .children(Tag(h, String(eras.find(({ name }) => name === era)?.year ?? ""), cream, { x: 8, y: 4 }, 5)),
    )
  })
  // The wall dims under the words and goes dark for the setup, each a moment ahead of its beat, so
  // the beat lands on a picture already giving way.
  const dim = Animation.progress(
    now,
    { start: Moment.subtract(marks.camera, "0.15 seconds"), length: "0.2 seconds" },
    { easing: Easing.easeOut },
  )
  const setup = Video.within(now, { start: marks.setup })
  const dark = Animation.progress(
    now,
    { start: Moment.subtract(marks.setup, "0.05 seconds"), length: "0.3 seconds" },
    { easing: Easing.easeOut },
  )
  // The last slam to have landed: it punches in, and the picture shakes under it and settles.
  const slam = setup ? undefined : slams.find(({ mark }) => Video.within(now, { start: mark }))
  const punch =
    slam === undefined
      ? 0
      : Animation.progress(now, { start: slam.mark, length: "0.83 seconds" }, { easing: slamPunch })
  const shake = slam === undefined ? 0 : 16 * Math.exp(-Video.since(now, slam.mark) * 7.5)
  // As the narrator starts his line, the word comes up, and grows a little until the cut; a second
  // in, where he says it, it's struck through.
  const word = Moment.add(marks.spanish.start, "0.1 seconds")
  const cut = Animation.progress(now, { start: word, length: "0.4 seconds" }, { easing: Easing.easeOut })
  const grow = Animation.progress(now, { start: word })
  const strike = Animation.progress(
    now,
    { start: Moment.add(marks.spanish.start, "1 second"), length: "0.35 seconds" },
    { easing: Easing.easeInOut },
  )
  return h.group.geometry(full).children(
    backdrop,
    h.group
      .geometry(full)
      .style({
        opacity: 1 - dark,
        translate: { x: shake * Animation.noise(frame, 71), y: shake * Animation.noise(frame, 72) },
      })
      .children(
        // The wall zooms out from its middle tile, and dims under the words.
        h.group
          .geometry({ align: "center", width: 3 * tile.width + 2 * 30 })
          .grid({ columns: 3, gap: 30 })
          .style({ blur: 5 * dim, color: { brightness: 1 - 0.68 * dim }, transform: { scale, rotation: -3 * dim } })
          .children(...tiles),
        ...(slam === undefined
          ? []
          : [
              // A tenth of a second of light as each lands.
              ...(Video.within(now, { start: slam.mark, length: "0.1 seconds" })
                ? [h.rect.style({ fill: "#FFFFFF", opacity: 0.22 }).geometry(full)]
                : []),
              h.group
                .geometry(full)
                .overlap({ align: "center", padding: { top: 22 } })
                .children(
                  h.group.style({ transform: { scale: lerp(1.7, 1, punch), skewX: -8 } }).children(
                    slam.text === "JUST TYPESCRIPT."
                      ? h.group
                          .overlap({ padding: { x: 40, y: 18 } })
                          .style({ fill: "#3178C6", radius: 18 })
                          .children(h.label.style({ fontSize: 170, fill: "#FFFFFF", font: Black }).children(slam.text))
                      : h.label.style({ fontSize: 200, fill: cream, font: Black }).children(slam.text),
                  ),
                ),
            ]),
      ),
    // In Spanish, a cut is called…
    ...(!Video.within(now, { start: word })
      ? []
      : [
          h.group
            .geometry({ align: "center" })
            .style({ opacity: cut, transform: { scale: lerp(0.9, 1, cut) + 0.04 * grow } })
            .children(
              h.label.style({ fontSize: 280, fill: cream, font: Black }).children("cut"),
              // Struck through.
              h.path
                .geometry({ align: "center" })
                .source("M 0 0 L 580 0")
                .style({
                  stroke: { color: coral, width: 26, cap: "round", dash: [600, 600], dashOffset: 600 * (1 - strike) },
                }),
            ),
        ]),
    ...(setup ? [] : [Stamp(h, now, ctx, { text: "2026", font: Black, fill: cream })]),
  )
}

// ¡Corte! ---------------------------------------------------------------------------------------

const letters = ["c", "o", "r", "t", "e"] as const
const letterScale = 2.1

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
    .source(
      `M -10 -10 L ${width + 10} -10 L ${width + 10} ${height + 10} L -10 ${height + 10} Z ` +
        `M ${center.x - radius} ${center.y} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`,
    )
    .style({ fill: "#000000" })

/** A letter of the name: when it drops, and when it lands, where its sound is. */
const Fall = Schema.Struct({ drop: Moment.Moment, land: Moment.Moment })

/** The moments of the name: each letter's fall, how to get it clicking in, and the picture closing. */
export const CorteMarks = Schema.Struct({
  letters: Schema.Tuple([Fall, Fall, Fall, Fall, Fall]),
  install: Moment.Moment,
  ending: Moment.Moment,
})

const letterDrop = Easing.spring({ overshoot: 0.28 })
const chipPop = Easing.spring({ overshoot: 0.2 })

export const Corte: Part<typeof CorteMarks.Type> = (h, now, ctx, marks) => {
  // What shakes and flickers is new on every frame.
  const frame = Video.frame(now)
  const seconds = now.age
  const ended = Video.within(now, { start: marks.ending })
  // The picture flashes while the last letter falls.
  const flash: Video.Window = { start: marks.letters[4].drop, end: marks.letters[4].land }
  // Where each letter stands, from the font the model was cut from: the word is centered.
  const advance = letters.map((letter) =>
    Result.match(Text.layout(letter, { fonts: ctx.fonts, fontSize: 1, font: Black }), {
      onSuccess: ({ width }) => width,
      onFailure: () => 0,
    }),
  )
  const word = advance.reduce((sum, value) => sum + value, 0)
  const centers = advance.map(
    (value, index) =>
      (advance.slice(0, index).reduce((sum, other) => sum + other, 0) + value / 2 - word / 2) * letterScale,
  )
  // The camera drifts round the name from a second in until the picture starts to close.
  const drift = Animation.progress(now, { start: "1 second", end: marks.ending }, { easing: Easing.easeInOut })
  const azimuth = (16 * Math.sin(drift * Math.PI * 1.2) * Math.PI) / 180
  const distance = lerp(9.4, 8.4, drift)
  const camera: Space.Camera = {
    position: [distance * Math.sin(azimuth), lerp(0.8, 1.5, drift), distance * Math.cos(azimuth)],
    target: [0, 0.2, 0],
    projection: { kind: "perspective", fov: 32 },
  }
  // Each letter passes its place where its sound is, and settles there.
  const landings = marks.letters.map(({ land }) => land)
  const things: ReadonlyArray<StageThing> = [
    Stage.mesh.source("box").position([0, -0.06, 0]).scale([60, 0.1, 60]).material({ color: "#1A1430" }),
    ...letters.flatMap((mesh, index): ReadonlyArray<StageThing> => {
      const letter = marks.letters[index]
      if (letter === undefined) return []
      const fall = Animation.progress(now, { start: letter.drop, length: "0.77 seconds" }, { easing: letterDrop })
      return [
        Stage.mesh
          .source(mesh)
          .position([0, 4.5 * (1 - fall), 0])
          .rotation([-30 * (1 - fall), 0, 0])
          .scale(letterScale)
          .material({ color: cream }),
      ]
    }),
  ]
  // The floor shakes for 0.4 seconds from each landing, dying away.
  const shake =
    14 *
    Math.max(
      ...landings.map((landed) =>
        Video.within(now, { start: landed, length: "0.4 seconds" }) ? Math.exp(-Video.since(now, landed) * 7.5) : 0,
      ),
    )
  const box = { x: 0, y: 0, width, height }
  // And dust puffs out to both sides of it for 0.8 seconds, in pixels a second.
  const dust = landings.flatMap((landed, index) => {
    const puffing: Video.Window = { start: landed, length: "0.8 seconds" }
    if (!Video.within(now, puffing)) return []
    const age = Video.since(now, landed)
    return Array.from({ length: 8 }, (_, puff) => {
      const side = puff % 2 === 0 ? 1 : -1
      const base = Space.project(camera, box, [(centers[index] ?? 0) + side * 0.25, 0.02, 0.2])
      if (base === undefined) return []
      const speed = 90 + Animation.random(81, index, puff) * 180
      return [
        h.ellipse
          .geometry({
            at: { x: base.x + side * speed * age, y: base.y - age * (30 + Animation.random(82, index, puff) * 60) },
            anchor: "center",
            width: 2 * (8 + age * 30),
            height: 2 * (6 + age * 21),
          })
          .style({ fill: lilac, opacity: 0.5 * (1 - Animation.progress(now, puffing)) }),
      ]
    }).flat()
  })
  const beams = [-1, 0, 1].map((side) =>
    h.group
      .geometry({ at: { x: 960 + side * 620, y: -120 } })
      .style({ transform: { origin: { x: 0, y: 0 }, rotation: side * 18 + 7 * Math.sin(seconds + side) } })
      .children(
        h.path.source("M -40 0 L 40 0 L 260 1300 L -260 1300 Z").style({
          fill: Scene.Gradient.Linear({
            from: { x: 0, y: 0 },
            to: { x: 0, y: 1300 },
            stops: [
              { offset: 0, color: "#FFFFFF", opacity: 0.22 },
              { offset: 1, color: "#FFFFFF", opacity: 0 },
            ],
          }),
        }),
      ),
  )
  // Motes rise through the beams, each at its own speed, in pixels a second.
  const motes = Array.from({ length: 70 }, (_, index) => {
    const risen = seconds * (18 + 30 * Animation.random(83, index, 2))
    const y = (((Animation.random(83, index, 1) * height - risen) % height) + height) % height
    return h.ellipse
      .geometry({
        at: { x: Animation.random(83, index, 0) * width + 30 * Animation.noise(seconds * 0.6, index), y: y },
        anchor: "center",
        width: 4.4,
        height: 4.4,
      })
      .style({ fill: cream, opacity: 0.35 })
  })
  const tagline = Animation.progress(now, { start: "2.2 seconds", length: "0.6 seconds" }, { easing: Easing.backOut })
  const install = Animation.progress(now, { start: marks.install, length: "0.6 seconds" }, { easing: Easing.backOut })
  // The ending: the picture turns to old film, an iris closes on it, shut a second in, and the end
  // card comes up just after.
  const ending = Animation.progress(now, { start: marks.ending, length: "0.6 seconds" }, { easing: Easing.easeInOut })
  const closes = Moment.add(marks.ending, "0.15 seconds")
  const shut = Moment.add(marks.ending, "1 second")
  const closing = Animation.progress(now, { start: closes, end: shut }) ** 2
  const card = Moment.add(shut, "0.15 seconds")
  const fin = Animation.progress(now, { start: card, length: "0.25 seconds" }, { easing: Easing.easeOut })
  const picture = h.group.geometry(full).children(
    h.rect
      .style({
        fill: Scene.Gradient.Radial({
          center: { x: "50%", y: "39%" },
          radius: 1200,
          stops: [
            { offset: 0, color: "#3A2380" },
            { offset: 0.6, color: "#140E2A" },
            { offset: 1, color: night },
          ],
        }),
      })
      .geometry(full),
    h.group.style({ blend: "screen" }).children(...beams),
    ...motes,
    h.group
      .geometry(full)
      .style({ translate: { x: shake * Animation.noise(frame, 84), y: shake * Animation.noise(frame, 85) } })
      .children(
        h.space
          .source(
            Stage.world
              .camera(camera)
              .environment({ light: { direction: [-0.45, 0.8, 1.2], ambient: 0.21 } })
              .children(things),
          )
          .geometry(full),
        ...dust,
      ),
    ...(Video.within(now, flash)
      ? [h.rect.style({ fill: "#FFFFFF", opacity: 0.5 * (1 - Animation.progress(now, flash)) }).geometry(full)]
      : []),
    // Under the name: what it is, what it does, and how to get it, each rising in.
    h.group
      .geometry(full)
      .column({ align: "center", justify: "end", gap: 30, padding: { bottom: 42 } })
      .children(
        h.label
          .style({
            fontSize: 76,
            fill: cream,
            font: Black,
            opacity: clamp01(tagline),
            translate: { x: 0, y: 40 * (1 - tagline) },
          })
          .children("TypeScript in. ", h.span.style({ fill: lime }).children("MP4"), " out."),
        h.group.row({ gap: 14, align: "center" }).children(
          // The chips pop in one after another from three and a half seconds in, the ten of them
          // over 1.2 seconds.
          ...features.map((feature, index) => {
            const start = Duration.seconds(3.5 + (1.2 * index) / (features.length - 1))
            const pop = Animation.progress(now, { start, length: "0.83 seconds" }, { easing: chipPop })
            return h.group
              .overlap({ padding: { x: 14, y: 7 } })
              .style({
                fill: [lime, cream, lilac, coral][index % 4] ?? lime,
                radius: 8,
                opacity: clamp01(pop),
                transform: { origin: "start", scale: Math.max(0.001, pop) },
              })
              .children(h.label.style({ fontSize: 24, fill: night, font: Bold, letterSpacing: 2 }).children(feature))
          }),
        ),
        h.group
          .overlap({ padding: { x: 30, y: 14 } })
          .style({
            fill: "#0E0C16",
            radius: 14,
            stroke: { color: "#3A3550", width: 2 },
            opacity: clamp01(install),
            translate: { x: 0, y: 30 * (1 - install) },
          })
          .children(
            h.label
              .style({ fontSize: 50, fill: cream, font: Mono })
              .children(h.span.style({ fill: lime }).children("$ "), "bun add corte-video"),
          ),
      ),
  )
  return h.group.geometry(full).children(
    !ended
      ? picture
      : Film(
          h,
          now,
          { color: true, sepia: 0.8 * ending, grain: 0.2 * ending, flicker: ending, weave: 3 * ending, seed: 89 },
          h.group
            .geometry(full)
            .style({ color: { saturate: 1 - ending } })
            .children(picture),
        ),
    ...(Video.within(now, { start: closes }) ? [Iris(h, { x: 960, y: 520 }, Math.max(0.5, 1200 * (1 - closing)))] : []),
    // The end card, as silent films closed: the word in the middle, and the credits at its foot.
    ...(!Video.within(now, { start: card })
      ? []
      : [
          h.group
            .geometry(full)
            .style({ opacity: fin * (0.85 + 0.15 * Animation.random(91, frame)) })
            .children(
              h.group
                .geometry({ align: "center" })
                .column({ align: "center", gap: 20, padding: { bottom: 40 } })
                .children(
                  h.label.style({ fontSize: 190, fill: "#F4EAD5", font: Fell, letterSpacing: 30 }).children("FIN"),
                  h.label
                    .style({ fontSize: 34, fill: "#BFB3A0", font: FellItalic })
                    .children("every frame of it TypeScript, drawn by corte"),
                ),
              h.group
                .geometry(full)
                .overlap({ padding: { bottom: 80 }, align: { x: "center", y: "end" } })
                .children(
                  h.label
                    .geometry({ maxWidth: 1500 })
                    .style({ fontSize: 28, fill: "#8C8172", font: FellItalic, lineHeight: 1.4, textAlign: "center" })
                    .children(
                      "The horse in motion: Eadweard Muybridge, 1878. Voices made on this machine by Kokoro, Supertonic and Kitten.",
                    ),
                ),
            ),
        ]),
  )
}
