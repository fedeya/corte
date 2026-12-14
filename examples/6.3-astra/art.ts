import { Animation, Assets, Scene, type Video } from "corte-video"

export const W = 1280,
  H = 720
export const size = { width: W, height: H }
export const paper = "#f9fcfb",
  ink = "#101113",
  dim = "#727577",
  violet = "#562186",
  blue = "#2186fc"
const asset = (file: string) => new URL(`./assets/${file}`, import.meta.url)
const image = (id: string, file = id + ".png") => Assets.image(id, asset(file))
export const art = {
  studio: image("Softboxes", "studio.hdr"),
  workshop: image("Workshop", "workshop.hdr"),
  fuji: image("Fuji", "fuji.jpg"),
  sky: image("nebula"),
  moon: image("moon", "moon.jpg"),
  globe: image("globe", "globe.jpg"),
  lights: image("lights"),
  clouds: image("clouds"),
  mark: image("blossom", "blossom.svg"),
  quay: image("quay", "quay.jpg"),
  hotel: image("hotel", "hotel.jpg"),
  game: image("game", "game.jpg"),
  store: image("store", "store.jpg"),
  music: image("music", "music.jpg"),
}
export const regular = Assets.font("Body", asset("400.ttf")),
  medium = Assets.font("Medium", asset("500.ttf")),
  heavy = Assets.font("Display", asset("600.ttf")),
  bold = Assets.font("Headline", asset("700.ttf"))
export const linearStep = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)))
export const smoothStep = (t: number, a: number, b: number) => {
  const v = linearStep(t, a, b)
  return v * v * (3 - 2 * v)
}
export const easeOutCubic = (t: number, a: number, b: number) => 1 - (1 - linearStep(t, a, b)) ** 3
export function track(frame: number, keys: ReadonlyArray<readonly [number, number]>) {
  let [prev, value] = keys[0] ?? [0, 0]
  for (const [f, v] of keys.slice(1)) {
    if (frame <= f) return value + (v - value) * linearStep(frame, prev, f)
    prev = f
    value = v
  }
  return value
}
export const seededRandom = (i: number, k = 0) => Animation.random(139, i, k)
export const many = <A>(length: number, fn: (i: number) => A) => Array.from({ length }, (_, i) => fn(i))
export const typeOn = (str: string, t: number, a: number, b: number) =>
  str.slice(0, Math.floor(str.length * linearStep(t, a, b)))
export const shade = { x: 0, y: 11, blur: 36, color: "#13283120" }
export const line = (a: string, b: string, h: number, x = 0) =>
  Scene.Paint.Linear({
    from: { x: 0, y: 0 },
    to: { x, y: h },
    stops: [
      { offset: 0, color: a },
      { offset: 1, color: b },
    ],
  })
export const geo = (x: number, y: number, width: number, height: number) => ({ at: { x, y }, width, height })
export function pen(h: Video.H) {
  const group = (x = 0, y = 0, w = W, d = H) => h.group.geometry(geo(x, y, w, d))
  const box = (x: number, y: number, w: number, d: number, fill: Scene.Paint, radius = 0) =>
    h.rect.geometry(geo(x, y, w, d)).style({ fill, radius })
  const dot = (x: number, y: number, r: number, fill: Scene.Paint) =>
    h.ellipse.geometry(geo(x - r, y - r, 2 * r, 2 * r)).style({ fill })
  const text = (str: string, x: number, y: number, fontSize: number, fill = ink, font = regular, center = false) =>
    h.label
      .geometry({ at: { x, y }, anchor: { x: center ? "center" : "start", y: "center" } })
      .style({ fill, font, fontSize, letterSpacing: -fontSize * 0.029 })
      .children(str)
  const path = (d: string, paint: string, width = 2) => h.path.source(d).style({ stroke: { paint, width } })
  const panel = (x: number, y: number, w: number, d: number, radius = 28, fill = "#ffffff") =>
    group(x, y, w, d).style({ fill, radius, shadow: shade, stroke: { paint: "#1e273812", width: 1.3 } })
  const photo = (source: typeof art.sky, x = 0, y = 0, w = W, d = H) =>
    h.image
      .source(source)
      .geometry(geo(x, y, w, d))
      .style({ fit: "cover" })
  const glow = (x: number, y: number, r: number, color: string) =>
    dot(
      x,
      y,
      r,
      Scene.Paint.Radial({
        center: { x: r, y: r },
        radius: r,
        stops: [
          { offset: 0, color },
          { offset: 1, color: "#00000000" },
        ],
      }),
    ).style({ blend: "screen" })
  const cursor = (x: number, y: number, scale = 1) =>
    group(x, y, 32, 36)
      .style({ transform: { scale }, shadow: { x: 1, y: 3, blur: 5, color: "#0004" } })
      .children(
        h.path.source("M1 1 L31 13 L18 17 L13 31 Z").style({ fill: ink, stroke: { paint: "white", width: 2.5 } }),
      )
  const send = (x: number, y: number, voice = false, color = "#08090b") =>
    group(x - 32, y - 32, 64, 64).children(
      dot(32, 32, 32, color),
      voice
        ? [10, 23, 34, 21, 12].map((d, i) => box(14 + i * 8, 32 - d / 2, 4, d, "#fff", 2))
        : path("M32 48 V16 M18 30 L32 16 L46 30", "white", 3.3),
    )
  const mic = (x: number, y: number, color = ink) =>
    group(x - 14, y - 18, 28, 36).children(
      path("M7 10 a7 7 0 0 1 14 0 V17 a7 7 0 0 1 -14 0 Z M1 17 A13 13 0 0 0 27 17 M14 30 V35 M8 35 H20", color, 2.5),
    )
  const toolbar = (w: number, y: number, voice = false, persistent = false, dark = false) => {
    const color = dark ? "#fff" : ink
    return group(0, y - 34, w, 68).children(
      path("M33 34 H59 M46 21 V47", color, 2.6),
      text("Approve for me", 89, 34, 27, dark ? "#cad3df" : dim),
      text("GPT-6.3 Astra", w - 522, 34, 27, color, medium),
      text(persistent ? "Persistent" : "Extra High", w - 337, 34, 27, persistent ? violet : dark ? "#c1c7cd" : dim),
      mic(w - 144, 34, color),
      send(w - 57, 34, voice, dark ? "#367bd9" : "#050507"),
    )
  }
  const controls = (w: number, d: number, progress: number, paused = false) =>
    group(0, d - 86, w, 86).children(
      box(0, 0, w, 86, line("#0000", "#000b", 86)),
      paused
        ? h.path.source("M35 37 L53 48 L35 59Z").style({ fill: "white" })
        : path("M37 38 V58 M47 38 V58", "white", 5),
      box(83, 46, w - 194, 4, "#ffffff60", 2),
      box(83, 46, (w - 194) * progress, 4, "white", 2),
      dot(83 + (w - 194) * progress, 48, 5, "white"),
      text("1:16", w - 95, 48, 15, "white"),
      path(`M${w - 41} 44 v-6 h6 M${w - 27} 58 h6 v-6`, "white", 2),
    )
  return { box, group, panel, dot, text, path, photo, glow, cursor, send, mic, toolbar, controls }
}
