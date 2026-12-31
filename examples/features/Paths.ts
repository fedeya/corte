import { Duration, Effect, Option, Result, Schema } from "effect"
import { Animation, Assets, Easing, Film, Path, Video } from "corte-video"
import type { Moment } from "corte-video"
import { Valley } from "../cuadro/media.ts"
import { inter } from "../hello-video/settings.ts"

// What a path can do, a shot each: a marker travelling a route over a map, a brush stroke, a glint
// running round a logo, string lights spread along a curve that grows, a plate with windows cut
// by a union, a sticker and a word drawn as a wave.

const video = { width: 1280, height: 720, fps: 24 }
const panel = { width: 780, height: 624 }
const origin = { x: 0, y: 0 }
const props = Schema.Struct({ path: Path.Path })
const preparePath = (d: string) => Schema.decodeEffect(Path.Path)(d).pipe(Effect.map((path) => ({ path })))

const route =
  "M 114 505 C 169 503 185 420 231 393 S 343 410 373 369 S 357 269 406 237 S 535 270 577 215 S 601 133 665 117"
const brush = "M -154 101 C 109 52 338 139 558 86 S 973 209 688 256 S 188 187 19 288 S 34 535 269 473 S 611 510 909 509"
const logo =
  "M 390 110 C 497 107 556 178 555 264 S 479 442 389 442 S 225 374 225 286 S 290 140 356 142 S 457 198 444 245 S 352 299 333 345 S 343 430 389 442"

const shape = (h: Video.H, path: Path.Path | Path.Region | string) =>
  h.path.geometry({ ...panel, at: origin, anchor: "start" }).source(path)

const stroke = (h: Video.H, path: Path.Path | string, color: string, width: number) =>
  shape(h, path).style({ stroke: { paint: color, width, cap: "round", join: "round" } })

const window = (h: Video.H, fill: string) =>
  h.group
    .geometry({ at: { x: 451, y: 48 }, ...panel })
    .style({ fill, radius: 24, clip: { x: 0, y: 0, width: "100%", height: "100%", radius: 24 } })

const text = (h: Video.H, words: string, x: number, y: number, fontSize: number, fill: string, width = 400) =>
  h.label.geometry({ at: { x, y }, width }).style({ fontSize, fill }).children(words)

const poster = (
  h: Video.H,
  {
    heading,
    title,
    detail,
    background,
    accent,
  }: {
    readonly heading: string
    readonly title: ReadonlyArray<string>
    readonly detail: ReadonlyArray<string>
    readonly background: string
    readonly accent: string
  },
) =>
  h.group
    .geometry({ width: video.width, height: video.height })
    .style({ fill: background })
    .children(
      text(h, heading, 54, 84, 23, accent),
      title.map((line, index) => text(h, line, 48, 153 + 70 * index, 62, "#FFF7EF")),
      detail.map((line, index) => text(h, line, 54, 400 + 36 * index, 26, "#E4DBDE")),
      h.rect.geometry({ at: { x: 54, y: 618 }, width: 50, height: 5 }).style({ fill: accent, radius: 2 }),
    )

/**
 * How far through its shot a move is, easing in and out: it starts `lead` into the shot and arrives
 * `hold` before the shot ends, however long the shot is.
 */
const progressAt = (
  now: Video.Now,
  { lead = "0 seconds", hold = "0 seconds" }: { readonly lead?: Moment.Span; readonly hold?: Moment.Span } = {},
) => {
  // Where the move arrives, counted from the shot's start as a window's end is: the shot's length
  // less the hold.
  const arrives = Duration.seconds(now.age + now.remaining - Duration.toSeconds(hold))
  return Animation.progress(now, { start: lead, end: arrives }, { easing: Easing.easeInOut })
}

// A route preview can keep the map and the moving marker in one coordinate space.
const hills = Array.from({ length: 14 }, (_, index) => {
  const points = Array.from({ length: 64 }, (_, step) => {
    const angle = (step / 64) * (2 * Math.PI)
    const radius = (42 + index * 15) * (1 + 0.12 * Math.sin(angle * 3 + index * 0.2))
    return `${185 + radius * 1.3 * Math.cos(angle)} ${205 + radius * Math.sin(angle)}`
  })
  return `M ${points.join(" L ")} Z`
}).join(" ")

const Route = Video.view({
  name: "PathTravel",
  props,
  reads: { time: Video.Time },
  view: (h) => {
    const { path } = h.props
    const progress = progressAt(h.reads.time, { lead: "0.25 seconds", hold: "0.6 seconds" })
    const visible = Path.trim(path, { from: 0, to: progress })
    const { position, tangent } = Path.sample(path, progress)
    const rotation = (Math.atan2(tangent.y, tangent.x) * 180) / Math.PI

    return poster(h, {
      heading: "MAPA DE VIAJE",
      title: ["La ruta", "se dibuja"],
      detail: ["La flecha sigue la punta", "y gira con cada curva."],
      background: "#112126",
      accent: "#FFCF79",
    }).children(
      window(h, "#193639").children(
        stroke(h, hills, "#3B5756", 1.3),
        stroke(h, "M 805 -20 C 670 53 602 133 700 235 S 592 341 557 419 S 596 521 487 665", "#386E76", 27),
        stroke(h, path, "#75938D", 3),
        Option.isSome(visible) && stroke(h, visible.value, "#FFCB69", 8),
        h.path
          .source("M 37 14 L 0 0 L 6 14 L 0 28 Z")
          .geometry({ at: position, anchor: "center", width: 37, height: 28 })
          .style({ fill: "#FFF1C5", stroke: { paint: "#10292D", width: 3 }, transform: { rotation } }),
        text(h, "REFUGIO", 77, 535, 22, "#F7F5DA"),
        text(h, "MIRADOR", 602, 67, 22, "#F7F5DA", 145),
        text(h, `${Math.round(progress * 100)}% DE LA RUTA`, 31, 26, 22, "#FFCF79"),
      ),
    )
  },
})

const Brush = Video.view({
  name: "PathBrush",
  props,
  reads: { time: Video.Time },
  view: (h) => {
    const visible = Path.trim(h.props.path, {
      from: 0,
      to: progressAt(h.reads.time, { lead: "0.25 seconds", hold: "0.7 seconds" }),
    })
    return poster(h, {
      heading: "TRANSICIÓN",
      title: ["La imagen", "sale del", "pincel"],
      detail: ["La imagen aparece solo", "donde pasa el trazo."],
      background: "#321C30",
      accent: "#FF97B3",
    }).children(
      window(h, "#281A30").children(
        Option.isSome(visible) &&
          h.group
            .geometry(panel)
            .children(
              h.mask(stroke(h, visible.value, "#FFFFFF", 210)),
              h.image.source(Valley).geometry(panel).style({ fit: "cover" }),
            ),
      ),
    )
  },
})

const Glint = Video.view({
  name: "PathGlint",
  props,
  reads: { time: Video.Time },
  view: (h) => {
    const { path } = h.props
    const end = progressAt(h.reads.time, { hold: "0.3 seconds" }) * 1.18
    const glint = Path.trim(path, { from: end - 0.18, to: end })
    return poster(h, {
      heading: "CIERRE DE MARCA",
      title: ["La luz", "recorre", "el logo"],
      detail: ["Un tramo corto se mueve.", "El resto del logo queda fijo."],
      background: "#1B1638",
      accent: "#C6B1FF",
    }).children(
      window(h, "#241B45").children(
        stroke(h, path, "#120F22", 41),
        stroke(h, path, "#655781", 29),
        Option.isSome(glint) &&
          h.group
            .geometry(panel)
            .children(
              stroke(h, glint.value, "#B583FF", 28).style({ blur: 17 }),
              stroke(h, glint.value, "#D4AAFF", 15),
              stroke(h, glint.value, "#FFF1FF", 5),
            ),
        text(h, "ÓRBITA", 304, 503, 48, "#F3E9FF"),
      ),
    )
  },
})

const readPath = Schema.decodeSync(Path.Path)
const readRegion = Schema.decodeSync(Path.Region)

const Lights = Video.view({
  name: "PathLights",
  reads: { time: Video.Time },
  view: (h) => {
    const stretch = progressAt(h.reads.time, { lead: "0.3 seconds", hold: "0.5 seconds" })
    const cable = readPath(`M118 446 C228 446 242 ${240 - 240 * stretch} 411 270 S570 446 ${605 + 54 * stretch} 390`)
    const { x, y, width, height } = Path.bounds(cable)
    const lights = Path.resample(cable, { maxSpacing: 23 }).flatMap(({ points }) => points)
    return poster(h, {
      heading: "CABLE DE LUCES",
      title: ["La curva", "crece"],
      detail: ["Las luces se redistribuyen.", "El rótulo sigue el borde."],
      background: "#16253D",
      accent: "#A4D7FF",
    }).children(
      window(h, "#203756").children(
        h.rect
          .geometry({ at: { x, y }, width, height })
          .style({ stroke: { paint: "#8EAECB", width: 1, dash: [5, 7] } }),
        stroke(h, cable, "#769CAF", 3),
        lights.map((at) =>
          h.ellipse
            .geometry({ at, anchor: "center", width: 10, height: 10 })
            .style({ fill: "#FFDF96", shadow: { x: 0, y: 0, blur: 8, color: "#FF9D42", opacity: 0.9 } }),
        ),
        text(h, `${lights.length} LUCES`, x + width - 116, y - 42, 21, "#CBEAFF", 130),
      ),
    )
  },
})

const Plate = Video.view({
  name: "PathPlate",
  props: Schema.Struct({ plate: Path.Region, windows: Path.Region }),
  reads: { time: Video.Time },
  view: (h) => {
    const edge = 80 + 620 * progressAt(h.reads.time, { lead: "0.3 seconds", hold: "0.6 seconds" })
    const slit = readRegion(`M0 0 H${edge} V624 H0 Z`)
    const opening = Result.getOrThrow(Path.intersect(h.props.windows, slit))
    const face = Result.getOrThrow(Path.subtract(h.props.plate, opening))
    return poster(h, {
      heading: "TROQUEL",
      title: ["La placa", "se abre"],
      detail: ["Dos formas se unen.", "Un barrido descubre la foto."],
      background: "#3C211D",
      accent: "#FCC682",
    }).children(
      window(h, "#4A2922").children(
        h.group
          .geometry(panel)
          .children(
            h.mask(shape(h, opening).style({ fill: "#FFFFFF" })),
            h.image.source(Valley).geometry(panel).style({ fit: "cover" }),
          ),
        shape(h, face).style({ fill: "#F7D9A6" }),
        text(h, "VALLE DEL SUR", 104, 144, 22, "#603727"),
      ),
    )
  },
})

const Sticker = Video.view({
  name: "PathSticker",
  props: Schema.Struct({ mark: Path.Region }),
  reads: { time: Video.Time },
  view: (h) => {
    const distance = 24 * progressAt(h.reads.time, { lead: "0.3 seconds", hold: "0.6 seconds" })
    const backing = Result.getOrThrow(Path.offset(h.props.mark, { distance, join: "round" }))
    return poster(h, {
      heading: "STICKER",
      title: ["El borde", "se expande"],
      detail: ["La silueta crece hacia", "afuera la misma distancia."],
      background: "#342132",
      accent: "#FFBFD3",
    }).children(
      window(h, "#673D57").children(
        shape(h, backing).style({ fill: "#FFF1D5" }),
        shape(h, h.props.mark).style({ fill: "#DB5A91" }),
        text(h, `+${Math.round(distance)} PX`, 36, 34, 25, "#FFF1D5"),
      ),
    )
  },
})

const Wave = Video.view({
  name: "PathWave",
  props,
  reads: { time: Video.Time },
  view: (h) => {
    // The wave travels two radians a second.
    const phase = h.reads.time.age * 2
    const amplitude = 48 * progressAt(h.reads.time, { lead: "0.3 seconds", hold: "0.6 seconds" })
    const waved = Result.getOrThrow(
      Path.warp(h.props.path, ({ x, y }) => ({ x, y: y + amplitude * Math.sin(x / 94 - phase) }), {
        maxSegmentLength: 5,
      }),
    )
    return poster(h, {
      heading: "DEFORMACIÓN",
      title: ["El logo", "se ondula"],
      detail: ["La onda mueve cada", "punto de las letras."],
      background: "#172B25",
      accent: "#BCED9F",
    }).children(
      window(h, "#21443B").children(
        shape(h, waved).style({
          fill: "#C3F4A2",
          fillRule: "evenodd",
          shadow: { x: 0, y: 14, blur: 18, color: "#14271F", opacity: 0.8 },
        }),
      ),
    )
  },
})

const plate = "M106 112 H674 Q706 112 706 144 V480 Q706 512 674 512 H106 Q74 512 74 480 V144 Q74 112 106 112 Z"
const firstWindow =
  "M197 278 Q262 182 318 232 L440 324 Q455 339 440 362 L358 435 Q340 449 317 433 L197 340 Q176 322 197 278 Z"
const secondWindow =
  "M375 325 L467 245 Q493 222 526 252 L603 327 Q625 347 600 371 L527 435 Q505 451 482 436 L376 364 Q355 347 375 325 Z"
const spark =
  "M390 108 C411 240 457 281 603 314 C470 344 416 388 390 520 C359 391 312 344 176 314 C316 285 365 236 390 108 Z"
const ola = [
  "M107 316 A75 75 0 1 1 257 316 A75 75 0 1 1 107 316 Z",
  "M148 316 A34 34 0 1 1 216 316 A34 34 0 1 1 148 316 Z",
  "M294 241 H335 V351 H414 V391 H294 Z",
  "M425 391 L480 241 H546 L605 391 H558 L548 361 H480 L470 391 Z",
  "M494 323 H535 L514 264 Z",
].join(" ")

export default Film.entry(
  Film.make({
    video,
    defaultFont: Assets.font("Inter", inter),
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Route, preparePath(route), { length: "5 seconds" })
        yield* Film.shot(Brush, preparePath(brush), { length: "5 seconds" })
        yield* Film.shot(Glint, preparePath(logo), { length: "5 seconds" })
        yield* Film.shot(Lights, Effect.void, { length: "4 seconds" })
        yield* Film.shot(
          Plate,
          Effect.gen(function* () {
            const decode = Schema.decodeEffect(Path.Region)
            const first = yield* decode(firstWindow)
            const second = yield* decode(secondWindow)
            return { plate: yield* decode(plate), windows: yield* Effect.fromResult(Path.union(first, second)) }
          }),
          { length: "4 seconds" },
        )
        yield* Film.shot(Sticker, Schema.decodeEffect(Path.Region)(spark).pipe(Effect.map((mark) => ({ mark }))), {
          length: "4 seconds",
        })
        yield* Film.shot(Wave, preparePath(ola), { length: "4 seconds" })
      }),
  }),
)
