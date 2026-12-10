import { Composition, Film, Foley, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { opening, openingBox, showSize } from "./held.ts"
import { color, Dust, font, type Format, fps, onTwos, per, Print, Printed, Picture, wide } from "../look.ts"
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
//   bun run corte render examples/rollo/reel/tall/Sees.ts --output examples/rollo/out/tall/3.mp4

/**
 * Where Clac and the typewriter stand, and how big. Wide, side by side; tall, the machine downstage,
 * in front and bigger, and Clac upstage of it, showing it the frame across the stage, then leaping
 * down onto it.
 */
const stagingOf = (f: Format) =>
  per<{
    readonly clac: Spot
    readonly machine: Spot
    readonly machineInFront: boolean
    /** When the film cuts in close on the frame Clac shows, if it does. */
    readonly insert?: { readonly from: number; readonly to: number }
  }>(f, {
    wide: {
      clac: { x: 500, ground: f.floor, size: 1 },
      machine: { x: 1080, ground: f.floor, size: 1 },
      machineInFront: false,
    },
    // On a phone the frame is a few pixels across from where Clac stands: the film cuts in on it,
    // as a silent picture cut to an insert of a letter, and back before the machine types.
    tall: {
      clac: { x: 250, ground: f.floor, size: 1 },
      machine: { x: 770, ground: f.front, size: 1.2 },
      machineInFront: true,
      insert: { from: 0.9, to: 2.4 },
    },
  })
interface Spot {
  readonly x: number
  readonly ground: number
  readonly size: number
}
type Staging = ReturnType<typeof stagingOf>

const lines: ReadonlyArray<Line> = [
  { text: "corte frame 2.6s", at: 2.5 },
  { text: "a clapperboard.", at: 3.75 },
  { text: "a beret.", at: 4.75 },
  { text: "no director.", at: 5.5 },
]
const snapAt = 7.5
/** When Clac has landed from the snap, and the other face slips out. */
const schemeAt = snapAt + 0.6
/** The typewriter's bell: Clac has the sweet face back on before anyone could look. */
const caughtAt = schemeAt + 0.55

/**
 * What Clac shows the machine, in the frame it holds: the stage after the cut, an empty floor and a
 * beret on it. Drawn with Clac's drawing, at its feet (`x`, `ground`), `tall` high and squashed as
 * it is, in the trace's own pixels, and clipped to the frame's inside: so it fills the frame to its
 * edge and goes under the thumb.
 */
const Evidence = (h: Video.H, x: number, ground: number, tall: number, squash: number) => {
  const scale = tall / showSize.height
  const box = openingBox
  const floorAt = box.y + box.height * 0.69
  return h.group
    .geometry({ at: { x, y: ground } })
    .style({ transform: { origin: { x: 0, y: 0 }, scaleY: squash, scaleX: 2 - squash } })
    .children(
      h.group
        .geometry({ at: { x: (-showSize.width / 2) * scale, y: -showSize.height * scale } })
        .style({ transform: { origin: { x: 0, y: 0 }, scale } })
        .children(
          h.group
            .style({ clip: { d: opening } })
            .children(
              h.rect
                .geometry({ at: { x: box.x, y: box.y }, width: box.width, height: box.height })
                .style({ fill: color.light }),
              h.rect
                .geometry({ at: { x: box.x, y: floorAt }, width: box.width, height: box.y + box.height - floorAt })
                .style({ fill: color.mid }),
              h.path
                .source(`M ${box.x} ${floorAt} L ${box.x + box.width} ${floorAt}`)
                .style({ stroke: { color: color.ink, width: 16 } }),
              Beret(h, box.x + box.width * 0.62, floorAt, 0, box.width * 0.36),
            ),
        ),
    )
}

/**
 * Close on the frame Clac shows: its inside, as wide as most of the picture, in the middle of it, the
 * gloves at its corners. The camera creeps in while it holds.
 */
const Insert = (h: Video.H, f: Format, t: number, from: number, to: number) => {
  const scale = ((f.width * 0.66) / openingBox.width) * (1 + 0.05 * ramp(t, from, to))
  const tall = showSize.height * scale
  // The drawing placed so the frame's inside is in the middle of the picture.
  const x = f.width / 2 - (openingBox.x + openingBox.width / 2 - showSize.width / 2) * scale
  const ground = f.height * 0.46 + (showSize.height - (openingBox.y + openingBox.height / 2)) * scale
  return Picture(h).children(
    Stage(h, f, false),
    Crowned(h, "clac-show", x, ground, tall),
    Evidence(h, x, ground, tall, 1),
  )
}

const Stage3 = (h: Video.H, f: Format, at: Staging, t: number, frame: number) => {
  if (at.insert !== undefined && during(t, at.insert.from, at.insert.to)) {
    return Insert(h, f, t, at.insert.from, at.insert.to)
  }
  const { clac: c, machine: m } = at
  /** Over the machine, where Clac lands to clap the sheet. */
  const overX = m.x - 90 * m.size
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const showing = t < snapAt
  const snapping = during(t, snapAt, snapAt + 0.6)
  const hit = snapping ? 1 - ramp(t, snapAt, snapAt + 0.3) : 0
  // The sheet's scraps, falling after the snap.
  const scraps = during(t, snapAt, snapAt + 1.2)
    ? [0, 1, 2, 3].map((index) => {
        const age = t - snapAt
        const x = m.x - 120 * m.size + index * 70 + Math.sin(age * 6 + index) * 30
        const y = m.ground - 430 * m.size + age * age * 900 * (0.7 + index * 0.1)
        return h.group
          .geometry({ at: { x, y } })
          .style({ transform: { origin: { x: 0, y: 0 }, rotation: age * 300 * (index % 2 === 0 ? 1 : -1) } })
          .children(
            h.rect
              .geometry({ at: { x: -27, y: -20 }, width: 54, height: 40 })
              .style({ fill: color.paper, stroke: { color: color.ink, width: 3 } }),
          )
      })
    : []
  // The leap at the sheet: a quarter second in the air, from where it stood to over the machine.
  const leaping = during(t, snapAt - 0.3, snapAt)
  const leap = (t - (snapAt - 0.3)) / 0.3
  const along = (from: number, to: number) => from + (to - from) * leap
  const clac = leaping
    ? Crowned(
        h,
        "clac-jump",
        along(c.x, overX),
        along(c.ground, m.ground) - 260 * Math.sin(leap * Math.PI * 0.6),
        640 * along(c.size, m.size),
      )
    : snapping
      ? Crowned(h, "clac-clap", overX, m.ground - 300 * Math.sin(((t - snapAt) / 0.6) * Math.PI), 410 * m.size)
      : showing
        ? Crowned(h, "clac-show", c.x, c.ground, 560 * c.size, 1 - 0.012 * bob)
        : t < caughtAt
          ? Crowned(h, "clac-scheme", c.x, c.ground, 560 * c.size, 1 - 0.015 * Math.abs(Math.sin(Math.PI * t * 4)))
          : // The bell, and the sweet face is back on with a start: a squash that settles.
            Crowned(h, "clac-idle", c.x, c.ground, 560 * c.size, 1 - 0.08 * Math.exp(-(t - caughtAt) * 9) - 0.02 * bob)
  const showingFrame = showing && !leaping ? [Evidence(h, c.x, c.ground, 560 * c.size, 1 - 0.012 * bob)] : []
  const machine = [
    Typewriter(h, m.x, m.ground, t, frame, lines, 420 * m.size),
    ...(t < snapAt ? [Sheet(h, m.x + 10 * m.size, m.ground - 290 * m.size, t, lines, 440 * m.size, 46 * m.size)] : []),
  ]
  // Upstage of a machine in front, Clac is behind it; once it leaps, it's over it.
  const behind = at.machineInFront && !leaping && !snapping
  return Picture(h).children(
    Stage(h, f, false),
    Boards(h, f, 1),
    Curtains(h, f, 1, 0),
    Spotlight(h, f, c.x, 1, 230, c.ground),
    snapping ? Shadow(h, f, overX, 170 * m.size, m.ground + 4) : Shadow(h, f, c.x, 170 * c.size, c.ground + 4),
    Shadow(h, f, m.x, 190 * m.size, m.ground + 4),
    ...(behind ? [clac, ...showingFrame, ...machine] : [...machine, clac, ...showingFrame]),
    ...(hit > 0 ? Burst(h, overX, m.ground - 470 * m.size, -150, -30, hit, 1.4) : []),
    ...scraps,
    // The house lights dip on it, and come back up with the bell.
    ...(during(t, schemeAt, caughtAt)
      ? [Flat(h, f, "#000000").style({ opacity: 0.3 * ramp(t, schemeAt, schemeAt + 0.3) })]
      : []),
  )
}

export const sees = (f: Format) => {
  const at = stagingOf(f)
  const tells = per(f, {
    wide: ["corte tells your agent", "what every frame shows", "and how every mix sounds."],
    tall: ["corte tells", "your agent what", "every frame shows", "and how every", "mix sounds."],
  })
  const well = per(f, { wide: ["Sometimes", "a little too well."], tall: ["Sometimes", "a little", "too well."] })
  const Sees = Video.view({
    name: "Sees",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = onTwos(now) / fps
      const scene = t < 9 ? Stage3(h, f, at, t, now.frame) : t < 12 ? Card(h, f, tells, 66) : Card(h, f, well, 86, true)
      return Printed(h, f, now, Picture(h).children(scene, Dust(h, f, now.frame)))
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
    timeline: () => Film.shot(Sees, cues(sounds), { length: "16 seconds" }),
  })
}

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: 0.5, sound: foley.tock, gain: 1.4 },
  ...strokes(lines).map((at) => ({ at, sound: key, gain: 0.6 })),
  { at: snapAt - 0.3, sound: foley.slideUp, gain: 0.6 },
  { at: snapAt, sound: foley.clap, gain: 1.0 },
  { at: snapAt + 0.02, sound: Foley.snip(), gain: 0.8 },
  // The mask slips: a snicker, and the bell catches it. No dark sound: the band's other face plays.
  { at: schemeAt, sound: foley.chuckle1, gain: 0.8 },
  { at: caughtAt, sound: foley.bell, gain: 0.7 },
]

export default sees(wide).pipe(Composition.entry)
