import { Composition, Film, Foley, Video } from "corte-video"
import { keyAssets, type KeyName } from "../keys.ts"
import { color, Dust, font, type Format, fps, onTwos, per, Print, Printed, Picture, wide } from "../look.ts"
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

// Reel A, part 1: ¡Corten! The director shouts, Clac claps, and what Clac cuts is gone: the
// director with it, all but his beret. Clac introduces itself, sweetly; for four frames, it isn't
// sweet at all. Then it takes the beret.
//
//   bun run corte render examples/rollo/reel/Corten.ts --output examples/rollo/out/reel/1.mp4
//   bun run corte render examples/rollo/reel/tall/Corten.ts --output examples/rollo/out/tall/1.mp4

const shoutAt = 1.5
const clapAt = 2.5
const goneAt = clapAt + 2 / 24
const landAt = 3.0
const darkFrom = 5.0
const crowned = 12.25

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
  return Picture(h).children(
    Stage(h, f),
    ...(at.clacInFront ? [...megas, ...clacs] : [...clacs, ...megas]),
    ...(shouting ? Burst(h, at.shoutFrom.x, at.shoutFrom.y, 150, 230, 1 - ramp(t, shoutAt, clapAt) * 0.6) : []),
    ...(hit > 0 ? Burst(h, c.x + 190 * c.size, c.ground - 362 * c.size, -60, 40, hit, 1.3) : []),
    ...(shouting
      ? [
          h.group
            .geometry({ at: { x: at.word.x, y: at.word.y + 60 * (1 - word) } })
            .style({ transform: { origin: { x: 0, y: 0 }, scale: 0.4 + 0.6 * word, rotation: -5 } })
            .children(
              h.label
                .geometry({ at: { x: 0, y: 0 }, anchor: { x: "center", y: "baseline" } })
                .style({
                  font: font.sign,
                  fontSize: at.word.size,
                  fill: color.ink,
                  letterSpacing: 4,
                  textAlign: "center",
                })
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
  return Picture(h).children(
    Stage(h, f, false),
    h.group
      .geometry({ at: { x: close.x, y: close.y + (dark ? 110 * close.size : 0) } })
      .style({
        transform: {
          origin: { x: 0, y: 0 },
          scale: (dark ? 1.12 : 1) * close.size,
          rotation: dark ? 0 : 1.2 * breathe,
        },
      })
      .children(dark ? Pose(h, "clac-dark", 0, 0, 1091) : Pose(h, "clac-sweet2", 0, 0, 1000, 1 + 0.008 * breathe)),
    ...(dark ? [Flat(h, f, "#000000").style({ opacity: 0.42 })] : []),
  )
}

/** Clac on the stage beside the beret, bending for it, and wearing it. */
const Takes = (h: Video.H, f: Format, at: Staging, t: number) => {
  const { beretX, taker } = at
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const bending = during(t, 11.5, crowned)
  const worn = t >= crowned
  const pop = worn ? Math.exp(-(t - crowned) * 10) : 0
  return Picture(h).children(
    Stage(h, f),
    Shadow(h, f, taker.x, 180 * taker.size, taker.ground + 4),
    ...(worn ? [] : [Shadow(h, f, beretX, 60, taker.ground + 4), Beret(h, beretX, taker.ground, 0, 130 * taker.size)]),
    worn
      ? Crowned(h, "clac-idle", taker.x, taker.ground, 560 * taker.size, 1 - 0.02 * bob + 0.1 * pop)
      : bending
        ? Pose(h, "clac-bend", taker.x, taker.ground, 560 * taker.size)
        : Pose(h, "clac-idle", taker.x, taker.ground, 560 * taker.size, 1 - 0.02 * bob),
  )
}

export const corten = (f: Format) => {
  const at = stagingOf(f)
  const hi = per(f, {
    wide: ["Hi! I'm Clac,", "corte's friendly mascot!"],
    tall: ["Hi! I'm Clac,", "corte's friendly", "mascot!"],
  })
  const was = per(f, { wide: ["That was our director."], tall: ["That was", "our director."] })
  const Corten = Video.view({
    name: "Corten",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const t = onTwos(now) / fps
      const scene =
        t < 4
          ? Wide(h, f, at, t, now.frame)
          : t < 6
            ? Smile(h, f, t, now.frame)
            : t < 8
              ? Card(h, f, hi, 78)
              : t < 9
                ? Takes(h, f, at, t)
                : t < 10.5
                  ? Card(h, f, was, 78)
                  : t < 11.5
                    ? Card(h, f, ["Was."], 150, true)
                    : Takes(h, f, at, t)
      // The cut: one frame of pure white, over the print, the moment the director goes.
      const flash = now.frame === Math.round(clapAt * fps) + 2
      return Picture(h).children(
        Printed(h, f, now, Picture(h).children(scene, Dust(h, f, now.frame))),
        ...(flash ? [Flat(h, f, "#FFFFFF")] : []),
      )
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: { fonts: [font.sign, cardFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
    timeline: () => Film.shot(Corten, cues(sounds), { length: "16 seconds" }),
  })
}

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: shoutAt, sound: foley.shout, gain: 0.9 },
  { at: shoutAt + 0.05, sound: foley.slideUp, gain: 0.5 },
  { at: clapAt, sound: foley.clap, gain: 1.0 },
  { at: clapAt, sound: foley.thud, gain: 0.5 },
  { at: goneAt, sound: Foley.pop(), gain: 0.8 },
  { at: goneAt + 0.02, sound: foley.slideDown, gain: 0.7 },
  { at: landAt, sound: foley.tock, gain: 0.5 },
  // Four frames of the other face: the dark sound's first time, the softest of its three.
  { at: darkFrom, sound: foley.stab, gain: 0.6 },
  // "Was.": no dark sound here, only a snicker, close.
  { at: 10.7, sound: foley.chuckle1, gain: 0.7 },
  { at: crowned, sound: foley.tock, gain: 1.4 },
]

export default corten(wide).pipe(Composition.entry)
