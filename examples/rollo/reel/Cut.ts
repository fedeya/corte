import { Composition, Film, Video } from "corte"
import { keyAssets } from "../keys.ts"
import { color, Dust, font, fps, height, onTwos, Print, Printed, width } from "../look.ts"
import { foley, foleyAssets } from "../sounds.ts"
import { Card, cardFont, Crowned, cues, type Cue, during, Flat, Iris, linear, ramp, Stage, typeFont } from "../stage.ts"
import { Curtains, Spotlight } from "../typewriter.ts"

// Reel A, part 5: your turn. Clac, sweetly, hands you the command on a chalkboard. And if anything
// in your film isn't needed… the iris closes on the other face, and Clac comes for the camera. The
// mask slips before it even asks, two frames, and by now it hardly bothers.
// THAT'S A CUT.
//
//   bun run corte render examples/rollo/reel/Cut.ts --output examples/rollo/out/reel/5.mp4

/** The two frames the mask slips, at the very start. */
const slipAt = 24
const darkAt = 9
const lungeAt = 10.5
const snapAt = 11

/** Clac close, holding up the chalkboard, the command chalked on it a letter at a time. */
const Sign = (h: Video.H, t: number) => {
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const tall = 940
  const ground = 1180
  const squash = 1 - 0.012 * bob
  // The chalkboard in its hands: its middle as shares of the drawing, from its feet.
  const bx = 720 + 0.006 * tall
  const by = ground - 0.435 * tall * squash
  const written = Math.floor(linear(t, 4.3, 5.3) * 13)
  const first = "bun add".slice(0, written)
  const second = "corte".slice(0, Math.max(0, written - 8))
  const chalk = (text: string, y: number) =>
    h.label
      .geometry({ x: bx, y })
      .style({ font: typeFont, fontSize: 44, fill: color.paper, anchor: "middle" })
      .children(text)
  return h.group(
    Stage(h, false),
    Curtains(h, 1, 0),
    Spotlight(h, 720, 1, 420),
    Crowned(h, "clac-sign", 720, ground, tall, squash),
    chalk(first, by - 10),
    chalk(second, by + 42),
  )
}

const CutView = Video.view({
  name: "Cut",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = onTwos(now) / fps
    const breathe = Math.sin(t * Math.PI * 2)
    const scene =
      t < 2
        ? now.frame >= slipAt && now.frame < slipAt + 2
          ? h.group(
              Stage(h, false),
              h.group
                .translateBy({ x: 720, y: 1290 })
                .transform({ scale: 1.1 })
                .children(Crowned(h, "clac-dark", 0, 0, 1091)),
              Flat(h, "#000000").style({ opacity: 0.4 }),
            )
          : h.group(
              Stage(h, false),
              h.group
                .translateBy({ x: 720, y: 1170 })
                .transform({ rotation: 1.2 * breathe })
                .children(Crowned(h, "clac-sweet2", 0, 0, 1000, 1 + 0.008 * breathe)),
            )
        : t < 4
          ? Card(h, ["Your turn!", "Hand it to your agent."], 82)
          : t < 7
            ? Sign(h, t)
            : t < darkAt
              ? Card(h, ["And if anything in your film", "isn't needed…"], 74)
              : t < lungeAt
                ? h.group(
                    Stage(h, false),
                    h.group
                      .translateBy({ x: 720, y: 1290 })
                      .transform({ scale: 1 + 0.06 * linear(t, darkAt, lungeAt) })
                      .children(Crowned(h, "clac-dark", 0, 0, 1091)),
                    Flat(h, "#000000").style({ opacity: 0.3 }),
                    Iris(h, 720, 560, 760 - 430 * ramp(t, darkAt, lungeAt)),
                  )
                : t < snapAt
                  ? h.group(
                      Flat(h, "#050505"),
                      h.group
                        .translateBy({ x: 720, y: 1150 + 200 * linear(t, lungeAt, snapAt) })
                        .transform({ scale: 1 + 1.1 * ramp(t, lungeAt, snapAt) })
                        .children(Crowned(h, "clac-lunge", 0, 0, 1000)),
                    )
                  : t < 12
                    ? Flat(h, "#050505")
                    : h.group(
                        Card(h, [], 80, true),
                        h.group
                          .translateBy({ x: 720, y: 560 })
                          .transform({ scale: 0.8 + 0.2 * ramp(t, 12, 12.3), rotation: -3 })
                          .children(
                            h.label
                              .geometry({ x: 0, y: 0 })
                              .style({
                                font: font.sign,
                                fontSize: 150,
                                fill: color.paper,
                                anchor: "middle",
                                letterSpacing: 6,
                              })
                              .children("THAT'S A CUT."),
                          ),
                      )
    const flash = now.frame === Math.round(snapAt * fps)
    return h.group(
      Printed(h, now, h.group(scene, ...(during(t, 11, 12) ? [] : [Dust(h, now.frame)]))),
      ...(flash ? [Flat(h, "#FFFFFF")] : []),
    )
  },
})

/** The film's sounds, each at its second: the page plays each as the scroll passes it. */
export const sounds: ReadonlyArray<Cue> = [
  { at: slipAt / 24, sound: foley.stab, gain: 0.35 },
  { at: 4.3, sound: foley.sparkle, gain: 0.5 },
  { at: darkAt, sound: foley.stab, gain: 1 },
  { at: darkAt + 0.2, sound: foley.chuckle3, gain: 1 },
  { at: lungeAt - 0.9, sound: foley.swell, gain: 0.8 },
  { at: snapAt, sound: foley.clap, gain: 1.1 },
  { at: snapAt, sound: foley.crash, gain: 0.9 },
  // THAT'S A CUT: the band signs off.
  { at: 12, sound: foley.twoBits, gain: 0.8 },
]

export default Film.composition({
  video: { width, height, fps },
  assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
  timeline: () => Film.shot(CutView, cues(sounds), { length: "16 seconds" }),
}).pipe(Composition.entry)
