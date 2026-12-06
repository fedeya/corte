import { Composition, Film, Foley, Video } from "corte"
import { gloveAssets, Hand } from "../hands.ts"
import { Hose } from "../ink.ts"
import { keyAssets, type KeyName } from "../keys.ts"
import { color, Dust, font, type Format, fps, onTwos, per, Print, Printed, wide } from "../look.ts"
import { foley, foleyAssets } from "../sounds.ts"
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
  Pose,
  ramp,
  Shadow,
  shakeOf,
  Stage,
} from "../stage.ts"
import { Roll } from "../strip.ts"

// Reel A, part 1: ¡Corten! The director shouts, Clac claps, and the film is cut: the picture
// slips in the gate, a splice goes by, and the director is gone, all but his beret. Clac smiles;
// for four frames, it doesn't. The card says who Clac is, and Clac's glove edits the card until
// it says what Clac means. Then it takes the beret, and rubs its gloves.
//
//   bun run corte render examples/rollo/reel/Corten.ts --output examples/rollo/out/reel/1.mp4
//   bun run corte render examples/rollo/reel/tall/Corten.ts --output examples/rollo/out/tall/1.mp4

const shoutAt = 1.5
const clapAt = 2.5
const goneAt = clapAt + 2 / 24
const landAt = 3.0
const darkFrom = 5.0
/** The two words the glove takes off the card, and when it has them. */
const grabs = [7.25, 8.75] as const
/** How long the glove takes to reach a word, and to pull it off the card. */
const reach = 0.4
const pull = 0.5
/** When the card is left saying it, and goes dark. */
const saidAt = grabs[1] + pull
const darkCard = saidAt + 0.25
/** When the beret is on, and when Clac, wearing it, starts rubbing its gloves. */
const crowned = 12
const scheming = 13.1
export const length = 14.5

/**
 * Where everyone stands, and how big. Wide, Clac and the director face each other across the stage;
 * tall, the director stands upstage and Clac downstage of him, in front and bigger, and the shout
 * and the beret's fall have the wall above them.
 */
const stagingOf = (f: Format) =>
  per(f, {
    wide: {
      clac: { x: 330, ground: f.floor, size: 1 },
      mega: { x: 1085, ground: f.floor, size: 1 },
      clacInFront: false,
      taker: { x: 560, ground: f.floor, size: 1 },
      beretX: 790,
      word: { x: 775, y: 110, size: 68 },
      shoutFrom: { x: 790, y: 280 },
    },
    tall: {
      clac: { x: 330, ground: f.front, size: 1.15 },
      mega: { x: 720, ground: f.floor, size: 1 },
      clacInFront: true,
      taker: { x: 450, ground: f.front, size: 1.2 },
      beretX: 720,
      word: { x: 600, y: 520, size: 104 },
      shoutFrom: { x: 425, y: 780 },
    },
  })
type Staging = ReturnType<typeof stagingOf>

/** The beret on the floor, or falling to it from the director's head. */
const FallingBeret = (h: Video.H, f: Format, at: Staging, t: number) => {
  const floor = at.mega.ground
  const fall = Math.min(1, Math.max(0, (t - goneAt) / (landAt - goneAt)) ** 2)
  const bounce = t >= landAt ? Math.abs(Math.sin((t - landAt) * 14)) * Math.exp(-(t - landAt) * 8) * 34 : 0
  const top = floor - 750 * at.mega.size
  const x = at.mega.x + 40 + (at.beretX - at.mega.x - 40) * fall
  const y = top + (floor - top) * fall - bounce
  return [Shadow(h, f, x, 60 * fall, floor + 4), Beret(h, x, y, -30 + 390 * fall, 130)]
}

const Wide = (h: Video.H, f: Format, at: Staging, t: number, frame: number) => {
  const { clac: c, mega: m } = at
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const winding = during(t, 1.0, shoutAt)
  const shouting = t >= shoutAt && t < goneAt
  const kick = shouting ? Math.exp(-(t - shoutAt) * 7) : 0
  const mega: KeyName = shouting ? "mega-shout" : winding ? "mega-wind" : "mega-idle"
  const megaSquash = winding ? 1 - 0.06 * ramp(t, 1.0, 1.4) : shouting ? 1 + 0.08 * kick : 1 + 0.012 * bob
  // Clac jumps at the shout and hangs in the air until it lands, clapping, on the beat.
  const jumping = during(t, shoutAt, clapAt)
  const jump = jumping ? Math.sin(((t - shoutAt) / (clapAt - shoutAt)) * Math.PI) * 130 : 0
  const clapping = during(t, clapAt, 2.8)
  const clac: KeyName = clapping ? "clac-clap" : jumping ? "clac-jump" : "clac-idle"
  const clacTall = (clac === "clac-clap" ? 410 : clac === "clac-jump" ? 700 : 560) * c.size
  const clacSquash = clapping
    ? 1 - 0.14 * Math.exp(-(t - clapAt) * 12)
    : jumping
      ? 1 + 0.05 * Math.sin(((t - shoutAt) / (clapAt - shoutAt)) * Math.PI)
      : 1 - 0.02 * bob
  const hit = clapping ? 1 - ramp(t, clapAt, clapAt + 0.25) : 0
  const word = shouting ? ramp(t, shoutAt, shoutAt + 0.15) : 0
  const gone = t >= goneAt
  const clacs = [
    Shadow(h, f, c.x, (180 - jump * 0.5) * c.size, c.ground + 4),
    Pose(h, clac, c.x, c.ground - jump * c.size, clacTall, clacSquash),
  ]
  const megas = gone
    ? FallingBeret(h, f, at, t)
    : [
        Shadow(h, f, m.x, 200 * m.size, m.ground + 4),
        Pose(
          h,
          mega,
          m.x + (shouting ? shakeOf(frame, 4) : 0),
          m.ground,
          (mega === "mega-shout" ? 760 : 830) * m.size,
          megaSquash,
          true,
        ),
      ]
  return h.group(
    Stage(h, f),
    ...(at.clacInFront ? [...megas, ...clacs] : [...clacs, ...megas]),
    ...(shouting ? Burst(h, at.shoutFrom.x, at.shoutFrom.y, 150, 230, 1 - ramp(t, shoutAt, clapAt) * 0.6) : []),
    ...(hit > 0 ? Burst(h, c.x + 190 * c.size, c.ground - 362 * c.size, -60, 40, hit, 1.3) : []),
    ...(shouting
      ? [
          h.group
            .translateBy({ x: at.word.x, y: at.word.y + 60 * (1 - word) })
            .transform({ scale: 0.4 + 0.6 * word, rotation: -5 })
            .children(
              h.label
                .geometry({ x: 0, y: 0 })
                .style({ font: font.sign, fontSize: at.word.size, fill: color.ink, anchor: "middle", letterSpacing: 4 })
                .children("¡CORTEN!"),
            ),
        ]
      : []),
  )
}

/**
 * Clac to camera, sweet; for four frames the other face, pushed in and darkened. Tall, it comes
 * closer still, its elbows past the frame's sides.
 */
const Smile = (h: Video.H, f: Format, t: number, frame: number) => {
  const close = per(f, { wide: { x: 720, y: 1080, size: 1 }, tall: { x: 540, y: 1950, size: 1.25 } })
  const local = frame - Math.round(darkFrom * fps)
  const dark = local >= 0 && local < 4
  const breathe = Math.sin((t - 4) * Math.PI * 2)
  return h.group(
    Stage(h, f, false),
    h.group
      .translateBy({ x: close.x, y: close.y + (dark ? 110 * close.size : 0) })
      .transform({ scale: (dark ? 1.12 : 1) * close.size, rotation: dark ? 0 : 1.2 * breathe })
      .children(dark ? Pose(h, "clac-dark", 0, 0, 1091) : Pose(h, "clac-sweet2", 0, 0, 1000, 1 + 0.008 * breathe)),
    ...(dark ? [Flat(h, f, "#000000").style({ opacity: 0.42 })] : []),
  )
}

/**
 * Clac on the stage beside the beret, bending for it, and wearing it; then, the beret on, rubbing
 * its gloves, as the picture moves in on it.
 */
const Takes = (h: Video.H, f: Format, at: Staging, t: number) => {
  const { beretX, taker } = at
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const bending = during(t, 11, crowned)
  const worn = t >= crowned
  const pop = worn ? Math.exp(-(t - crowned) * 10) : 0
  // The beret on: a hop for joy, then the gloves.
  const hop = during(t, crowned, crowned + 0.4) ? Math.sin(((t - crowned) / 0.4) * Math.PI) * 50 : 0
  const rub = Math.sin(t * Math.PI * 6)
  const closer = 1 + 0.3 * ramp(t, crowned + 0.4, length)
  const clac = worn
    ? t >= scheming
      ? Crowned(h, "clac-scheme", taker.x + 4 * rub, taker.ground, 560 * taker.size, 1 - 0.012 * Math.abs(rub))
      : Crowned(h, "clac-idle", taker.x, taker.ground - hop, 560 * taker.size, 1 - 0.02 * bob + 0.1 * pop)
    : bending
      ? Pose(h, "clac-bend", taker.x, taker.ground, 560 * taker.size)
      : Pose(h, "clac-idle", taker.x, taker.ground, 560 * taker.size, 1 - 0.02 * bob)
  // Into the picture, round a point on Clac's middle.
  const focus = { x: taker.x, y: taker.ground - 280 * taker.size }
  return h.group(
    Stage(h, f),
    h.group
      .translateBy({ x: focus.x, y: focus.y })
      .transform({ scale: closer })
      .children(
        h.group
          .translateBy({ x: -focus.x, y: -focus.y })
          .children(
            Shadow(h, f, taker.x, (180 - hop * 0.6) * taker.size, taker.ground + 4),
            ...(worn
              ? []
              : [Shadow(h, f, beretX, 60, taker.ground + 4), Beret(h, beretX, taker.ground, 0, 130 * taker.size)]),
            clac,
          ),
      ),
  )
}

/**
 * The card's words, as the glove leaves them: each piece and the moment the glove has it. A piece
 * it has is a hole in the line until the line is set again without it.
 */
const pieces: ReadonlyArray<{ readonly text: string; readonly taken: number }> = [
  { text: "Clac is corte", taken: Infinity },
  { text: "'s", taken: grabs[1] },
  { text: " friendly", taken: grabs[0] },
  { text: " mascot", taken: grabs[1] },
  { text: ".", taken: Infinity },
]

/**
 * About how wide `text` is in the card's letters at `size`: Limelight's capitals and lower case,
 * its narrow i, l and stops, and the tracking, measured against its frames. Enough to put a glove
 * on a word.
 */
const widthOf = (text: string, size: number) =>
  1.18 *
  Array.from(text).reduce(
    (sum, c) =>
      sum +
      2 +
      size *
        (c === " "
          ? 0.26
          : "il.'".includes(c)
            ? 0.24
            : "mw".includes(c)
              ? 0.7
              : c === c.toUpperCase() && c !== c.toLowerCase()
                ? 0.62
                : 0.47),
    0,
  )

type Piece = (typeof pieces)[number]

/** The text of a row of pieces, without the space its first word brought from the line before. */
const textOf = (row: ReadonlyArray<Piece>) =>
  row
    .map((piece) => piece.text)
    .join("")
    .trimStart()

/**
 * The pieces in rows no wider than `room`: a row breaks only before a word, so "'s" and the stop
 * stay with the word before them.
 */
const rowsOf = (kept: ReadonlyArray<Piece>, size: number, room: number) => {
  const rows: Array<Array<Piece>> = []
  for (const piece of kept) {
    const row = rows.at(-1)
    if (row === undefined || (piece.text.startsWith(" ") && widthOf(textOf([...row, piece]), size) > room)) {
      rows.push([piece])
    } else row.push(piece)
  }
  return rows
}

/**
 * "Clac is corte's friendly mascot.", and a white glove that reaches in from the right twice, as
 * it took the leader's 3, and takes a word off the card each time. What it leaves: "Clac is
 * corte." The card goes dark under it. The words are set in rows no wider than `room`, set again
 * each time the glove has taken one.
 */
const EditedCard = (h: Video.H, f: Format, t: number, size: number, room: number) => {
  const { width, height } = f
  const kept = pieces.filter((piece) => t < piece.taken + pull)
  const rows = rowsOf(kept, size, room)
  const leading = size * 1.3
  const rowY = (index: number) => height / 2 + size * 0.35 + (index - (rows.length - 1) / 2) * leading
  const grab = grabs.find((at) => during(t, at - reach, at + pull))
  // The piece the glove is after: its row, and where it is in the row.
  const inRow = rows.findIndex((row) => row.some((piece) => piece.taken === grab))
  const row = rows[inRow] ?? []
  const wanted = row.filter((piece) => piece.taken === grab)
  const first = wanted[0]
  const before = first === undefined ? [] : row.slice(0, row.indexOf(first))
  const left = width / 2 - widthOf(textOf(row), size) / 2
  const fromX = left + widthOf(textOf(before), size)
  const word = wanted.map((piece) => piece.text).join("")
  const lead = before.length === 0 ? "" : word.slice(0, word.length - word.trimStart().length)
  const wordX = fromX + widthOf(lead, size) + widthOf(word.trim(), size) / 2 - size * 0.12
  const y = rowY(Math.max(0, inRow))
  const dark = t >= darkCard
  const grow = 1 + 0.12 * ramp(t, darkCard, darkCard + 1.2)
  const glove =
    grab === undefined || first === undefined
      ? []
      : (() => {
          const reached = ramp(t, grab - reach, grab)
          const away = ramp(t, grab, grab + pull)
          const held = t >= grab
          const wrist: readonly [number, number] = [
            width + 140 - reached * (width + 140 - wordX - 40) + away * 900,
            y - size * 0.55 - away * 60,
          ]
          const fist: readonly [number, number] = [wrist[0], wrist[1] + 30]
          // The word goes with the fist from where it stood in the line.
          const moved = { x: away * 900, y: -away * 60 }
          return [
            ...(held
              ? [
                  h.group
                    .translateBy({ x: wordX + moved.x, y: y + moved.y })
                    .transform({ rotation: -14 * away })
                    .children(
                      h.label
                        .geometry({ x: 0, y: 0 })
                        .style({
                          font: cardFont,
                          fontSize: size,
                          fill: color.paper,
                          anchor: "middle",
                          letterSpacing: 2,
                        })
                        .children(word.trim()),
                    ),
                ]
              : []),
            Hose(h, [width + 300, y + 220], held ? [fist[0], fist[1] - 26] : wrist, -0.12, 40, color.paper),
            held ? Hand(h, "fist", "right", fist, -60 - 20 * away, 170) : Hand(h, "open", "left", wrist, -90, 170),
          ]
        })()
  return h.group(
    Card(h, f, [], size, dark),
    h.group
      .translateBy({ x: width / 2, y: height / 2 })
      .transform({ scale: grow })
      .children(
        ...rows.map((pieces, index) =>
          h.label
            .geometry({ x: 0, y: rowY(index) - height / 2 })
            .style({ font: cardFont, fontSize: size, fill: color.paper, anchor: "middle", letterSpacing: 2 })
            .children(
              // The word in the glove leaves its place in the line empty: inked in the card's black.
              ...pieces.map((piece, at) => {
                const text = at === 0 ? piece.text.trimStart() : piece.text
                return grab !== undefined && piece.taken === grab && t >= grab
                  ? h.span.style({ fill: dark ? "#050505" : color.ink }).children(text)
                  : text
              }),
            ),
        ),
      ),
    ...glove,
  )
}

/** The director shouting ¡Corten!, as he was before the cut: for a film that runs the reel again. */
export const Shouting = (h: Video.H, f: Format, frame: number) => Wide(h, f, stagingOf(f), shoutAt + 0.3, frame)

export const corten = (f: Format) => {
  const at = stagingOf(f)
  // Wide, the card in one line; tall, bigger, in as many rows as it needs.
  const card = per(f, { wide: { size: 70, room: f.width }, tall: { size: 66, room: 900 } })
  const Corten = Video.view({
    name: "Corten",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = onTwos(now) / fps
      // The splice: four frames on ones, the picture with the director in it sliding up out of
      // the gate and the one without him coming up after it.
      const spliced = now.frame - Math.round(clapAt * fps)
      const scene =
        spliced >= 0 && spliced < 4
          ? Roll(
              h,
              f,
              [0.18, 0.42, 0.68, 0.9][spliced] ?? 1,
              Wide(h, f, at, clapAt - 0.05, now.frame),
              Wide(h, f, at, goneAt + 0.1, now.frame),
            )
          : t < 4
            ? Wide(h, f, at, t, now.frame)
            : t < 6
              ? Smile(h, f, t, now.frame)
              : t < 11
                ? EditedCard(h, f, t, card.size, card.room)
                : Takes(h, f, at, t)
      // The picture lands a little hard after the splice.
      const bump = spliced >= 4 && spliced < 7 ? ([10, -5, 2][spliced - 4] ?? 0) : 0
      return Printed(h, f, now, h.group(h.group.translateBy({ x: 0, y: bump }).children(scene), Dust(h, f, now.frame)))
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: {
      fonts: [font.sign, cardFont],
      images: [...keyAssets, ...gloveAssets],
      sources: [Print],
      sounds: foleyAssets,
    },
    timeline: () => Film.shot(Corten, cues(sounds), { length: `${length} seconds` }),
  })
}

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: shoutAt, sound: foley.shout, gain: 0.9 },
  { at: shoutAt + 0.05, sound: foley.slideUp, gain: 0.5 },
  { at: clapAt, sound: foley.clap, gain: 1.0 },
  { at: clapAt, sound: Foley.snip(), gain: 0.9 },
  { at: clapAt + 0.04, sound: foley.thud, gain: 0.5 },
  { at: goneAt + 0.02, sound: foley.slideDown, gain: 0.7 },
  { at: landAt, sound: foley.tock, gain: 0.5 },
  { at: darkFrom, sound: foley.stab, gain: 0.8 },
  // The glove, twice: in on a slide, a pop as it takes the word, and off.
  ...grabs.flatMap((at) => [
    { at: at - reach, sound: foley.slideUp, gain: 0.45 },
    { at, sound: Foley.pop(), gain: 0.8 },
    { at: at + 0.1, sound: foley.slideDown, gain: 0.45 },
  ]),
  { at: darkCard, sound: foley.stab, gain: 0.6 },
  { at: darkCard + 0.2, sound: foley.chuckle1, gain: 0.8 },
  { at: crowned, sound: foley.tock, gain: 1.4 },
  { at: crowned + 0.02, sound: foley.slideUp, gain: 0.4 },
  { at: scheming + 0.15, sound: foley.chuckle2, gain: 0.8 },
]

export default corten(wide).pipe(Composition.entry)
