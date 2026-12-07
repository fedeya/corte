import { Composition, Film, Video } from "corte-video"
import { Clac3D, Clac3DShot } from "../clac3d.ts"
import { gloveAssets, Hand } from "../hands.ts"
import { Hose } from "../ink.ts"
import { keyAssets } from "../keys.ts"
import { color, Dust, font, type Format, fps, onTwos, per, Print, Printed, Picture, wide } from "../look.ts"
import { foley, foleyAssets, key } from "../sounds.ts"
import {
  Beret,
  Card,
  cardFont,
  Crowned,
  cues,
  type Cue,
  during,
  linear,
  ramp,
  Shadow,
  Stage,
  typeFont,
} from "../stage.ts"
import { Boards, Curtains, type Line, Sheet, Spotlight, strokes, Typewriter } from "../typewriter.ts"

// Reel A, part 4: the cast. The typewriter asks for Clac in 3D and gets it: the camera goes all the
// way round a drawing that turns out to have a back, and Clac, back on the boards, jumps for joy.
// Asked for a voice, it opens its mouth and a soprano comes out. All in one file. No humans were
// harmed. Mostly: and a white glove reaches in and takes the director's beret off the card. Clac
// stays out of sight; only its snicker is heard. Its face is kept for the end.
//
//   bun run corte render examples/rollo/reel/Cast.ts --output examples/rollo/out/reel/4.mp4
//   bun run corte render examples/rollo/reel/tall/Cast.ts --output examples/rollo/out/tall/4.mp4

/**
 * Where everyone stands, and how big. Wide, Clac and the typewriter side by side; tall, the machine
 * downstage, in front and bigger, Clac upstage of it, and Clac comes down to the front to sing.
 */
const stagingOf = (f: Format) =>
  per(f, {
    wide: {
      clac: { x: 480, ground: f.floor, size: 1 },
      machine: { x: 1080, ground: f.floor, size: 1 },
      singer: { x: 720, ground: f.floor, size: 1 },
      fov: 24,
    },
    tall: {
      clac: { x: 270, ground: f.floor, size: 1 },
      machine: { x: 770, ground: f.front, size: 1.2 },
      singer: { x: 540, ground: f.front - 80, size: 1.25 },
      fov: 34,
    },
  })
type Staging = ReturnType<typeof stagingOf>

const solid = 3
const back = 7
const sing = 9.5
/** The camera is round to the front again, and the clap stick opens wide, then claps. */
const round = back - 0.75
const clapAt = back - 0.2
/**
 * On "(Mostly.)", a glove comes down from over the frame and stops over the beret; it drops onto it,
 * closes on it, lifts it a little as if to weigh it, and yanks it out.
 */
const reachAt = 17.6
const overAt = 18.0
const touchAt = 18.3
const gripAt = 18.38
const pullAt = 18.75
const ask: ReadonlyArray<Line> = [{ text: "// clac, but in 3D", at: 1 }]
/** Eases 0 to 1 in and out. */
const smoothstep = (x: number) => x * x * (3 - 2 * x)
const askVoice: ReadonlyArray<Line> = [
  { text: "// clac, but in 3D", at: -10 },
  { text: "// with a voice", at: 8.4 },
]

const OnStage = (
  h: Video.H,
  f: Format,
  at: Staging,
  t: number,
  frame: number,
  lines: ReadonlyArray<Line>,
  pose: "idle" | "joy",
) => {
  const { clac: c, machine: m } = at
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  // Two hops for joy, each lower than the one before.
  const hop = Math.abs(Math.sin((t - back) * Math.PI * 2.8)) * Math.exp(-(t - back) * 1.6) * 90
  const clac =
    pose === "joy"
      ? Crowned(h, "clac-joy", c.x, c.ground - hop * c.size, 600 * c.size)
      : Crowned(h, "clac-idle", c.x, c.ground, 560 * c.size, 1 - 0.02 * bob)
  const machine = [
    Typewriter(h, m.x, m.ground, t, frame, lines, 420 * m.size),
    Sheet(h, m.x + 10 * m.size, m.ground - 290 * m.size, t, lines, 460 * m.size, 46 * m.size),
  ]
  // Whoever is downstage is drawn last, in front.
  const inFront = m.ground > c.ground
  return Picture(h).children(
    Stage(h, f, false),
    Boards(h, f, 1),
    Curtains(h, f, 1, 0),
    Spotlight(h, f, c.x, 1, 230, c.ground),
    Shadow(h, f, c.x, 170 * c.size, c.ground + 4),
    Shadow(h, f, m.x, 190 * m.size, m.ground + 4),
    ...(inFront ? [clac, ...machine] : [...machine, clac]),
  )
}

/** Clac singing in the spotlight, a caption under it: the soprano that came out of it. */
const Singing = (h: Video.H, f: Format, at: Staging, t: number) => {
  const { singer: s } = at
  const swell = ramp(t, sing, sing + 0.4)
  const shake = Math.sin(t * 60) * 3 * swell
  return Picture(h).children(
    Stage(h, f, false),
    Boards(h, f, 1),
    Curtains(h, f, 1, 0),
    Spotlight(h, f, s.x, 1, 300, s.ground),
    Shadow(h, f, s.x, 200 * s.size, s.ground + 4),
    h.group
      .geometry({ at: { x: shake, y: 0 } })
      .children(Crowned(h, "clac-sing", s.x, s.ground, (640 + 30 * swell) * s.size)),
    h.rect
      .geometry({ at: { x: s.x - 420, y: s.ground + 40 }, width: 840, height: 76 })
      .style({ fill: "#050505", opacity: 0.85, radius: 6 }),
    h.label
      .geometry({ at: { x: s.x, y: s.ground + 92 }, anchor: { x: "center", y: "baseline" } })
      .style({ font: typeFont, fontSize: 44, fill: color.paper, textAlign: "center" })
      .children(t < sing + 1.2 ? "~ Laaa… ~" : t < sing + 2 ? "~ La-la-laaaAAA! ~" : "~ LAAAAAAAAAAH!!! ~"),
  )
}

/** How far below the beret's crown, where the glove takes it, its foot is: the point it's drawn from. */
const crownDrop = 112

/**
 * "(Mostly.)" and the beret, dropping onto the card from above; then a white glove comes down from
 * over the frame's top right, stops over it, drops onto it, closes on its crown and lifts it, and
 * yanks it out, the beret swinging from the fist.
 */
const Mostly = (h: Video.H, f: Format, t: number) => {
  const { width, height } = f
  const middle = height / 2
  const fall = Math.min(1, ((t - 16.6) / 0.35) ** 2)
  const bounce = t >= 16.95 ? Math.abs(Math.sin((t - 16.95) * 14)) * Math.exp(-(t - 16.95) * 8) * 30 : 0
  const landed: readonly [number, number] = [width / 2, -120 + (middle + 295 + 120) * fall - bounce]
  const crown: readonly [number, number] = [landed[0], landed[1] - crownDrop]
  // The shoulder, off the frame's right, a little over the beret: the arm comes in under the words
  // and the hand comes down onto the beret from above its right side.
  const shoulder: readonly [number, number] = [width + 500, crown[1] - 420]
  // Down the arm, from the shoulder to the crown, as a unit step.
  const reachX = crown[0] - shoulder[0]
  const reachY = crown[1] - shoulder[1]
  const length = Math.hypot(reachX, reachY)
  /** The point `back` units up the arm from the crown. */
  const upArm = (back: number) => [crown[0] - (reachX / length) * back, crown[1] - (reachY / length) * back] as const
  // Where the wrist is: from over the frame to over the crown; down until the fingertips are on it;
  // closed, the fist's knuckles just past it; a little lift once it has it; then back up the arm.
  const outside = upArm(length - 200)
  // Over it, the hand held higher than the arm would take it: it comes down onto the crown.
  const above = upArm(340)
  // Lower on a phone, where the beret is close under the words: the hand waits clear of them.
  const hover: readonly [number, number] = [above[0], above[1] + per(f, { wide: -15, tall: 70 })]
  const onIt = upArm(150)
  const closed = upArm(128)
  const away = upArm(length + 300)
  const come = ramp(t, reachAt, overAt)
  const drop = linear(t, overAt + 0.1, touchAt) ** 2
  const lift = 26 * ramp(t, gripAt + 0.05, gripAt + 0.25) - 8 * Math.sin(Math.PI * linear(t, gripAt + 0.25, pullAt))
  const yank = linear(t, pullAt, pullAt + 0.45) ** 2
  const between = (a: readonly [number, number], b: readonly [number, number], k: number) =>
    [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] as const
  const lifted: readonly [number, number] = [closed[0], closed[1] - lift]
  const wrist: readonly [number, number] =
    t < overAt + 0.1
      ? between(outside, hover, come)
      : t < touchAt
        ? between(hover, onIt, drop)
        : t < gripAt
          ? onIt
          : t < pullAt
            ? lifted
            : between(lifted, away, yank)
  // The glove points along the arm where it meets it.
  const along = (Math.atan2(wrist[0] - shoulder[0], shoulder[1] - wrist[1]) * 180) / Math.PI
  const held = t >= gripAt
  // Held, the beret hangs from the fist by its crown, and swings behind it as it's yanked away.
  const grip: readonly [number, number] = held
    ? [wrist[0] + crown[0] - closed[0], wrist[1] + crown[1] - closed[1]]
    : crown
  const swing = held ? -24 * Math.sin(Math.PI * Math.min(1, linear(t, pullAt, pullAt + 0.3) * 0.5)) : 0
  // It gives a little under the glove as the hand lands on it.
  const squash = 1 - 0.1 * Math.sin(Math.PI * linear(t, touchAt, gripAt + 0.05))
  const beret =
    t >= 16.6
      ? [
          h.group
            .geometry({ at: { x: grip[0], y: grip[1] } })
            .style({ transform: { origin: { x: 0, y: 0 }, rotation: swing } })
            .children(
              h.group
                .geometry({ at: { x: 0, y: crownDrop } })
                .style({ transform: { origin: { x: 0, y: 0 }, scaleY: squash, scaleX: 2 - squash } })
                .children(Beret(h, 0, 0, 0, 230)),
            ),
        ]
      : []
  // The arm under the beret, the hand over it.
  const arm = t >= reachAt && t < pullAt + 0.5 ? [Hose(h, shoulder, wrist, -0.08, 44)] : []
  const hand =
    t >= reachAt && t < pullAt + 0.5
      ? [held ? Hand(h, "fist", "right", wrist, along, 190) : Hand(h, "down", "right", wrist, along, 190)]
      : []
  // The one light card of the reel, so the beret shows on it.
  return Picture(h)
    .style({ clip: "box" })
    .children(
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ padding: 70 })
        .style({ fill: color.paper })
        .children(
          h.group
            .geometry({ width: "fill", height: "fill" })
            .style({ stroke: { color: color.ink, width: 5 }, radius: 6 })
            .children(
              h.label
                .geometry({ align: "center" })
                .style({ font: cardFont, fontSize: 96, fill: color.ink })
                .children("(Mostly.)"),
            ),
        ),
      // It falls from over the frame onto the card's foot, and bounces; then it goes with the fist.
      ...arm,
      ...beret,
      ...hand,
    )
}

export const cast = (f: Format) => {
  const at = stagingOf(f)
  const all = per(f, {
    wide: ["Picture. 3D. Voices.", "Music. Captions.", "One TypeScript file."],
    tall: ["Picture. 3D.", "Voices. Music.", "Captions. One", "TypeScript file."],
  })
  const harmed = per(f, { wide: ["No humans were harmed."], tall: ["No humans", "were harmed."] })
  const Cast = Video.view({
    name: "Cast",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = onTwos(now) / fps
      // The 3D shot is on ones: a camera move, not a drawing.
      const smooth = now.frame / fps
      const scene =
        t < solid
          ? OnStage(h, f, at, t, now.frame, ask, "idle")
          : t < back
            ? Clac3DShot(
                h,
                // All the way round, easing in and out: the back, then the front again.
                360 * smoothstep(linear(smooth, solid + 0.4, round)),
                1.2 * Math.sin(Math.PI * linear(smooth, solid + 0.3, round)),
                // Round to the front, the clap stick opens wide with delight, and claps shut.
                6 + 34 * ramp(smooth, round, round + 0.3) * (smooth < clapAt ? 1 : 0),
                Math.abs(Math.sin(Math.PI * smooth * 2)),
                at.fov,
              )
            : t < sing
              ? OnStage(h, f, at, t, now.frame, askVoice, during(t, back, 8.4) ? "joy" : "idle")
              : t < 12.5
                ? Singing(h, f, at, t)
                : t < 15
                  ? Card(h, f, all, 78)
                  : t < 16.5
                    ? Card(h, f, harmed, 78)
                    : Mostly(h, f, t)
      return Printed(h, f, now, Picture(h).children(scene, Dust(h, f, now.frame)))
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: {
      fonts: [font.sign, cardFont, typeFont],
      images: [...keyAssets, ...gloveAssets],
      sources: [Print, Clac3D],
      sounds: foleyAssets,
    },
    timeline: () => Film.shot(Cast, cues(sounds), { length: "20 seconds" }),
  })
}

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  ...strokes(ask).map((at) => ({ at, sound: key, gain: 0.6 })),
  { at: solid, sound: foley.swell, gain: 0.6 },
  { at: solid + 0.2, sound: foley.sparkle, gain: 0.6 },
  { at: clapAt, sound: foley.clap, gain: 0.8 },
  { at: back, sound: foley.slideUp, gain: 0.7 },
  { at: back + 0.1, sound: foley.sparkle, gain: 0.5 },
  ...strokes(askVoice.slice(1)).map((at) => ({ at, sound: key, gain: 0.6 })),
  { at: sing, sound: foley.opera, gain: 1.0 },
  { at: 16.6, sound: foley.slideDown, gain: 0.6 },
  { at: 16.95, sound: foley.tock, gain: 0.6 },
  { at: pullAt, sound: foley.slideUp, gain: 0.6 },
  // Off the frame, out of sight: only the snicker, the smallest of its laughs.
  { at: pullAt + 0.6, sound: foley.chuckle1, gain: 0.7 },
]

export default cast(wide).pipe(Composition.entry)
