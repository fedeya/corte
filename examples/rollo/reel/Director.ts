import { Composition, Film, Video } from "corte"
import { keyAssets } from "../keys.ts"
import { Dust, font, fps, onTwos, Print, Printed } from "../look.ts"
import { foley, foleyAssets, key } from "../sounds.ts"
import {
  Card,
  cardFont,
  Crowned,
  cues,
  type Cue,
  during,
  Flat,
  floor,
  linear,
  ramp,
  Shadow,
  Stage,
  typeFont,
} from "../stage.ts"
import { Boards, Curtains, type Line, Sheet, Spotlight, strokes, Typewriter } from "../typewriter.ts"

// Reel A, part 2: the new director. A typewriter with no face rolls in; every line it types builds
// the stage. Clac waves a glove in front of it: nothing. It can't see a thing. Clac likes that.
//
//   bun run corte render examples/rollo/reel/Director.ts --output examples/rollo/out/reel/2.mp4

const clacX = 380
const machineX = 1080
/** Where Clac stands to wave in front of it. */
const waveX = 640
const lines: ReadonlyArray<Line> = [
  { text: "// curtains", at: 6 },
  { text: "// a floor", at: 7 },
  { text: "// some light", at: 8 },
]
const lineEnd = (index: number) => (lines[index]?.at ?? 0) + (lines[index]?.text.length ?? 0) / 16

/** The stage as the typewriter has built it by `t`, and the two of them on it. */
const Built = (h: Video.H, t: number, frame: number, clac: "idle" | "wave") => {
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  // In from the right, rocking, and a hop where it stops.
  const roll = ramp(t, 0.4, 1.5)
  const x = machineX + 700 * (1 - roll)
  const hop = during(t, 1.5, 1.8) ? Math.sin(((t - 1.5) / 0.3) * Math.PI) * 26 : 0
  const curtains = ramp(t, lineEnd(0), lineEnd(0) + 0.35)
  const curtainBob = t > lineEnd(0) + 0.35 ? Math.sin((t - lineEnd(0)) * 12) * Math.exp(-(t - lineEnd(0)) * 5) * 14 : 0
  const boards = linear(t, lineEnd(1), lineEnd(1) + 0.25)
  const light = t >= lineEnd(2) ? 1 : 0
  const waving = clac === "wave"
  return h.group(
    Stage(h, false),
    Boards(h, boards),
    Curtains(h, curtains, curtainBob),
    Spotlight(h, waving ? waveX : clacX, light),
    Shadow(h, waving ? waveX : clacX, 170),
    // Waving: the whole drawing rocks from its feet, on twos, and the glove's arcs show the wave.
    waving
      ? h.group(
          h.group
            .translateBy({ x: waveX, y: floor })
            .transform({ rotation: (Math.floor(t * 6) % 2 === 0 ? -1 : 1) * 5 })
            .children(Crowned(h, "clac-wave", 0, 0, 560)),
          ...[0, 1].map((index) =>
            h.path
              .geometry({ d: `M ${waveX + 120 + index * 40} ${floor - 650 - index * 20} q 40 -30 80 0` })
              .style({ stroke: { color: "#141311", width: 6, cap: "round" } }),
          ),
        )
      : Crowned(h, "clac-idle", clacX, floor, 560, 1 - 0.02 * bob),
    Shadow(h, x, 190),
    h.group.translateBy({ x: 0, y: -hop }).children(Typewriter(h, x, t, frame, lines, 420)),
    ...(t >= (lines[0]?.at ?? 0) - 0.4 ? [Sheet(h, x - 20, floor - 290, t, lines, 440, 46)] : []),
  )
}

const Director = Video.view({
  name: "Director",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = onTwos(now) / fps
    const scene =
      t < 2
        ? Built(h, t, now.frame, "idle")
        : t < 4
          ? Card(h, ["Meet your new director."], 78)
          : t < 6
            ? Card(h, ["It doesn't shout. It doesn't eat.", "It writes one TypeScript file."], 66)
            : t < 10
              ? Built(h, t, now.frame, "idle")
              : t < 11.5
                ? Built(h, t, now.frame, "wave")
                : t < 13
                  ? Card(h, ["It can't see a thing."], 78)
                  : t < 14.5
                    ? h.group(
                        Stage(h, false),
                        h.group
                          .translateBy({ x: 720, y: 1290 })
                          .transform({ scale: 1 + 0.05 * linear(t, 13, 14.5) })
                          .children(Crowned(h, "clac-dark", 0, 0, 1091)),
                        Flat(h, "#000000").style({ opacity: 0.38 }),
                      )
                    : Card(h, ["I like that", "in a boss."], 86, true)
    return Printed(h, now, h.group(scene, Dust(h, now.frame)))
  },
})

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: 0.4, sound: foley.roll, gain: 0.6 },
  { at: 1.5, sound: foley.bell, gain: 0.7 },
  ...strokes(lines).map((at) => ({ at, sound: key, gain: 0.6 })),
  ...lines.map((_, index) => ({ at: lineEnd(index), sound: foley.bell, gain: 0.35 })),
  { at: lineEnd(0), sound: foley.thud, gain: 0.7 },
  { at: lineEnd(1), sound: foley.slideUp, gain: 0.45 },
  { at: lineEnd(2), sound: foley.clap, gain: 0.7 },
  { at: 13, sound: foley.stab, gain: 0.85 },
  // The other face, and this time Clac lets it laugh.
  { at: 13.35, sound: foley.chuckle2, gain: 0.85 },
]

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
  timeline: () => Film.shot(Director, cues(sounds), { length: "18 seconds" }),
}).pipe(Composition.entry)
