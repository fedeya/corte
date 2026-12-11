import { type Assets, GoogleFonts, Scene, Sound, Video } from "corte-video"
import { Duration, Effect } from "effect"
import { Key, type KeyName } from "./keys.ts"
import { color, drawingOf, type Format, per, Picture } from "./look.ts"

// What every short of the reel shares: the stage, the timing on the band's beat, the intertitles,
// the iris, and the pieces of business a held drawing is moved with.

/** The band plays at 120 a minute: a beat is half a second, a bar two. Every gag lands on one. */
export const beat = 0.5
export const bar = 2

export const cardFont = GoogleFonts.Limelight({ weight: 400 })
/** What the new director types. */
export const typeFont = GoogleFonts.Special_Elite({ weight: 400 })

/** From 0 to 1 between `from` and `to`, easing out. */
export const ramp = (t: number, from: number, to: number) => {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)))
  return 1 - (1 - x) ** 3
}

/** From 0 to 1 between `from` and `to`, evenly. */
export const linear = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)))

/** Whether `t` is in [`from`, `to`). */
export const during = (t: number, from: number, to: number) => t >= from && t < to

/** As many frames of the print as a length of time: what flickers by is counted in frames. */
const framesOf = (now: Video.Now, frames: number) => Duration.seconds(frames / now.fps)

/** Whether the other face is on, when it only flickers by: four frames of the print, from `at` seconds into the shot. */
export const glimpsed = (now: Video.Now, at: number) =>
  Video.within(now, { start: Duration.seconds(at), length: framesOf(now, 4) })

/** Whether this is the white frame of a cut: one frame of the print, `at` seconds into the shot. */
export const flashed = (now: Video.Now, at: number) =>
  Video.within(now, { start: Duration.seconds(at), length: framesOf(now, 1) })

/** How far below the floor each of the boards' seams runs: more of them on a tall stage. */
export const seams = (f: Format) => per(f, { wide: [60, 110], tall: [70, 170, 310, 480] })

/** The wall, washed lighter toward the floor, over the boards, which start at the format's floor. */
export const Stage = (h: Video.H, f: Format, boards = true) =>
  h.group
    .column()
    .geometry({ width: "fill", height: "fill" })
    .children(
      h.rect.geometry({ width: "fill", height: boards ? f.floor : "fill" }).style({
        fill: Scene.Gradient.Linear({
          from: { x: 0, y: 0 },
          to: { x: 0, y: "100%" },
          stops: [
            { offset: 0, color: color.light },
            { offset: 1, color: color.paper },
          ],
        }),
      }),
      ...(boards
        ? [
            h.group
              .geometry({ width: "fill", height: "fill" })
              .style({ fill: color.mid })
              .children(
                h.path.source(`M 0 0 L ${f.width} 0`).style({ stroke: { color: color.ink, width: 4 } }),
                ...seams(f).map((below) =>
                  h.path
                    .source(`M 0 ${below} L ${f.width} ${below}`)
                    .style({ stroke: { color: color.dark, width: 2, opacity: 0.5 } }),
                ),
              ),
          ]
        : []),
    )

export const Shadow = (h: Video.H, f: Format, x: number, rx: number, y = f.floor + 4) =>
  h.ellipse
    .geometry({ at: { x: x, y: y }, anchor: "center", width: 2 * rx, height: 2 * (rx * 0.08 + 4) })
    .style({ fill: color.dark, opacity: 0.6 })

/** Lines bursting out from (`x`, `y`) over `from` to `to` degrees, `hit` from 1 (just struck) to 0. */
export const Burst = (h: Video.H, x: number, y: number, from: number, to: number, hit: number, reach = 1) =>
  Array.from({ length: 5 }, (_, index) => {
    const a = ((from + (index * (to - from)) / 4) * Math.PI) / 180
    const near = (40 + 30 * (1 - hit)) * reach
    const far = near + 55 * hit * reach
    return h.path
      .source(
        `M ${x + Math.cos(a) * near} ${y + Math.sin(a) * near} L ${x + Math.cos(a) * far} ${y + Math.sin(a) * far}`,
      )
      .style({ stroke: { color: color.ink, width: 8, cap: "round" } })
  })

/** A key drawing standing at (`x`, `ground`), squashed or stretched from its feet. */
export const Pose = (h: Video.H, name: KeyName, x: number, ground: number, tall: number, squash = 1, flip = false) =>
  h.group
    .geometry({ at: { x, y: ground } })
    .style({ transform: { origin: { x: 0, y: 0 }, scaleY: squash, scaleX: 2 - squash } })
    .children(Key(h, name, 0, 0, tall, flip))

/**
 * Where the beret sits on each of Clac's drawings, once it has taken it: on top of the clap stick,
 * at a share of the drawing's height across from its middle and up from its feet, tilted with the
 * stick, and as wide as a share of the drawing's height.
 */
const crowns: Partial<Record<KeyName, readonly [x: number, y: number, tilt: number, size: number]>> = {
  "clac-idle": [0.02, 0.985, 4, 0.25],
  "clac-wave": [0.05, 0.88, -14, 0.22],
  "clac-show": [-0.16, 0.885, -12, 0.22],
  "clac-back": [0.03, 0.9, -12, 0.2],
  "clac-sing": [-0.1, 0.85, -18, 0.23],
  "clac-sign": [0.0, 0.935, 0, 0.19],
  "clac-clap": [0.0, 0.96, 8, 0.34],
  "clac-sweet2": [0.01, 0.975, 6, 0.36],
  "clac-dark": [0.04, 0.955, 6, 0.34],
  "clac-lunge": [0.03, 0.905, -2, 0.35],
  "clac-scheme": [0.08, 0.952, -18, 0.26],
  "clac-joy": [0.04, 0.86, -30, 0.22],
}

/** A key drawing of Clac wearing the director's beret, `squash`ed from its feet. */
export const Crowned = (
  h: Video.H,
  name: KeyName,
  x: number,
  ground: number,
  tall: number,
  squash = 1,
  flip = false,
) => {
  const crown = crowns[name]
  return h.group
    .geometry({ at: { x, y: ground } })
    .style({ transform: { origin: { x: 0, y: 0 }, scaleY: squash, scaleX: (2 - squash) * (flip ? -1 : 1) } })
    .children(
      Key(h, name, 0, 0, tall),
      ...(crown === undefined ? [] : [Beret(h, crown[0] * tall, -crown[1] * tall, crown[2], crown[3] * tall)]),
    )
}

/**
 * Where the idle pose's eyes are, in its drawing's pixels with the drawing 1024 high: each white's
 * middle and its radii, a little inside its ink, and where its pupil is as drawn (to its side, our
 * right), with its radii.
 */
const idleEyes = [
  { white: [435, 231, 50, 63], pupil: [460, 235, 23, 50] },
  { white: [608, 231, 49, 63], pupil: [630, 235, 23, 50] },
] as const
const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
  `M ${cx - rx} ${cy} a ${rx} ${ry} 0 1 0 ${2 * rx} 0 a ${rx} ${ry} 0 1 0 ${-2 * rx} 0 Z`

/**
 * The idle pose's eyes, drawn again over it so they can move: `look` 0 is at us, each pupil in the
 * middle of its white; 1 is to its side, our right, as the drawing has them. Children for a pose's
 * own frame, its foot at (0, 0) and `tall` high: put them in Crowned's group, or one placed and
 * squashed as it is.
 */
export const IdleEyes = (h: Video.H, tall: number, look: number) => {
  const s = tall / 1024
  const x = (px: number) => (px - 512) * s
  const y = (py: number) => (py - 1024) * s
  return idleEyes.map(({ white, pupil }) => {
    const [wx, wy, wrx, wry] = white
    const [px, py, prx, pry] = pupil
    const cx = x(wx + (px - wx) * look)
    const cy = y(py)
    // The pie cut: a wedge of white into the pupil from its inner side.
    const cut = `M ${cx - prx * s} ${cy - 20 * s} L ${cx - s} ${cy} L ${cx - prx * s} ${cy + 20 * s} Z`
    return h.group.style({ clip: { d: ellipse(x(wx), y(wy), wrx * s, wry * s) } }).children(
      // The pupil as drawn, painted out.
      h.path.source(ellipse(x(px), y(py), (prx + 5) * s, (pry + 6) * s)).style({ fill: color.paper }),
      h.path.source(ellipse(cx, cy, prx * s, pry * s)).style({ fill: color.ink }),
      h.path.source(cut).style({ fill: color.paper }),
    )
  })
}

/** The director's beret, `size` wide, sitting on (`x`, `y`), tilted by `tilt` degrees. */
export const Beret = (h: Video.H, x: number, y: number, tilt: number, size: number) =>
  h.group
    .geometry({ at: { x, y } })
    .style({ transform: { origin: { x: 0, y: 0 }, rotation: tilt } })
    .children(Key(h, "beret", 0, size * 0.06, size / 1.458))

/** About how wide a line of the cards' letters is, in shares of its size (Limelight with its spacing measures 0.46): to keep it inside the rule. */
const cardWidth = (line: string) => line.length * 0.48

/**
 * An intertitle: the picture gives way to a black card in a double rule with corner leaves, and the
 * line in white, as a silent picture told what it couldn't show. Each line of `lines` is one row;
 * a line too long for the card sets them all smaller. The tall card's rows are short and many, so
 * they stand further apart.
 */
export const Card = (h: Video.H, f: Format, lines: ReadonlyArray<string>, asked = 74, dark = false) => {
  const inset = 70
  const room = f.width - (inset + 60) * 2
  const longest = Math.max(1, ...lines.map(cardWidth))
  const size = Math.min(asked, room / longest)
  // A leaf drawn into the top-left corner, and mirrored into the others.
  const leaf = (x: "start" | "end", y: "start" | "end") =>
    h.path
      .source("M 0 70 Q 0 0 70 0 M 18 50 Q 18 18 50 18")
      .geometry({ align: { x, y } })
      .style({
        stroke: { color: color.paper, width: 4, cap: "round" },
        transform: { scaleX: x === "end" ? -1 : 1, scaleY: y === "end" ? -1 : 1 },
      })
  // Rows stand `rowHeight` apart, baseline to baseline; a label is 1.2 of its size tall.
  const rowHeight = size * per(f, { wide: 1.3, tall: 1.6 })
  // The card, `inset` into the frame; its rule, and a finer one 18 inside it; the leaves 22 further
  // in, in its corners; and the lines in its middle.
  return Picture(h)
    .overlap({ padding: inset })
    .style({ fill: dark ? "#050505" : color.ink })
    .children(
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 18 })
        .style({ stroke: { color: color.paper, width: 5 }, radius: 6 })
        .children(
          h.rect
            .geometry({ width: "fill", height: "fill" })
            .style({ stroke: { color: color.paper, width: 2 }, radius: 4 }),
          h.group
            .geometry({ width: "fill", height: "fill" })
            .overlap({ padding: 22 })
            .children(leaf("start", "start"), leaf("end", "start"), leaf("start", "end"), leaf("end", "end")),
          h.group
            .column({ gap: rowHeight - size * 1.2, align: "center" })
            .geometry({ align: "center" })
            .children(
              ...lines.map((line) =>
                h.label
                  .key(line)
                  .style({ font: cardFont, fontSize: size, fill: color.paper, letterSpacing: 2 })
                  .children(line),
              ),
            ),
        ),
    )
}

/**
 * The iris: black closing in on a circle of `radius` round (`x`, `y`), as a 1928 short opened and
 * closed. A ring as wide as the frame, so everything outside the circle is black.
 */
export const Iris = (h: Video.H, f: Format, x: number, y: number, radius: number) => {
  const ring = Math.hypot(f.width, f.height) * 1.2
  return h.ellipse
    .geometry({ at: { x: x, y: y }, anchor: "center", width: 2 * (radius + ring / 2), height: 2 * (radius + ring / 2) })
    .style({ stroke: { color: "#050505", width: ring } })
}

/** The whole frame in one flat color: a white flash, a black cut. */
export const Flat = (h: Video.H, f: Format, fill: string) =>
  h.rect.geometry({ at: { x: -20, y: -20 }, width: f.width + 40, height: f.height + 40 }).style({ fill })

/** A shake on twos, `amount` one way on a drawing and the other on the next: a typewriter's hammering, a scream. */
export const shakeOf = (now: Video.Now, amount: number) => ((drawingOf(now) % 2) * 2 - 1) * amount

/** How loud the effects are, under the band the page plays: they peak clear of it, not over it. */
const effectsLevel = 0.65

/** A sound at `at` seconds into the shot, `gain` loud: made in code, or a file of the foley. */
export interface Cue {
  readonly at: number
  readonly sound: Sound.Sound | Assets.SoundFile
  readonly gain?: number
}

/** A shot's sounds, each played at its time: the program a short's shot runs. */
export const cues = (list: ReadonlyArray<Cue>) =>
  Effect.gen(function* () {
    let now = 0
    for (const cue of [...list].sort((a, b) => a.at - b.at)) {
      if (cue.at > now) yield* Effect.sleep(`${Math.round((cue.at - now) * 1000)} millis`)
      now = Math.max(now, cue.at)
      yield* Sound.play(cue.sound, { gain: (cue.gain ?? 1) * effectsLevel })
    }
  })
