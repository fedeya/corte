import { Composition, Film, Foley, Video } from "corte"
import { keyAssets, type KeyName } from "../keys.ts"
import { color, Dust, font, fps, height, onTwos, Print, Printed, width } from "../look.ts"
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
  floor,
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

const clacX = 330
const megaX = 1085
const shoutAt = 1.5
const clapAt = 2.5
const goneAt = clapAt + 2 / 24
const landAt = 3.0
const darkFrom = 5.0
const crowned = 12.25
/** Where the beret lands, and where Clac stands to take it. */
const beretX = 790
const takerX = 560

/** The beret on the floor, or falling to it from the director's head. */
const FallingBeret = (h: Video.H, t: number) => {
  const fall = Math.min(1, Math.max(0, (t - goneAt) / (landAt - goneAt)) ** 2)
  const bounce = t >= landAt ? Math.abs(Math.sin((t - landAt) * 14)) * Math.exp(-(t - landAt) * 8) * 34 : 0
  const x = megaX + 40 + (beretX - megaX - 40) * fall
  const y = 150 + (floor - 150) * fall - bounce
  return [Shadow(h, x, 60 * fall), Beret(h, x, y, -30 + 390 * fall, 130)]
}

const Wide = (h: Video.H, t: number, frame: number) => {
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
  const clacTall = clac === "clac-clap" ? 410 : clac === "clac-jump" ? 700 : 560
  const clacSquash = clapping
    ? 1 - 0.14 * Math.exp(-(t - clapAt) * 12)
    : jumping
      ? 1 + 0.05 * Math.sin(((t - shoutAt) / (clapAt - shoutAt)) * Math.PI)
      : 1 - 0.02 * bob
  const hit = clapping ? 1 - ramp(t, clapAt, clapAt + 0.25) : 0
  const word = shouting ? ramp(t, shoutAt, shoutAt + 0.15) : 0
  const gone = t >= goneAt
  return h.group(
    Stage(h),
    Shadow(h, clacX, 180 - jump * 0.5),
    ...(gone ? [] : [Shadow(h, megaX, 200)]),
    Pose(h, clac, clacX, floor - jump, clacTall, clacSquash),
    ...(gone
      ? FallingBeret(h, t)
      : [
          Pose(
            h,
            mega,
            megaX + (shouting ? shakeOf(frame, 4) : 0),
            floor,
            mega === "mega-shout" ? 760 : 830,
            megaSquash,
            true,
          ),
        ]),
    ...(shouting ? Burst(h, 790, 280, 150, 230, 1 - ramp(t, shoutAt, clapAt) * 0.6) : []),
    ...(hit > 0 ? Burst(h, clacX + 190, floor - 362, -60, 40, hit, 1.3) : []),
    ...(shouting
      ? [
          h.group
            .translateBy({ x: 775, y: 110 + 60 * (1 - word) })
            .transform({ scale: 0.4 + 0.6 * word, rotation: -5 })
            .children(
              h.label
                .geometry({ x: 0, y: 0 })
                .style({ font: font.sign, fontSize: 68, fill: color.ink, anchor: "middle", letterSpacing: 4 })
                .children("¡CORTEN!"),
            ),
        ]
      : []),
  )
}

/** Clac to camera, sweet; for four frames the other face, pushed in and darkened. */
const Smile = (h: Video.H, t: number, frame: number) => {
  const local = frame - Math.round(darkFrom * fps)
  const dark = local >= 0 && local < 4
  const breathe = Math.sin((t - 4) * Math.PI * 2)
  return h.group(
    Stage(h, false),
    h.group
      .translateBy({ x: 720, y: dark ? 1190 : 1080 })
      .transform({ scale: dark ? 1.12 : 1, rotation: dark ? 0 : 1.2 * breathe })
      .children(dark ? Pose(h, "clac-dark", 0, 0, 1091) : Pose(h, "clac-sweet2", 0, 0, 1000, 1 + 0.008 * breathe)),
    ...(dark ? [Flat(h, "#000000").style({ opacity: 0.42 })] : []),
  )
}

/** Clac on the stage beside the beret, bending for it, and wearing it. */
const Takes = (h: Video.H, t: number) => {
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const bending = during(t, 11.5, crowned)
  const worn = t >= crowned
  const pop = worn ? Math.exp(-(t - crowned) * 10) : 0
  return h.group(
    Stage(h),
    Shadow(h, takerX, 180),
    ...(worn ? [] : [Shadow(h, beretX, 60), Beret(h, beretX, floor, 0, 130)]),
    worn
      ? Crowned(h, "clac-idle", takerX, floor, 560, 1 - 0.02 * bob + 0.1 * pop)
      : bending
        ? Pose(h, "clac-bend", takerX, floor, 560)
        : Pose(h, "clac-idle", takerX, floor, 560, 1 - 0.02 * bob),
  )
}

const Corten = Video.view({
  name: "Corten",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = onTwos(now) / fps
    const scene =
      t < 4
        ? Wide(h, t, now.frame)
        : t < 6
          ? Smile(h, t, now.frame)
          : t < 8
            ? Card(h, ["Hi! I'm Clac,", "corte's friendly mascot!"], 78)
            : t < 9
              ? Takes(h, t)
              : t < 10.5
                ? Card(h, ["That was our director."], 78)
                : t < 11.5
                  ? Card(h, ["Was."], 150, true)
                  : Takes(h, t)
    // The cut: one frame of pure white, over the print, the moment the director goes.
    const flash = now.frame === Math.round(clapAt * fps) + 2
    return h.group(Printed(h, now, h.group(scene, Dust(h, now.frame))), ...(flash ? [Flat(h, "#FFFFFF")] : []))
  },
})

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: shoutAt, sound: foley.shout, gain: 0.9 },
  { at: shoutAt + 0.05, sound: foley.slideUp, gain: 0.5 },
  { at: clapAt, sound: foley.clap, gain: 1.0 },
  { at: clapAt, sound: foley.thud, gain: 0.5 },
  { at: goneAt, sound: Foley.pop(), gain: 0.8 },
  { at: goneAt + 0.02, sound: foley.slideDown, gain: 0.7 },
  { at: landAt, sound: foley.tock, gain: 0.5 },
  { at: darkFrom, sound: foley.stab, gain: 0.8 },
  { at: 10.5, sound: foley.stab, gain: 0.55 },
  // "Was.": a snicker, close this time.
  { at: 10.7, sound: foley.chuckle1, gain: 0.7 },
  { at: crowned, sound: foley.tock, gain: 0.7 },
]

export default Film.composition({
  video: { width, height, fps },
  assets: { fonts: [font.sign, cardFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
  timeline: () => Film.shot(Corten, cues(sounds), { length: "16 seconds" }),
}).pipe(Composition.entry)
