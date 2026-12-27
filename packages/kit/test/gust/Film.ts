import { Film, type Path, Video } from "corte-video"
import { Effect } from "effect"
import { actor, band, length, lineThrough, type Point, record, take } from "./motion.ts"

const delay = 0
const directions = take(delay)
const ink = "#102334"
const gold = "#ffcf6a"
const coral = "#ec4934"
const paper = "#fff1cf"

const scene = (motion: Effect.Success<ReturnType<typeof record>>) =>
  Video.view({
    name: "Passage",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = now.age
      const { chest, knot } = actor(t)
      const shape = (d: string, fill: string) => h.path.source(d).style({ fill })
      const disc = (at: Point, r: number, fill: string) =>
        h.ellipse.geometry({ at, anchor: "center", width: 2 * r, height: 2 * r }).style({ fill })
      const panel = (follow: boolean) => {
        const line = (key: keyof typeof motion) => {
          const { pin, size, angle } = directions[key]
          const a = (angle(t) * Math.PI) / 180
          const p = pin(t)
          return follow
            ? lineThrough(motion[key](now))
            : lineThrough([p, { x: p.x - size * Math.sin(a), y: p.y + size * Math.cos(a) }])
        }
        const stroke = (path: Path.Path, paint: string, width: number) =>
          h.path.source(path).style({ stroke: { paint, width, join: "round" } })
        const scarf = line("scarf")
        const stripe = band(scarf)
        const tuft = line("tuft")
        const body = h.group
          .geometry({ at: chest.at, anchor: "start" })
          .style({ transform: { rotation: chest.rotation, origin: "start" } })
        return h.group
          .geometry({ at: { x: follow ? 540 : 0, y: 0 }, width: 540, height: 504 })
          .style({ clip: { x: 0, y: 0, width: 540, height: 504 } })
          .children(
            h.rect.geometry({ width: 540, height: 504 }).style({ fill: "#94c9c7" }),
            disc({ x: 330, y: 179 }, 147, paper),
            shape("M0 243 L98 196 78 219 172 169 295 242 362 208 428 241 540 186 V504 H0Z", "#65a2a8"),
            shape("M0 323 L117 287 147 289 304 223 389 279 540 225 V504 H0Z", "#387282"),
            shape("M0 405 L190 348 239 351 413 259 540 298 V504 H0Z", "#235064"),
            shape("M0 459 L289 393 540 354 V504 H0Z", ink),
            ...Array.from({ length: 22 }, (_, i) => {
              const x = 540 - ((i * 139 + t * (89 + i * 4)) % 570)
              const y = 65 + i * 18
              return shape(`M${x} ${y} l${7 + (i % 4) * 6} -3 l-5 3Z`, paper)
            }),
            stroke(line("back"), "#a42835", 22),
            body.children(
              shape("M-30 -73 Q-92 -5 -69 143 L-170 247 H139 L76 113 Q80 -46 34 -72Z", ink),
              shape("M16 -61 Q74 -42 64 92 L60 127 29 43Z", "#29445a"),
              shape("M-30 -65 Q-92 4 -66 105 Q-45 19 12 -4Z", "#31566a"),
              shape("M-46 20 Q-18 -4 1 0 Q-38 33 -67 125Z", "#1a394f"),
              shape("M-54 89 Q-16 32 -7 34 Q-42 89 -63 128Z", "#29445a"),
              shape("M-40 -60 Q-52 -176 14 -169 Q66 -166 69 -107 L68 -64Z", ink),
              shape("M-31 -112 Q1 -148 45 -134 L72 -112 53 -69 -18 -59Z", paper),
              shape("M-21 -122 L65 -131 65 -113 Q29 -88 -21 -122", ink),
              disc({ x: 40, y: -119 }, 8, gold),
              disc({ x: 42, y: -120 }, 4, ink),
              shape("M59 -113 Q99 -111 107 -90 L54 -97Z", "#ee8838"),
              shape("M54 -97 L92 -92 56 -82Z", "#b94e30"),
              shape("M-42 -93 Q5 -58 72 -88 L69 -54 Q1 -26 -44 -68Z", "#b82e33"),
              shape("M-46 -90 Q8 -69 74 -91 L78 -74 Q0 -46 -46 -70Z", coral),
            ),
            stroke(tuft, ink, 5),
            stroke(band(tuft), ink, 9),
            stroke(band(band(tuft)), ink, 14),
            stroke(scarf, "#982134", 36),
            stroke(scarf, coral, 32),
            stroke(stripe, gold, 5),
            disc(knot.at, 21, coral),
            disc(knot.at, 11, "#b82e33"),
            disc(knot.at, 6, gold),
            h.label
              .geometry({ at: { x: 29, y: 27 } })
              .style({ fontSize: 19, fill: ink })
              .children(follow ? "02   CON ARRASTRE" : "01   RESPUESTA INMEDIATA"),
          )
      }
      return h.group(
        panel(false),
        panel(true),
        h.rect.geometry({ at: { x: 538, y: 0 }, width: 4, height: 504 }).style({ fill: paper }),
      )
    },
  })
export default Film.entry(
  Film.make({
    video: { width: 1080, height: 504, fps: 24 },
    timeline: () =>
      Effect.gen(function* () {
        const motion = yield* record(delay)
        yield* Film.shot(scene(motion), { length })
      }),
  }),
)
