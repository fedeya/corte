import { type Assets, GoogleFonts, Scene, Sound, type Video } from "corte"
import { Effect } from "effect"
import { Key, type KeyName } from "./keys.ts"
import { color, type Format, per } from "./look.ts"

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

/** How far below the floor each of the boards' seams runs: more of them on a tall stage. */
export const seams = (f: Format) => per(f, { wide: [60, 110], tall: [70, 170, 310, 480] })

/** The wall, washed lighter toward the floor, and the boards. */
export const Stage = (h: Video.H, f: Format, boards = true) => {
  const { width, height, floor } = f
  return h.group(
    h.rect.geometry({ at: { x: 0, y: 0 }, width, height: boards ? floor : height }).style({
      fill: Scene.Gradient.Linear({
        from: { x: 0, y: 0 },
        to: { x: 0, y: boards ? floor : height },
        stops: [
          { offset: 0, color: color.light },
          { offset: 1, color: color.paper },
        ],
      }),
    }),
    ...(boards
      ? [
          h.rect.geometry({ at: { x: 0, y: floor }, width, height: height - floor }).style({ fill: color.mid }),
          h.path.d(`M 0 ${floor} L ${width} ${floor}`).style({ stroke: { color: color.ink, width: 4 } }),
          ...seams(f).map((below) =>
            h.path
              .d(`M 0 ${floor + below} L ${width} ${floor + below}`)
              .style({ stroke: { color: color.dark, width: 2, opacity: 0.5 } }),
          ),
        ]
      : []),
  )
}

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
      .d(`M ${x + Math.cos(a) * near} ${y + Math.sin(a) * near} L ${x + Math.cos(a) * far} ${y + Math.sin(a) * far}`)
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
  const { width, height } = f
  const inset = 70
  const room = width - (inset + 60) * 2
  const longest = Math.max(1, ...lines.map(cardWidth))
  const size = Math.min(asked, room / longest)
  const leaf = (x: number, y: number, sx: number, sy: number) =>
    h.path
      .d(
        `M ${x} ${y + sy * 70} Q ${x} ${y} ${x + sx * 70} ${y} M ${x + sx * 18} ${y + sy * 50} Q ${x + sx * 18} ${y + sy * 18} ${x + sx * 50} ${y + sy * 18}`,
      )
      .style({ stroke: { color: color.paper, width: 4, cap: "round" } })
  const rowHeight = size * per(f, { wide: 1.3, tall: 1.6 })
  const top = height / 2 - ((lines.length - 1) * rowHeight) / 2 + size * 0.35
  return h.group(
    h.rect.geometry({ at: { x: 0, y: 0 }, width, height }).style({ fill: dark ? "#050505" : color.ink }),
    h.rect
      .geometry({ at: { x: inset, y: inset }, width: width - inset * 2, height: height - inset * 2 })
      .style({ stroke: { color: color.paper, width: 5 }, radius: 6 }),
    h.rect
      .geometry({
        at: { x: inset + 18, y: inset + 18 },
        width: width - (inset + 18) * 2,
        height: height - (inset + 18) * 2,
      })
      .style({ stroke: { color: color.paper, width: 2 }, radius: 4 }),
    leaf(inset + 40, inset + 40, 1, 1),
    leaf(width - inset - 40, inset + 40, -1, 1),
    leaf(inset + 40, height - inset - 40, 1, -1),
    leaf(width - inset - 40, height - inset - 40, -1, -1),
    ...lines.map((line, index) =>
      h.label
        .geometry({ at: { x: width / 2, y: top + index * rowHeight }, anchor: { x: "center", y: "baseline" } })
        .style({ font: cardFont, fontSize: size, fill: color.paper, letterSpacing: 2, textAlign: "center" })
        .children(line),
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

/** A shake on twos, `amount` either way: a typewriter's hammering, a scream. */
export const shakeOf = (frame: number, amount: number) => ((Math.floor(frame / 2) % 2) * 2 - 1) * amount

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
