import { Composition, Film, Foley, Video } from "corte-video"
import { gloveAssets, Hand } from "../hands.ts"
import { Hose } from "../ink.ts"
import { color, Dust, font, type Format, fps, onTwos, per, Print, Printed, Picture, wide } from "../look.ts"
import { foley, foleyAssets } from "../sounds.ts"
import { beat, Card, cardFont, cues, type Cue, during, Flat, linear, ramp } from "../stage.ts"

// Reel A, part 0: the leader counts down, a white glove reaches in and steals the 3, and the
// picture presents itself.
//
//   bun run corte render examples/rollo/reel/Leader.ts --output examples/rollo/out/reel/0.mp4
//   bun run corte render examples/rollo/reel/tall/Leader.ts --output examples/rollo/out/tall/0.mp4

const steal = 5 * beat

/** The countdown: rings, a cross, the sweep going round once a number, the number. */
const Countdown = (
  h: Video.H,
  f: Format,
  number: string,
  sweep: number,
  numberAt: readonly [number, number],
  numberTurn = 0,
) => {
  const { width, height } = f
  const cx = width / 2
  const cy = height / 2
  const r = per(f, { wide: 330, tall: 400 })
  const a = sweep * Math.PI * 2
  const x = cx + Math.sin(a) * r * 1.6
  const y = cy - Math.cos(a) * r * 1.6
  const large = sweep > 0.5 ? 1 : 0
  // The sweep, from the middle past the frame's edges, the cross through the middle, and the rings
  // round it.
  return Picture(h)
    .style({ fill: color.light, clip: "box" })
    .children(
      h.path
        .source(`M ${cx} ${cy} L ${cx} ${cy - r * 1.6} A ${r * 1.6} ${r * 1.6} 0 ${large} 1 ${x} ${y} Z`)
        .style({ fill: color.mid, opacity: 0.55 }),
      h.rect.geometry({ align: { y: "center" }, width: "fill", height: 4 }).style({ fill: color.ink }),
      h.rect.geometry({ align: { x: "center" }, width: 4, height: "fill" }).style({ fill: color.ink }),
      h.ellipse
        .geometry({ align: "center", width: 2 * r, height: 2 * r })
        .style({ stroke: { color: color.paper, width: 14 } }),
      h.ellipse
        .geometry({ align: "center", width: 2 * (r - 40), height: 2 * (r - 40) })
        .style({ stroke: { color: color.ink, width: 6 } }),
      h.group
        .geometry({ at: { x: numberAt[0], y: numberAt[1] } })
        .style({ transform: { origin: { x: 0, y: 0 }, rotation: numberTurn } })
        .children(
          h.label
            .geometry({ at: { x: 0, y: (r * 150) / 330 }, anchor: { x: "center", y: "baseline" } })
            .style({ font: font.sign, fontSize: (r * 430) / 330, fill: color.ink, textAlign: "center" })
            .children(number),
        ),
    )
}

export const leader = (f: Format) => {
  const { width, height } = f
  const cx = width / 2
  const cy = height / 2
  /** Where the glove's wrist comes to, to take the number: a little right of its middle. */
  const grabX = cx + 140
  const Leader = Video.view({
    name: "Leader",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = onTwos(now) / fps
      // 8 to 4, a beat each; then the 3, which the glove takes.
      const counting = t < steal
      const number = counting ? String(8 - Math.floor(t / beat)) : "3"
      const sweep = counting ? (t % beat) / beat : Math.min(0.999, (t - steal) / beat)
      // The arm reaches in from the right, takes the 3 on the beat, and pulls it off.
      const reach = ramp(t, steal + 0.25 * beat, steal + beat)
      const pull = ramp(t, steal + 1.25 * beat, steal + 2 * beat)
      const wrist: readonly [number, number] = [
        width + 120 - reach * (width + 120 - grabX) + pull * 900,
        cy - 40 + pull * -80,
      ]
      const held = t >= steal + beat
      // Where the wrist is as the hand closes: the 3 goes from there with it, not jumping to the fist.
      const grabbed: readonly [number, number] = [grabX, cy - 40]
      const numberAt: readonly [number, number] = held
        ? [cx + wrist[0] - grabbed[0], cy + wrist[1] - grabbed[1]]
        : [cx, cy]
      // The fist closes where the palm was, its thumb on top, the arm running into its cuff.
      const fist: readonly [number, number] = [wrist[0], wrist[1] + 40]
      // The arm reaches in from past the frame's right, and takes the number out of it.
      const scene = during(t, 0, steal + 2.5 * beat)
        ? Picture(h)
            .style({ clip: "box" })
            .children(
              Countdown(h, f, number, sweep, numberAt, held ? -14 * pull : 0),
              ...(t >= steal
                ? [
                    Hose(h, [width + 300, cy + 200], held ? [fist[0], fist[1] - 28] : wrist, -0.12, 44),
                    held
                      ? Hand(h, "fist", "right", fist, -60 + pull * -20, 190)
                      : Hand(h, "open", "left", wrist, -90, 190),
                  ]
                : []),
              Dust(h, f, now.frame),
            )
        : during(t, steal + 2.5 * beat, 4)
          ? Picture(h).children(Flat(h, f, "#050505"))
          : during(t, 4, 6)
            ? Picture(h).children(Card(h, f, ["CORTE PICTURES", "presents"], 80), Dust(h, f, now.frame))
            : Picture(h).children(Title(h, f, linear(t, 6, 6.5)), Dust(h, f, now.frame))
      return Printed(h, f, now, scene)
    },
  })
  return Film.composition({
    video: { width, height, fps },
    assets: { fonts: [font.sign, cardFont], images: gloveAssets, sources: [Print], sounds: foleyAssets },
    timeline: () => Film.shot(Leader, cues(sounds), { length: "8 seconds" }),
  })
}

/** The main title: "a CLAC cartoon", the name in big slab letters. */
const Title = (h: Video.H, f: Format, enter: number) => {
  const name = per(f, { wide: 250, tall: 215 })
  return Picture(h).children(
    Card(h, f, [], 80),
    // "a", the name growing in and tilted, and "cartoon", down the card's middle.
    h.group
      .column({ align: "center", gap: 14 })
      .geometry({ align: "center" })
      .children(
        h.label.style({ font: cardFont, fontSize: 72, fill: color.paper }).children("a"),
        h.label
          .style({
            font: font.sign,
            fontSize: name,
            fill: color.paper,
            letterSpacing: 10,
            transform: { scale: 0.6 + 0.4 * enter, rotation: -4 },
          })
          .children("CLAC"),
        h.label.style({ font: cardFont, fontSize: 72, fill: color.paper, letterSpacing: 6 }).children("cartoon"),
      ),
  )
}

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  // The leader's clicks are short: loud enough to be heard over the band the page plays.
  ...[0, 1, 2, 3, 4].map((n) => ({ at: n * beat, sound: Foley.click(), gain: 3 })),
  { at: steal, sound: Foley.click(), gain: 3 },
  { at: steal + beat, sound: foley.tock, gain: 0.9 },
  { at: steal + 1.25 * beat, sound: foley.slideUp, gain: 0.7 },
  // Whoever took the 3 snickers, off screen: the first anyone hears of it.
  { at: steal + 2 * beat, sound: foley.chuckle1, gain: 0.35 },
  { at: 6, sound: foley.sparkle, gain: 0.6 },
]

export default leader(wide).pipe(Composition.entry)
