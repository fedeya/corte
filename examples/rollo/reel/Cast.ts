import { Composition, Film, Video } from "corte-video"
import { Clac3D, Clac3DShot } from "../clac3d.ts"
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
  Flat,
  linear,
  ramp,
  Shadow,
  Stage,
  typeFont,
} from "../stage.ts"
import { Boards, Curtains, type Line, Sheet, Spotlight, strokes, Typewriter } from "../typewriter.ts"

// Reel A, part 4: the cast. The typewriter asks for Clac in 3D and gets it: the camera goes round
// a drawing that turns out to have a back. Clac sees its back and screams; asked for a voice, it
// opens its mouth and a soprano comes out. All in one file. No humans were harmed. Mostly: and Clac,
// close, laughing, doesn't bother to look sweet any more.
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
/** "(Mostly.)" gives way to Clac's face. */
const laughAt = 18.2
const ask: ReadonlyArray<Line> = [{ text: "// clac, but in 3D", at: 1 }]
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
  pose: "idle" | "back",
) => {
  const { clac: c, machine: m } = at
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const clac =
    pose === "back"
      ? Crowned(h, "clac-back", c.x, c.ground, 560 * c.size, 1 + 0.03 * Math.exp(-(t - back) * 8))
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

/** "(Mostly.)" and the beret, dropping onto the card from above. */
const Mostly = (h: Video.H, f: Format, t: number) => {
  const { width, height } = f
  const middle = height / 2
  const fall = Math.min(1, ((t - 16.6) / 0.35) ** 2)
  const bounce = t >= 16.95 ? Math.abs(Math.sin((t - 16.95) * 14)) * Math.exp(-(t - 16.95) * 8) * 30 : 0
  // The one light card of the reel, so the beret shows on it.
  return Picture(h).children(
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
    // It falls from over the frame onto the card's foot, and bounces.
    ...(t >= 16.6 ? [Beret(h, width / 2, -120 + (middle + 295 + 120) * fall - bounce, 0, 230)] : []),
  )
}

/** Clac close, the other face, laughing on twos, and the picture creeping in on it. */
const Laughing = (h: Video.H, f: Format, t: number) => {
  const chuckle = Math.abs(Math.sin((t - laughAt) * Math.PI * 2.4))
  const close = per(f, { wide: { x: 720, y: 1380, size: 1 }, tall: { x: 540, y: 2200, size: 1.25 } })
  return Picture(h).children(
    Stage(h, f, false),
    h.group
      .geometry({ at: { x: close.x, y: close.y - 14 * chuckle } })
      .style({ transform: { origin: { x: 0, y: 0 }, scale: (1.08 + 0.06 * linear(t, laughAt, 20)) * close.size } })
      .children(Crowned(h, "clac-dark", 0, 0, 1091, 1 - 0.012 * chuckle)),
    Flat(h, f, "#000000").style({ opacity: 0.4 }),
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
                200 * linear(smooth, solid + 0.4, back - 0.5) ** 1.4,
                1.2 * ramp(smooth, solid + 0.3, back - 0.4),
                6,
                Math.abs(Math.sin(Math.PI * smooth * 2)),
                at.fov,
              )
            : t < sing
              ? OnStage(h, f, at, t, now.frame, askVoice, during(t, back, 8.4) ? "back" : "idle")
              : t < 12.5
                ? Singing(h, f, at, t)
                : t < 15
                  ? Card(h, f, all, 78)
                  : t < 16.5
                    ? Card(h, f, harmed, 78)
                    : t < laughAt
                      ? Mostly(h, f, t)
                      : Laughing(h, f, t)
      return Printed(h, f, now, Picture(h).children(scene, Dust(h, f, now.frame)))
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: {
      fonts: [font.sign, cardFont, typeFont],
      images: keyAssets,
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
  { at: back, sound: foley.stab, gain: 0.45 },
  { at: back, sound: foley.slideUp, gain: 0.7 },
  ...strokes(askVoice.slice(1)).map((at) => ({ at, sound: key, gain: 0.6 })),
  { at: sing, sound: foley.opera, gain: 1.0 },
  { at: 16.6, sound: foley.slideDown, gain: 0.6 },
  { at: 16.95, sound: foley.tock, gain: 0.6 },
  { at: laughAt, sound: foley.stab, gain: 0.6 },
  { at: laughAt + 0.15, sound: foley.chuckle3, gain: 0.9 },
]

export default cast(wide).pipe(Composition.entry)
