import { Option, Schema } from "effect"
import { Easing, Animation, Moment, Path, Scene, Video } from "corte-video"
import { GallopClip, Hearse, HorseCard, MoonPhoto, Street } from "./media.ts"
import { Burn } from "./sources.ts"
import { clamp01, type Ctx, Film, full, length, lerp, type Part, Stamp, type Token, Typed, Vignette } from "./look.ts"
import { height, width } from "./timeline.ts"
import { Black, Fell, FellItalic, Mono } from "./fonts.ts"

// The silent eras: Muybridge's horse, the jam that gave Méliès the cut, and his rocket in the
// Moon's eye. Each draws its era's frame, counted from the era's own start.

const cream = "#F4EAD5"
const ink = "#17110C"

// 1878 ------------------------------------------------------------------------------------------

/** The card, "The Horse in Motion", contained in the frame, and where its twelve photographs are. */
const card = { at: { x: 84, y: 0 }, width: 1752, height: 1080 }
const sheetWidth = 5694
const toCard = card.width / sheetWidth
const panel = (index: number) => {
  const x = [145, 1506, 2867, 4234][index % 4] ?? 0
  const y = [156, 1042, 1934][Math.floor(index / 4)] ?? 0
  return { at: { x: card.at.x + x * toCard, y: card.at.y + y * toCard }, width: 1290 * toCard, height: 820 * toCard }
}

/** The clapperboard that starts the film: its stick claps on frame 9. */
/** The slate at `frame` of the film, `clapped` frames after its clap: it shuts over the seven before it. */
const Clapper = (h: Video.H, frame: number, clapped: number) => {
  const shut = Animation.progress(clapped, { from: -7, to: 0, easing: Easing.easeIn })
  const angle = lerp(-26, 0, shut)
  const knock = clapped >= 0 ? 10 * Math.exp(-clapped / 3) * Math.sin(frame * 2.4) : 0
  const stripes = (y: number) =>
    Array.from({ length: 7 }, (_, index) =>
      h.path.source(`M ${index * 140 - 20} ${y} l 70 0 l 60 70 l -70 0 Z`).style({ fill: "#F2F2F2" }),
    )
  const line = (label: string, value: string) =>
    h.label
      .style({ fontSize: 46, fill: "#EDEDED", font: Fell })
      .children(label, h.span.style({ fill: "#FFFFFF", fontSize: 64, font: FellItalic }).children(`  ${value}`))
  const rule = (geometry: { readonly width: number | "fill"; readonly height: number | "fill" }) =>
    h.rect.geometry(geometry).style({ fill: "#BDBDBD" })
  const bar = (rotation = 0) =>
    h.group
      .geometry({ width: "fill", height: 70 })
      .style({ fill: "#111111", clip: "box", transform: { rotation, origin: { x: "start", y: "end" } } })
      .children(...stripes(0))
  return h.group
    .geometry(full)
    .style({
      fill: Scene.Gradient.Radial({
        center: { x: "50%", y: "48%" },
        radius: 900,
        stops: [
          { offset: 0, color: "#3A3A3A" },
          { offset: 1, color: "#0A0A0A" },
        ],
      }),
    })
    .children(
      // The board knocks when the stick lands, and turns about its top corner.
      h.group
        .geometry({ align: "center", width: 900 })
        .column({ gap: 2 })
        .style({ translate: { x: 0, y: knock }, transform: { origin: "start", rotation: knock * 0.15 } })
        .children(
          // The stick, hinged on its foot's left end, over the bar.
          bar(angle),
          bar(),
          h.group
            .geometry({ width: "fill", height: 560 })
            .column({ align: "center", gap: 30, padding: { x: 40, top: 52, bottom: 20 } })
            .style({ fill: "#1C1C1C", stroke: { color: "#D8D8D8", width: 4 }, radius: 10 })
            .children(
              h.label.style({ fontSize: 92, fill: "#FFFFFF", font: Fell, letterSpacing: 18 }).children("CUADRO"),
              h.group
                .geometry({ width: "fill", height: "fill" })
                .column({ gap: 0 })
                .children(
                  rule({ width: "fill", height: 3 }),
                  h.group
                    .geometry({ width: "fill", height: "fill" })
                    .row({ gap: 40 })
                    .children(
                      h.group
                        .geometry({ width: "fill" })
                        .column({ gap: 12, padding: { left: 30, top: 8 } })
                        .children(line("SCENE", "1878"), line("TAKE", "1"), line("DIRECTOR", "corte")),
                      rule({ width: 3, height: "fill" }),
                      h.group
                        .geometry({ width: 260 })
                        .grid({
                          columns: ["auto", "auto"],
                          gap: 12,
                          align: { x: "start", y: "end" },
                          padding: { top: 8 },
                        })
                        .children(
                          h.label
                            .geometry({ width: 150 })
                            .style({ fontSize: 40, fill: "#EDEDED", font: Fell })
                            .children("ROLL"),
                          h.label.style({ fontSize: 64, fill: "#FFFFFF", font: FellItalic }).children("A"),
                          h.label
                            .geometry({ width: 150 })
                            .style({ fontSize: 40, fill: "#EDEDED", font: Fell })
                            .children("FPS"),
                          h.label.style({ fontSize: 64, fill: "#FFFFFF", font: FellItalic }).children("30"),
                        ),
                    ),
                ),
            ),
        ),
    )
}

const keyword = "#C792EA"
const fn = "#82AAFF"
const plain = "#E6E1F0"
const muted = "#8E86A3"
const number = "#F78C6C"
const param = "#FFCB6B"
const gallopCode: ReadonlyArray<Token> = [
  ["const ", keyword],
  ["horse", fn],
  [" = (", plain],
  ["frame", param],
  [": ", plain],
  ["number", "#89DDFF"],
  [") => ", plain],
  ["photos", plain],
  ["[", plain],
  ["frame", param],
  [" % ", keyword],
  ["11", number],
  ["]", plain],
]

/** Which of the eleven photographs of the gallop is on screen. */
const photo = (frame: number) => Math.floor(Math.max(0, frame) / 2) % 11

/** The moments of the horse: the slate claps, the projector starts, the cameras trip, and the camera moves in. */
export const HorseMarks = Schema.Struct({
  clap: Moment.Moment,
  reel: Moment.Moment,
  cameras: Moment.Moment,
  zoom: Moment.Moment,
})

export const Horse: Part<typeof HorseMarks.Type> = (h, now, ctx, marks) =>
  h.group
    .geometry(full)
    .children(
      Video.since(now, marks.reel) < 0
        ? Clapper(h, now.frame, Video.since(now, marks.clap))
        : Video.during(h, { key: "gallop", from: marks.reel }, (running) => Gallop(h, running, ctx, marks)),
    )

/**
 * Muybridge's card under the lamp: twelve cameras trip one after another, the camera moves into
 * the first photograph, and it runs. Then today's version of it: one function of the frame.
 */
const Gallop = (h: Video.H, now: Video.Now, ctx: Ctx, marks: typeof HorseMarks.Type) => {
  const f = now.frame
  // The camera moves into the first photograph until it fills the frame.
  const zooming = Video.since(now, marks.zoom)
  const zoom = Animation.progress(zooming, { from: 0, to: 42, easing: Easing.easeInOut })
  const first = panel(0)
  const target = { x: first.at.x + first.width / 2, y: first.at.y + first.height / 2 }
  const scale = (width / first.width) ** zoom
  const focus = { x: lerp(width / 2, target.x, zoom), y: lerp(height / 2, target.y, zoom) }
  const matrix = [scale, 0, 0, scale, width / 2 - scale * focus.x, height / 2 - scale * focus.y] as const
  // Twelve cameras, tripped one after another.
  const flashes = Array.from({ length: 12 }, (_, index) => {
    const age = Video.since(now, marks.cameras) - index * 3
    return age < 0 ? [] : [h.rect.style({ fill: "#FFFFFF", opacity: 0.85 * Math.exp(-age / 4) }).geometry(panel(index))]
  }).flat()
  const running = zooming - 42
  const video = clamp01(running / 6)
  const lamp = clamp01(f / 5)
  return h.group.geometry(full).children(
    h.rect.style({ fill: "#000000" }).geometry(full),
    Film(
      h,
      Moment.toFrame(now.at, now.fps),
      { sepia: 0.7, grain: 0.18 },
      h.group
        .geometry(full)
        .style({ opacity: lamp })
        .children(
          h.rect.style({ fill: "#D9D2C3" }).geometry(full),
          h.group.style({ transform: { matrix } }).children(h.image.source(HorseCard).geometry(card), ...flashes),
          h.video
            .source(GallopClip)
            .time((photo(running) + 0.5) / 12)
            .geometry(full)
            .style({ fit: "cover", opacity: video }),
        ),
    ),
    Stamp(h, f, ctx, {
      text: "1878",
      font: Fell,
      fill: cream,
      stroke: { color: ink, width: 10 },
      letterSpacing: 24,
      start: 2,
    }),
    // Today: one function, and the photograph it picks at this very frame of the film.
    Video.during(h, { key: "code", from: 154 }, (now) => {
      const panelIn = Animation.spring({ frame: now.frame, fps: now.fps, damping: 16 })
      const code = Math.max(0, (now.frame - 6) * 1.6)
      const done = code >= length(gallopCode)
      return h.group
        .geometry(full)
        .overlap({ padding: { left: 96, bottom: 240 }, align: { x: "start", y: "end" } })
        .style({
          opacity: clamp01(panelIn * 1.5),
          translate: { x: 0, y: 80 * (1 - panelIn) },
          shadow: { x: 0, y: 18, blur: 30, color: "#000000", opacity: 0.6 },
        })
        .children(
          h.group.geometry({ width: 1290 }).children(
            h.rect
              .geometry(full)
              .style({ fill: "#0E0C16", opacity: 0.92, stroke: { color: "#3A3550", width: 2 }, radius: 22 }),
            h.group.column({ gap: 22, padding: { x: 36, y: 34 } }).children(
              // The caret stands after what's typed, and blinks once it's all there.
              h.group
                .row({ gap: 2, align: "center" })
                .children(
                  h.label.style({ fontSize: 40, fill: plain, font: Mono }).children(...Typed(h, gallopCode, code)),
                  h.rect
                    .geometry({ width: 4, height: 46 })
                    .style({
                      fill: "#DCFF47",
                      opacity: done && Math.floor(Moment.toFrame(now.at, now.fps) / 8) % 2 === 0 ? 0 : 1,
                    }),
                ),
              ...(done
                ? [
                    h.label
                      .style({ fontSize: 34, fill: muted, font: Mono })
                      .children(
                        `// frame ${String(Moment.toFrame(now.at, now.fps)).padStart(3, "0")}  →  `,
                        h.span.style({ fill: "#DCFF47" }).children(`photos[${photo(running)}]`),
                      ),
                  ]
                : []),
            ),
          ),
        )
    }),
  )
}

// 1896 ------------------------------------------------------------------------------------------

/** The moments of the jam: the gate catches, the film burns, the gate clicks shut, and it runs again, cut. */
export const JamMarks = Schema.Struct({
  jam: Moment.Moment,
  burn: Moment.Moment,
  shut: Moment.Moment,
  resume: Moment.Moment,
})

/** Scissors, open by `open` degrees, pointing along +x from their pivot. */
const Scissors = (h: Video.H, open: number) => {
  const blade = (sign: number) =>
    h.group
      .style({ transform: { origin: { x: 0, y: 0 }, rotation: sign * open } })
      .children(
        h.path
          .source("M -6 -9 L 120 -3 Q 128 0 120 3 L -6 9 Z")
          .style({ fill: "#E9E4DA", stroke: { color: ink, width: 3, join: "round" } }),
        h.ellipse
          .geometry({ at: { x: -62, y: 0 }, anchor: "center", width: 60, height: 40 })
          .style({ stroke: { color: ink, width: 14 } }),
        h.ellipse
          .geometry({ at: { x: -62, y: 0 }, anchor: "center", width: 60, height: 40 })
          .style({ stroke: { color: "#C2332B", width: 9 } }),
        h.path.source("M -36 -4 L -6 -4 L -6 4 L -36 4 Z").style({ fill: "#C2332B", stroke: { color: ink, width: 2 } }),
      )
  return h.group(
    blade(-1),
    blade(1),
    h.ellipse
      .geometry({ at: { x: 0, y: 0 }, anchor: "center", width: 12, height: 12 })
      .style({ fill: "#8A8A8A", stroke: { color: ink, width: 2 } }),
  )
}

/** A circle drawn by hand around a point, measured once before the shot. */
const markerOutline = (center: { x: number; y: number }, radius: { x: number; y: number }) => {
  const steps = 48
  const points = Array.from({ length: steps + 6 }, (_, index) => {
    const angle = -2.2 + (index / steps) * Math.PI * 2
    const wobble = 1 + 0.05 * Animation.noise(index / 5, 41) + (index / steps) * 0.06
    return `${center.x + Math.cos(angle) * radius.x * wobble} ${center.y + Math.sin(angle) * radius.y * wobble}`
  })
  return Schema.decodeSync(Path.Path)(`M ${points.join(" L ")}`)
}

const hearse = { x: 770, y: 600 }
const hearseOutline = markerOutline(hearse, { x: 430, y: 300 })

export const Jam: Part<typeof JamMarks.Type> = (h, now, ctx, marks) => {
  const { frame } = now
  const jammed = Video.since(now, marks.jam)
  const burnt = Video.since(now, marks.burn)
  const resumed = Video.since(now, marks.resume)
  const push = { scale: 1.02 + (0.05 * frame) / 300, origin: { x: "50%", y: "52%" } } as const
  const before = resumed < 0
  const street = h.image
    .source(before ? Street : Hearse)
    .geometry(full)
    .style({ fit: "cover" })
  // The film slips in the gate: the picture rolls, and the line between two frames shows.
  const slipping = jammed >= 0 && burnt < 0
  const roll = slipping ? (jammed * 97) % (height + 46) : 0
  const shake = jammed >= 0 && resumed < 0 ? 9 * Animation.noise(frame * 1.7, 5) : 0
  // Slipping, the frame before it shows above it, past the line between them.
  const picture = h.group
    .geometry(full)
    .style({ translate: { x: shake, y: roll } })
    .children(
      street,
      ...(slipping
        ? [
            h.rect.geometry({ at: { x: 0, y: -46 }, width: "fill", height: 46 }).style({ fill: "#050403" }),
            h.group
              .geometry(full)
              .style({ translate: { x: 0, y: -height - 46 } })
              .children(street),
          ]
        : []),
    )
  const burning = burnt >= 0 && resumed < 0
  const dark = resumed >= -6 && resumed < 0
  const circled = Path.trim(hearseOutline, {
    from: 0,
    to: Animation.progress(frame, { from: 176, to: 196, easing: Easing.easeInOut }),
  })
  const label = Animation.spring({ frame: frame - 194, fps: now.fps, damping: 11 })
  // A line to cut along, from the bottom left corner to the top right, where the next shot slices.
  const cut = Animation.progress(frame, { from: 262, to: 278, easing: Easing.easeOut })
  const travel = Animation.progress(frame, { from: 268, to: 298, easing: Easing.easeIn })
  const diagonal = (Math.atan2(-height, width) * 180) / Math.PI
  return h.group.geometry(full).children(
    h.rect.style({ fill: "#000000" }).geometry(full),
    ...(dark
      ? []
      : [
          Film(
            h,
            frame,
            { sepia: 0.75, grain: 0.2, flicker: resumed >= 0 && resumed < 10 ? 3 : 1 },
            h.group.geometry(full).style({ transform: push }).children(picture),
            ...(burning
              ? [
                  h.pixels
                    .source(Burn.with({ progress: (burnt / 24) * 1.3, x: 0.62, y: 0.4, seed: 3 }))
                    .geometry(full)
                    .style({ resolution: 0.5 }),
                ]
              : []),
          ),
        ]),
    ...(Video.since(now, marks.shut) === 0 ? [h.rect.style({ fill: "#FFF6E0" }).geometry(full)] : []),
    Stamp(h, frame, ctx, {
      text: "1896",
      font: Fell,
      fill: cream,
      stroke: { color: ink, width: 10 },
      letterSpacing: 24,
      start: 2,
    }),
    ...(frame < 40 || jammed >= 0
      ? []
      : [
          // Under the year in its corner.
          h.group
            .overlap({ padding: { left: 64, top: 166 } })
            .children(
              h.label
                .style({
                  fontSize: 34,
                  fill: cream,
                  font: FellItalic,
                  opacity: Animation.progress(frame, { from: 40, to: 50, easing: Easing.easeOut }),
                })
                .children("Georges Méliès, Paris"),
            ),
        ]),
    // Over the print, in today's red marker: what changed in the cut.
    ...(frame < 176
      ? []
      : [
          h.group
            .geometry(full)
            .style({ transform: push })
            .children(
              Option.isSome(circled) &&
                h.path
                  .source(circled.value)
                  .style({ stroke: { color: "#FF2D2D", width: 10, cap: "round", join: "round" } }),
              ...(frame < 194
                ? []
                : [
                    h.group
                      .geometry({ at: { x: 1180, y: 300 } })
                      .style({ transform: { origin: { x: 0, y: 0 }, rotation: -6, scale: label } })
                      .children(
                        h.path
                          .source("M -40 60 Q -90 110 -150 150")
                          .style({ stroke: { color: "#FF2D2D", width: 9, cap: "round" } }),
                        h.path
                          .source("M -150 150 l 18 -40 M -150 150 l 42 -8")
                          .style({ stroke: { color: "#FF2D2D", width: 9, cap: "round" } }),
                        h.group
                          .geometry({ at: { x: -22, y: 40 }, anchor: { y: "baseline" } })
                          .overlap({ padding: { x: 22, y: 10 } })
                          .style({ fill: "#FF2D2D", radius: 8 })
                          .children(
                            h.label.style({ fontSize: 64, fill: "#FFFFFF", font: Black }).children("THIS WAS A BUS"),
                          ),
                      ),
                  ]),
            ),
        ]),
    ...(frame < 262
      ? []
      : [
          h.path
            .source(`M 0 ${height} L ${width} 0`)
            .style({ stroke: { color: "#FFFFFF", width: 6, dash: [26, 18], dashOffset: -frame * 2, opacity: cut } }),
          h.group
            .geometry({ at: { x: lerp(-80, width + 80, travel), y: lerp(height + 45, -45, travel) } })
            .style({
              shadow: { x: 0, y: 10, blur: 14, color: "#000000", opacity: 0.6 },
              transform: { origin: { x: 0, y: 0 }, rotation: diagonal, scale: 1.3 },
            })
            .children(Scissors(h, 4 + 14 * Math.abs(Math.sin(frame * 0.55)))),
        ]),
  )
}

// 1902 ------------------------------------------------------------------------------------------

const moonCenter = { x: 1170, y: 500 }
const moonRadius = 400
const moonScale = moonRadius / 603
const moonBox = {
  at: { x: moonCenter.x - 627 * moonScale, y: moonCenter.y - 627 * moonScale },
  width: 1254 * moonScale,
  height: 1254 * moonScale,
}
const eye = { x: moonBox.at.x + 423 * moonScale, y: moonBox.at.y + 525 * moonScale }
/** The moments of the Moon: the rocket hits its eye, and the title rises in. */
export const MoonMarks = Schema.Struct({ hit: Moment.Moment, title: Moment.Moment })
/** How many frames the rocket flies before it hits. */
const flightFrames = 89
const launch = { x: -140, y: 1180 }
const bend = { x: 380, y: 230 }

/** The rocket's flight, a quadratic arc from the launch to the eye. */
const flight = (share: number) => ({
  x: (1 - share) ** 2 * launch.x + 2 * (1 - share) * share * bend.x + share ** 2 * eye.x,
  y: (1 - share) ** 2 * launch.y + 2 * (1 - share) * share * bend.y + share ** 2 * eye.y,
})

const Rocket = (h: Video.H) =>
  h.group(
    h.path
      .source("M -150 -30 L -40 -30 Q 30 -30 60 0 Q 30 30 -40 30 L -150 30 Z")
      .style({ fill: "#C9A15B", stroke: { color: ink, width: 5, join: "round" } }),
    h.path
      .source("M -150 -30 L -190 -62 L -170 -30 Z M -150 30 L -190 62 L -170 30 Z")
      .style({ fill: "#B8452F", stroke: { color: ink, width: 4, join: "round" } }),
    h.rect.geometry({ at: { x: -120, y: -30 }, width: 14, height: 60 }).style({ fill: "#B8452F" }),
    h.ellipse
      .geometry({ at: { x: -40, y: 0 }, anchor: "center", width: 28, height: 28 })
      .style({ fill: "#2B3E55", stroke: { color: ink, width: 4 } }),
  )

/** The rocket, `toHit` frames after it hits: before it, so many frames short of the eye. */
const rocketAt = (toHit: number) => {
  const share = Animation.progress(toHit, { from: -flightFrames, to: 0 }) ** 1.25
  const at = flight(share)
  const ahead = flight(Math.min(1, share + 0.01))
  const heading = (Math.atan2(ahead.y - at.y, ahead.x - at.x) * 180) / Math.PI
  return { share, at, heading }
}

const FlyingRocket = Video.view({
  name: "FlyingRocket",
  props: Schema.Struct({ hit: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { at, heading, share } = rocketAt(Video.since(h.reads.time, h.props.hit))
    return h.group
      .geometry({ at })
      .style({ transform: { origin: { x: 0, y: 0 }, rotation: heading, scale: lerp(0.55, 0.85, share) } })
      .children(Rocket(h))
  },
})

export const Moon: Part<typeof MoonMarks.Type> = (h, now, ctx, marks) => {
  const { frame } = now
  const after = Video.since(now, marks.hit)
  const { share: flying, heading } = rocketAt(after)
  const hit = after >= 0
  const wobble = hit ? Math.sin(after * 0.9) * Math.exp(-after / 9) : 0
  const shake = hit ? 14 * Math.exp(-after / 6) : 0
  const trail = Array.from({ length: 41 }, (_, index) => flight((Math.min(flying, 1) * index) / 40))
  const stars = Array.from({ length: 150 }, (_, index) => {
    const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Animation.noise(frame / 9, index))
    const size = 1 + Animation.random(11, index, 2) ** 4 * 4
    return h.ellipse
      .geometry({
        at: { x: `${Animation.random(11, index, 0) * 100}%`, y: `${Animation.random(11, index, 1) * 100}%` },
        anchor: "center",
        width: 2 * size,
        height: 2 * size,
      })
      .style({ fill: "#FFF4D8", opacity: twinkle })
  })
  const splash =
    hit && after < 40
      ? Array.from({ length: 12 }, (_, index) => {
          const angle = Animation.random(13, index) * Math.PI * 2
          const speed = 7 + Animation.random(13, index, 1) * 9
          return h.ellipse
            .geometry({
              at: {
                x: eye.x + Math.cos(angle) * speed * after,
                y: eye.y + Math.sin(angle) * speed * after + 0.35 * after * after,
              },
              anchor: "center",
              width: 18,
              height: 18,
            })
            .style({ fill: "#F1E6C8", opacity: 1 - after / 40 })
        })
      : []
  const title = Animation.progress(Video.since(now, marks.title), { from: 0, to: 30, easing: Easing.easeOut })
  return h.group.geometry(full).children(
    Film(
      h,
      frame,
      { color: true, sepia: 0.25, grain: 0.18, seed: 19 },
      h.group
        .geometry(full)
        .style({ translate: { x: shake * Animation.noise(frame, 3), y: shake * Animation.noise(frame, 4) } })
        .children(
          h.rect
            .style({
              fill: Scene.Gradient.Radial({
                center: { x: "57%", y: "44%" },
                radius: 1300,
                stops: [
                  { offset: 0, color: "#1B2A4A" },
                  { offset: 1, color: "#05070D" },
                ],
              }),
            })
            .geometry(full),
          ...stars,
          h.group
            .style({
              translate: { x: 0, y: 8 * Animation.noise(frame / 40, 9) },
              transform: { scaleX: 1 + 0.07 * wobble, scaleY: 1 - 0.07 * wobble, origin: moonCenter },
            })
            .children(
              h.group(
                h.mask(
                  h.ellipse
                    .geometry({
                      at: { x: moonCenter.x, y: moonCenter.y },
                      anchor: "center",
                      width: 2 * moonRadius,
                      height: 2 * moonRadius,
                    })
                    .style({
                      fill: Scene.Gradient.Radial({
                        center: { x: "50%", y: "50%" },
                        radius: moonRadius,
                        stops: [
                          { offset: 0.94, color: "#FFFFFF" },
                          { offset: 1, color: "#FFFFFF", opacity: 0 },
                        ],
                      }),
                    }),
                ),
                h.image.source(MoonPhoto).geometry(moonBox),
                // Tinted by hand, as prints of the film were, frame by frame.
                h.group
                  .style({ blend: "color", opacity: 0.55 })
                  .children(h.rect.style({ fill: "#E8CF86" }).geometry(moonBox)),
              ),
              ...(hit
                ? [
                    h.group
                      .geometry({ at: eye })
                      .style({ transform: { origin: { x: 0, y: 0 }, rotation: heading, scale: 0.78 } })
                      .children(h.group.geometry({ at: { x: -24, y: 0 } }).children(Rocket(h))),
                    // The eye closes over the nose: the moon drawn again, only round the eye.
                    h.group
                      .style({ clip: { d: `M ${eye.x - 34} ${eye.y} a 34 26 0 1 0 68 0 a 34 26 0 1 0 -68 0 Z` } })
                      .children(
                        h.image.source(MoonPhoto).geometry(moonBox),
                        h.group
                          .style({ blend: "color", opacity: 0.55 })
                          .children(h.rect.style({ fill: "#E8CF86" }).geometry(moonBox)),
                        h.ellipse
                          .geometry({ at: { x: eye.x, y: eye.y }, anchor: "center", width: 60, height: 44 })
                          .style({ fill: "#1A120B", opacity: 0.55 }),
                      ),
                  ]
                : []),
            ),
          h.path
            .source(`M ${trail.map(({ x, y }) => `${x} ${y}`).join(" L ")}`)
            .style({
              stroke: {
                color: "#F6E7C1",
                width: 5,
                cap: "round",
                dash: [20, 16],
                opacity: hit ? Math.max(0, 1 - after / 20) : 0.85,
              },
            }),
          !hit && Video.shutter(h, { open: 0.5, samples: 8 }, () => FlyingRocket(h, { props: { hit: marks.hit } })),
          ...splash,
          h.group.style({ shadow: { x: 0, y: 6, blur: 10, color: "#000000", opacity: 0.9 } }).children(
            h.label
              .geometry({
                at: { x: moonCenter.x, y: moonCenter.y + 30 },
                path: {
                  d: `M ${-moonRadius - 70} 0 A ${moonRadius + 70} ${moonRadius + 70} 0 0 1 ${moonRadius + 70} 0`,
                  offset: lerp(0.12, 0.5, title),
                },
              })
              .style({
                fontSize: 78,
                fill: "#F6E9C8",
                font: Fell,
                letterSpacing: 8,
                opacity: clamp01(title * 3),
                textAlign: "center",
              })
              .children("LE VOYAGE DANS LA LUNE"),
          ),
        ),
      ...(hit && after < 3 ? [h.rect.style({ fill: "#FFFFFF", opacity: 0.8 }).geometry(full)] : []),
    ),
    Vignette(h, 0.4),
    Stamp(h, frame, ctx, {
      text: "1902",
      font: Fell,
      fill: cream,
      stroke: { color: ink, width: 10 },
      letterSpacing: 24,
      start: 2,
    }),
  )
}
