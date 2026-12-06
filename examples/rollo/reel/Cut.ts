import { Composition, Film, Video } from "corte"
import { keyAssets } from "../keys.ts"
import { color, Dust, font, type Format, fps, onTwos, per, Print, Printed, wide } from "../look.ts"
import { foley, foleyAssets } from "../sounds.ts"
import { Card, cardFont, Crowned, cues, type Cue, during, Flat, Iris, linear, ramp, Stage, typeFont } from "../stage.ts"
import { Curtains, Spotlight } from "../typewriter.ts"

// Reel A, part 5: your turn. Clac, sweetly, hands you the command on a chalkboard. And if anything
// in your film isn't needed… the iris closes on the other face, and Clac comes for the camera. The
// mask slips before it even asks, two frames, and by now it hardly bothers.
// THAT'S A CUT.
//
//   bun run corte render examples/rollo/reel/Cut.ts --output examples/rollo/out/reel/5.mp4
//   bun run corte render examples/rollo/reel/tall/Cut.ts --output examples/rollo/out/tall/5.mp4

/** The two frames the mask slips, at the very start. */
const slipAt = 24
const darkAt = 9
const lungeAt = 10.5
const snapAt = 11

/**
 * Where the close-ups put Clac: the middle across, how far below the frame's top its feet are, and
 * how big. Tall, each comes closer, its feet further past the frame's foot.
 */
const closeUps = (f: Format) =>
  per(f, {
    wide: {
      x: 720,
      sweet: { y: 1170, size: 1 },
      dark: { y: 1290, size: 1 },
      sign: { y: 1180, size: 1 },
      lunge: { y: 1150, size: 1 },
      /** Where the iris closes: on the other face's eyes. */
      iris: { y: 560, size: 1 },
    },
    tall: {
      x: 540,
      sweet: { y: 2070, size: 1.25 },
      dark: { y: 2150, size: 1.25 },
      sign: { y: 2300, size: 1.6 },
      lunge: { y: 1950, size: 1.25 },
      iris: { y: 1450, size: 1.25 },
    },
  })
type CloseUps = ReturnType<typeof closeUps>

/** Clac close, holding up the chalkboard, the command chalked on it a letter at a time. */
const Sign = (h: Video.H, f: Format, at: CloseUps, t: number) => {
  const bob = Math.abs(Math.sin(Math.PI * t * 2))
  const tall = 940 * at.sign.size
  const ground = at.sign.y
  const squash = 1 - 0.012 * bob
  // The chalkboard in its hands: its middle as shares of the drawing, from its feet.
  const bx = at.x + 0.006 * tall
  const by = ground - 0.435 * tall * squash
  const written = Math.floor(linear(t, 4.3, 5.3) * 13)
  const first = "bun add".slice(0, written)
  const second = "corte".slice(0, Math.max(0, written - 8))
  const chalk = (text: string, y: number) =>
    h.label
      .geometry({ at: { x: bx, y: y }, anchor: { x: "center", y: "baseline" } })
      .style({ font: typeFont, fontSize: 44 * at.sign.size, fill: color.paper, textAlign: "center" })
      .children(text)
  return h.group(
    Stage(h, f, false),
    Curtains(h, f, 1, 0),
    Spotlight(h, f, at.x, 1, 420 * at.sign.size),
    Crowned(h, "clac-sign", at.x, ground, tall, squash),
    chalk(first, by - 10 * at.sign.size),
    chalk(second, by + 42 * at.sign.size),
  )
}

export const cut = (f: Format) => {
  const at = closeUps(f)
  const { x } = at
  const turn = per(f, {
    wide: ["Your turn!", "Hand it to your agent."],
    tall: ["Your turn!", "Hand it to", "your agent."],
  })
  const needed = per(f, {
    wide: ["And if anything in your film", "isn't needed…"],
    tall: ["And if anything", "in your film", "isn't needed…"],
  })
  /**
   * The last card's words: one line wide, two tall, as big as they fit, round `middle` down the card.
   * Tall, they stand in its upper part: the page writes the way in under them.
   */
  const last = per(f, {
    wide: { lines: ["THAT'S A CUT."], size: 150, middle: f.height / 2 + 35 },
    tall: { lines: ["THAT'S", "A CUT."], size: 200, middle: f.height * 0.34 },
  })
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
                Stage(h, f, false),
                h.group
                  .geometry({ at: { x, y: at.dark.y } })
                  .style({ transform: { origin: { x: 0, y: 0 }, scale: 1.1 * at.dark.size } })
                  .children(Crowned(h, "clac-dark", 0, 0, 1091)),
                Flat(h, f, "#000000").style({ opacity: 0.4 }),
              )
            : h.group(
                Stage(h, f, false),
                h.group
                  .geometry({ at: { x, y: at.sweet.y } })
                  .style({ transform: { origin: { x: 0, y: 0 }, scale: at.sweet.size, rotation: 1.2 * breathe } })
                  .children(Crowned(h, "clac-sweet2", 0, 0, 1000, 1 + 0.008 * breathe)),
              )
          : t < 4
            ? Card(h, f, turn, 82)
            : t < 7
              ? Sign(h, f, at, t)
              : t < darkAt
                ? Card(h, f, needed, 74)
                : t < lungeAt
                  ? h.group(
                      Stage(h, f, false),
                      h.group
                        .geometry({ at: { x, y: at.dark.y } })
                        .style({
                          transform: {
                            origin: { x: 0, y: 0 },
                            scale: (1 + 0.06 * linear(t, darkAt, lungeAt)) * at.dark.size,
                          },
                        })
                        .children(Crowned(h, "clac-dark", 0, 0, 1091)),
                      Flat(h, f, "#000000").style({ opacity: 0.3 }),
                      Iris(h, f, x, at.iris.y, (760 - 430 * ramp(t, darkAt, lungeAt)) * at.iris.size),
                    )
                  : t < snapAt
                    ? h.group(
                        Flat(h, f, "#050505"),
                        h.group
                          .geometry({ at: { x, y: at.lunge.y + 200 * at.lunge.size * linear(t, lungeAt, snapAt) } })
                          .style({
                            transform: {
                              origin: { x: 0, y: 0 },
                              scale: (1 + 1.1 * ramp(t, lungeAt, snapAt)) * at.lunge.size,
                            },
                          })
                          .children(Crowned(h, "clac-lunge", 0, 0, 1000)),
                      )
                    : t < 12
                      ? Flat(h, f, "#050505")
                      : h.group(
                          Card(h, f, [], 80, true),
                          h.group
                            .geometry({
                              at: { x: f.width / 2, y: last.middle - ((last.lines.length - 1) * last.size * 1.05) / 2 },
                            })
                            .style({
                              transform: { origin: { x: 0, y: 0 }, scale: 0.8 + 0.2 * ramp(t, 12, 12.3), rotation: -3 },
                            })
                            .children(
                              ...last.lines.map((line, index) =>
                                h.label
                                  .geometry({
                                    at: { x: 0, y: index * last.size * 1.05 },
                                    anchor: { x: "center", y: "baseline" },
                                  })
                                  .style({
                                    font: font.sign,
                                    fontSize: last.size,
                                    fill: color.paper,
                                    letterSpacing: 6,
                                    textAlign: "center",
                                  })
                                  .children(line),
                              ),
                            ),
                        )
      const flash = now.frame === Math.round(snapAt * fps)
      return h.group(
        Printed(h, f, now, h.group(scene, ...(during(t, 11, 12) ? [] : [Dust(h, f, now.frame)]))),
        ...(flash ? [Flat(h, f, "#FFFFFF")] : []),
      )
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: { fonts: [font.sign, cardFont, typeFont], images: keyAssets, sources: [Print], sounds: foleyAssets },
    timeline: () => Film.shot(CutView, cues(sounds), { length: "16 seconds" }),
  })
}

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

export default cut(wide).pipe(Composition.entry)
