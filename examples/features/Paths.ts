import { Effect, Option, Schema } from "effect"
import { Animation, Assets, Composition, Easing, Film, Path, Video } from "corte-video"
import { Valley } from "../cuadro/media.ts"
import { inter } from "../hello-video/settings.ts"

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

const stroke = (h: Video.H, path: Path.Path | string, color: string, width: number) =>
  h.path
    .geometry({ ...panel, at: origin, anchor: "start" })
    .source(path)
    .style({ stroke: { color, width, cap: "round", join: "round" } })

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

const progressAt = ({ frame, durationInFrames }: Video.Now, { lead = 0, hold = 0 } = {}) =>
  Animation.progress(frame, { from: lead, to: durationInFrames - 1 - hold, easing: Easing.easeInOut })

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
    const progress = progressAt(h.reads.time, { lead: 6, hold: 14 })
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
          .style({ fill: "#FFF1C5", stroke: { color: "#10292D", width: 3 }, transform: { rotation } }),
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
    const visible = Path.trim(h.props.path, { from: 0, to: progressAt(h.reads.time, { lead: 6, hold: 15 }) })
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
    const end = progressAt(h.reads.time, { hold: 6 }) * 1.18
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

export default Composition.entry(
  Film.composition({
    video,
    assets: { fonts: [Assets.font("Inter", inter)], images: [Valley] },
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Route, preparePath(route), { length: "5 seconds" })
        yield* Film.shot(Brush, preparePath(brush), { length: "5 seconds" })
        yield* Film.shot(Glint, preparePath(logo), { length: "5 seconds" })
      }),
  }),
)
