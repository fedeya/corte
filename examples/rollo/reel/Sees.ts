import { Composition, Film, Foley, Video } from "corte"
import { keyAssets } from "../keys.ts"
import { color, Dust, font, fps, onTwos, Print, Printed } from "../look.ts"
import { foley, foleyAssets, key } from "../sounds.ts"
import {
  Beret,
  Burst,
  Card,
  cardFont,
  Crowned,
  cues,
  type Cue,
  during,
  Flat,
  floor,
  ramp,
  Shadow,
  Stage,
  typeFont,
} from "../stage.ts"
import { Boards, Curtains, type Line, Sheet, Spotlight, strokes, Typewriter } from "../typewriter.ts"

// Reel A, part 3: it sees without eyes. Clac shows the typewriter a frame of the film; the
// typewriter says what the frame shows, and says it a little too well. Clac cuts the evidence, and
// this time it doesn't put the sweet face back on: it stands there, rubbing its gloves.
//
//   bun run corte render examples/rollo/reel/Sees.ts --output examples/rollo/out/reel/3.mp4

const clacX = 500
const machineX = 1080
const lines: ReadonlyArray<Line> = [
  { text: "corte frame 2.6s", at: 2.5 },
  { text: "a clapperboard.", at: 3.75 },
  { text: "a beret.", at: 4.75 },
  { text: "no director.", at: 5.5 },
]
const snapAt = 7.5
/** When Clac has landed from the snap, and schemes. */
const schemeAt = snapAt + 0.6

/** The frame Clac holds up: the stage after the cut, an empty floor and a beret on it. */
const Evidence = (h: Video.H, x: number, y: number) =>
  h.group
    .translateBy({ x, y })
    .children(
      h.rect.geometry({ x: -64, y: -80, width: 128, height: 160 }).style({ fill: color.light }),
      h.rect.geometry({ x: -64, y: 31, width: 128, height: 49 }).style({ fill: color.mid }),
      h.path.geometry({ d: "M -64 31 L 64 31" }).style({ stroke: { color: color.ink, width: 3 } }),
      Beret(h, 18, 32, 0, 46),
    )

/** A circle as a path, for a clip. */
const circle = (x: number, y: number, r: number) =>
  `M ${x - r} ${y} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`

const Stage3 = (h: Video.H, t: number, frame: number) => {
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const showing = t < snapAt
  const snapping = during(t, snapAt, snapAt + 0.6)
  const hit = snapping ? 1 - ramp(t, snapAt, snapAt + 0.3) : 0
  // The sheet's scraps, falling after the snap.
  const scraps = during(t, snapAt, snapAt + 1.2)
    ? [0, 1, 2, 3].map((index) => {
        const age = t - snapAt
        const x = machineX - 120 + index * 70 + Math.sin(age * 6 + index) * 30
        const y = floor - 430 + age * age * 900 * (0.7 + index * 0.1)
        return h.group
          .translateBy({ x, y })
          .transform({ rotation: age * 300 * (index % 2 === 0 ? 1 : -1) })
          .children(
            h.rect
              .geometry({ x: -27, y: -20, width: 54, height: 40 })
              .style({ fill: color.paper, stroke: { color: color.ink, width: 3 } }),
          )
      })
    : []
  // The leap at the sheet: a quarter second in the air, from where it stood to over the machine.
  const leaping = during(t, snapAt - 0.3, snapAt)
  const leap = (t - (snapAt - 0.3)) / 0.3
  const clac = leaping
    ? Crowned(h, "clac-jump", clacX + (machineX - 90 - clacX) * leap, floor - 260 * Math.sin(leap * Math.PI * 0.6), 640)
    : snapping
      ? Crowned(h, "clac-clap", machineX - 90, floor - 300 * Math.sin(((t - snapAt) / 0.6) * Math.PI), 410)
      : showing
        ? Crowned(h, "clac-show", clacX, floor, 560, 1 - 0.012 * bob)
        : Crowned(h, "clac-scheme", clacX, floor, 560, 1 - 0.015 * Math.abs(Math.sin(Math.PI * t * 4)))
  return h.group(
    Stage(h, false),
    Boards(h, 1),
    Curtains(h, 1, 0),
    Spotlight(h, clacX, 1),
    Shadow(h, snapping ? machineX - 90 : clacX, 170),
    Shadow(h, machineX, 190),
    Typewriter(h, machineX, t, frame, lines, 420),
    ...(t < snapAt ? [Sheet(h, machineX + 10, floor - 290, t, lines, 440, 46)] : []),
    clac,
    ...(showing && !leaping
      ? [
          Evidence(h, clacX + 0.262 * 560, floor - 0.59 * 560 * (1 - 0.012 * bob)),
          // The thumb holds the frame over the picture's corner: Clac drawn again, only round it.
          h.group
            .clip({ d: circle(clacX + 87, floor - 236 * (1 - 0.012 * bob), 20) })
            .children(Crowned(h, "clac-show", clacX, floor, 560, 1 - 0.012 * bob)),
        ]
      : []),
    ...(hit > 0 ? Burst(h, machineX - 90, floor - 470, -150, -30, hit, 1.4) : []),
    ...scraps,
    // The house lights go down on it.
    ...(t >= schemeAt ? [Flat(h, "#000000").style({ opacity: 0.32 * ramp(t, schemeAt, schemeAt + 0.4) })] : []),
  )
}

const Sees = Video.view({
  name: "Sees",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = onTwos(now) / fps
    const scene =
      t < 9
        ? Stage3(h, t, now.frame)
        : t < 12
          ? Card(h, ["corte tells your agent", "what every frame shows", "and how every mix sounds."], 66)
          : Card(h, ["Sometimes", "a little too well."], 86, true)
    return Printed(h, now, h.group(scene, Dust(h, now.frame)))
  },
})

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: 0.5, sound: foley.tock, gain: 0.5 },
  ...strokes(lines).map((at) => ({ at, sound: key, gain: 0.6 })),
  { at: snapAt - 0.3, sound: foley.slideUp, gain: 0.6 },
  { at: snapAt, sound: foley.clap, gain: 1.0 },
  { at: snapAt + 0.02, sound: Foley.snip(), gain: 0.8 },
  { at: schemeAt, sound: foley.chuckle2, gain: 0.9 },
  { at: 12, sound: foley.stab, gain: 0.7 },
]

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
  timeline: () => Film.shot(Sees, cues(sounds), { length: "16 seconds" }),
}).pipe(Composition.entry)
