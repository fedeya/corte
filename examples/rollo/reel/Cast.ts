import { Composition, Film, Video } from "corte"
import { Clac3D, Clac3DShot } from "../clac3d.ts"
import { keyAssets } from "../keys.ts"
import { color, Dust, font, fps, height, onTwos, Print, Printed, width } from "../look.ts"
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
  floor,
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

const clacX = 480
const machineX = 1080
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

const OnStage = (h: Video.H, t: number, frame: number, lines: ReadonlyArray<Line>, pose: "idle" | "back") => {
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  return h.group(
    Stage(h, false),
    Boards(h, 1),
    Curtains(h, 1, 0),
    Spotlight(h, clacX, 1),
    Shadow(h, clacX, 170),
    Shadow(h, machineX, 190),
    Typewriter(h, machineX, t, frame, lines, 420),
    Sheet(h, machineX + 10, floor - 290, t, lines, 460, 46),
    pose === "back"
      ? Crowned(h, "clac-back", clacX, floor, 560, 1 + 0.03 * Math.exp(-(t - back) * 8))
      : Crowned(h, "clac-idle", clacX, floor, 560, 1 - 0.02 * bob),
  )
}

/** Clac singing in the spotlight, a caption under it: the soprano that came out of it. */
const Singing = (h: Video.H, t: number) => {
  const swell = ramp(t, sing, sing + 0.4)
  const shake = Math.sin(t * 60) * 3 * swell
  return h.group(
    Stage(h, false),
    Boards(h, 1),
    Curtains(h, 1, 0),
    Spotlight(h, 720, 1, 300),
    Shadow(h, 720, 200),
    h.group.translateBy({ x: shake, y: 0 }).children(Crowned(h, "clac-sing", 720, floor, 640 + 30 * swell)),
    h.rect.geometry({ x: 300, y: 940, width: 840, height: 76, radius: 6 }).style({ fill: "#050505", opacity: 0.85 }),
    h.label
      .geometry({ x: 720, y: 992 })
      .style({ font: typeFont, fontSize: 44, fill: color.paper, anchor: "middle" })
      .children(t < sing + 1.2 ? "~ Laaa… ~" : t < sing + 2 ? "~ La-la-laaaAAA! ~" : "~ LAAAAAAAAAAH!!! ~"),
  )
}

/** "(Mostly.)" and the beret, dropping onto the card from above. */
const Mostly = (h: Video.H, t: number) => {
  const fall = Math.min(1, ((t - 16.6) / 0.35) ** 2)
  const bounce = t >= 16.95 ? Math.abs(Math.sin((t - 16.95) * 14)) * Math.exp(-(t - 16.95) * 8) * 30 : 0
  // The one light card of the reel, so the beret shows on it.
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: color.paper }),
    h.rect
      .geometry({ x: 70, y: 70, width: width - 140, height: height - 140, radius: 6 })
      .style({ stroke: { color: color.ink, width: 5 } }),
    h.label
      .geometry({ x: 720, y: 520 })
      .style({ font: cardFont, fontSize: 96, fill: color.ink, anchor: "middle" })
      .children("(Mostly.)"),
    ...(t >= 16.6 ? [Beret(h, 720, -120 + (820 - -120) * fall - bounce, 0, 230)] : []),
  )
}

/** Clac close, the other face, laughing on twos, and the picture creeping in on it. */
const Laughing = (h: Video.H, t: number) => {
  const chuckle = Math.abs(Math.sin((t - laughAt) * Math.PI * 2.4))
  return h.group(
    Stage(h, false),
    h.group
      .translateBy({ x: 720, y: 1380 - 14 * chuckle })
      .transform({ scale: 1.08 + 0.06 * linear(t, laughAt, 20) })
      .children(Crowned(h, "clac-dark", 0, 0, 1091, 1 - 0.012 * chuckle)),
    Flat(h, "#000000").style({ opacity: 0.4 }),
  )
}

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
        ? OnStage(h, t, now.frame, ask, "idle")
        : t < back
          ? Clac3DShot(
              h,
              200 * linear(smooth, solid + 0.4, back - 0.5) ** 1.4,
              1.2 * ramp(smooth, solid + 0.3, back - 0.4),
              6,
              Math.abs(Math.sin(Math.PI * smooth * 2)),
              { width, height },
            )
          : t < sing
            ? OnStage(h, t, now.frame, askVoice, during(t, back, 8.4) ? "back" : "idle")
            : t < 12.5
              ? Singing(h, t)
              : t < 15
                ? Card(h, ["Picture. 3D. Voices.", "Music. Captions.", "One TypeScript file."], 78)
                : t < 16.5
                  ? Card(h, ["No humans were harmed."], 78)
                  : t < laughAt
                    ? Mostly(h, t)
                    : Laughing(h, t)
    return Printed(h, now, h.group(scene, Dust(h, now.frame)))
  },
})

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

export default Film.composition({
  video: { width, height, fps },
  assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print, Clac3D], sounds: foleyAssets },
  timeline: () => Film.shot(Cast, cues(sounds), { length: "20 seconds" }),
}).pipe(Composition.entry)
