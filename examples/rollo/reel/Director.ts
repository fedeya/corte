import { Composition, Film, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { Dust, font, type Format, fps, onTwos, per, Print, Printed, Picture, wide } from "../look.ts"
import { foley, foleyAssets, key } from "../sounds.ts"
import {
  Card,
  cardFont,
  Crowned,
  cues,
  type Cue,
  during,
  IdleEyes,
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
//   bun run corte render examples/rollo/reel/tall/Director.ts --output examples/rollo/out/tall/2.mp4

/**
 * Where Clac and the typewriter stand, and how big. Wide, side by side, Clac crossing to the
 * machine to wave; tall, the machine rolls in downstage, in front and bigger, and Clac stays
 * upstage of it, waving down at it.
 */
const stagingOf = (f: Format) =>
  per(f, {
    wide: {
      clac: { x: 380, ground: f.floor, size: 1 },
      wave: { x: 640, ground: f.floor, size: 1 },
      machine: { x: 1080, ground: f.floor, size: 1 },
    },
    tall: {
      clac: { x: 250, ground: f.floor, size: 1 },
      wave: { x: 270, ground: f.floor, size: 1 },
      machine: { x: 770, ground: f.front, size: 1.2 },
    },
  })
type Staging = ReturnType<typeof stagingOf>

const lines: ReadonlyArray<Line> = [
  { text: "// curtains", at: 6 },
  { text: "// a floor", at: 7 },
  { text: "// some light", at: 8 },
]
const lineEnd = (index: number) => (lines[index]?.at ?? 0) + (lines[index]?.text.length ?? 0) / 16

/**
 * The stage as the typewriter has built it by `t`, and the two of them on it. With `look`, Clac's
 * eyes move: 0 at us, 1 at the typewriter beside it (as the drawing has them).
 */
const Built = (h: Video.H, f: Format, at: Staging, t: number, frame: number, clac: "idle" | "wave", look?: number) => {
  const { machine } = at
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const idle = (stands: Staging["clac"]) => {
    const tall = 560 * stands.size
    const squash = 1 - 0.02 * bob
    return look === undefined
      ? Crowned(h, "clac-idle", stands.x, stands.ground, tall, squash)
      : h.group
          .geometry({ at: { x: stands.x, y: stands.ground } })
          .style({ transform: { origin: { x: 0, y: 0 }, scaleY: squash, scaleX: 2 - squash } })
          .children(Crowned(h, "clac-idle", 0, 0, tall), ...IdleEyes(h, tall, look))
  }
  // In from the right, rocking, and a hop where it stops.
  const roll = ramp(t, 0.4, 1.5)
  const x = machine.x + 700 * (1 - roll)
  const hop = during(t, 1.5, 1.8) ? Math.sin(((t - 1.5) / 0.3) * Math.PI) * 26 : 0
  const curtains = ramp(t, lineEnd(0), lineEnd(0) + 0.35)
  const curtainBob = t > lineEnd(0) + 0.35 ? Math.sin((t - lineEnd(0)) * 12) * Math.exp(-(t - lineEnd(0)) * 5) * 14 : 0
  const boards = linear(t, lineEnd(1), lineEnd(1) + 0.25)
  const light = t >= lineEnd(2) ? 1 : 0
  const waving = clac === "wave"
  const stands = waving ? at.wave : at.clac
  return Picture(h).children(
    Stage(h, f, false),
    Boards(h, f, boards),
    Curtains(h, f, curtains, curtainBob),
    Spotlight(h, f, stands.x, light, 230, stands.ground),
    Shadow(h, f, stands.x, 170 * stands.size, stands.ground + 4),
    // Waving: the whole drawing rocks from its feet, on twos, and the glove's arcs show the wave.
    waving
      ? Picture(h).children(
          h.group
            .geometry({ at: { x: stands.x, y: stands.ground } })
            .style({ transform: { origin: { x: 0, y: 0 }, rotation: (Math.floor(t * 6) % 2 === 0 ? -1 : 1) * 5 } })
            .children(Crowned(h, "clac-wave", 0, 0, 560 * stands.size)),
          ...[0, 1].map((index) =>
            h.path
              .source(
                `M ${stands.x + 120 + index * 40} ${stands.ground - 650 * stands.size - index * 20} q 40 -30 80 0`,
              )
              .style({ stroke: { color: "#141311", width: 6, cap: "round" } }),
          ),
        )
      : idle(stands),
    Shadow(h, f, x, 190 * machine.size, machine.ground + 4),
    h.group
      .geometry({ at: { x: 0, y: -hop } })
      .children(Typewriter(h, x, machine.ground, t, frame, lines, 420 * machine.size)),
    ...(t >= (lines[0]?.at ?? 0) - 0.4
      ? [
          Sheet(
            h,
            x - 20 * machine.size,
            machine.ground - 290 * machine.size,
            t,
            lines,
            440 * machine.size,
            46 * machine.size,
          ),
        ]
      : []),
  )
}

/**
 * Between "It can't see a thing." and "I like that in a boss.", Clac smiles at us, sweet as ever;
 * its eyes slide to the typewriter, stay on it a moment, and come back to us. The line is the
 * wicked part, and it lands on an innocent face.
 */
const glanceAt = 13.5
const backAt = 14.05
const lookOf = (t: number) => ramp(t, glanceAt, glanceAt + 0.15) * (1 - ramp(t, backAt, backAt + 0.12))

export const director = (f: Format) => {
  const at = stagingOf(f)
  const meet = per(f, { wide: ["Meet your new director."], tall: ["Meet your", "new director."] })
  const writes = per(f, {
    wide: ["It doesn't shout. It doesn't eat.", "It writes one TypeScript file."],
    tall: ["It doesn't shout.", "It doesn't eat.", "It writes one", "TypeScript file."],
  })
  const blind = per(f, { wide: ["It can't see a thing."], tall: ["It can't", "see a thing."] })
  const Director = Video.view({
    name: "Director",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = onTwos(now) / fps
      const scene =
        t < 2
          ? Built(h, f, at, t, now.frame, "idle")
          : t < 4
            ? Card(h, f, meet, 78)
            : t < 6
              ? Card(h, f, writes, 66)
              : t < 10
                ? Built(h, f, at, t, now.frame, "idle")
                : t < 11.5
                  ? Built(h, f, at, t, now.frame, "wave")
                  : t < 13
                    ? Card(h, f, blind, 78)
                    : t < 14.5
                      ? Built(h, f, at, t, now.frame, "idle", lookOf(t))
                      : Card(h, f, ["I like that", "in a boss."], 86, true)
      return Printed(h, f, now, Picture(h).children(scene, Dust(h, f, now.frame)))
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
    timeline: () => Film.shot(Director, cues(sounds), { length: "18 seconds" }),
  })
}

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: 0.4, sound: foley.roll, gain: 0.6 },
  { at: 1.5, sound: foley.bell, gain: 0.7 },
  ...strokes(lines).map((at) => ({ at, sound: key, gain: 0.6 })),
  ...lines.map((_, index) => ({ at: lineEnd(index), sound: foley.bell, gain: 0.35 })),
  { at: lineEnd(0), sound: foley.thud, gain: 0.7 },
  { at: lineEnd(1), sound: foley.slideUp, gain: 0.45 },
  { at: lineEnd(2), sound: foley.clap, gain: 0.7 },
  // "I like that in a boss.": no dark sound, only a snicker under the line.
  { at: 14.8, sound: foley.chuckle1, gain: 0.75 },
]

export default director(wide).pipe(Composition.entry)
