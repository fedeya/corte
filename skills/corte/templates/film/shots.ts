import { Easing, Animation, Cut, Moment, Video } from "corte-video"
import { Option, Schema } from "effect"
import { clamp01, color, font, Frame, lerp, pulse, Safe, size } from "./look.ts"
import { Said } from "./script.ts"

// The shots, as placeholders that show the mechanics, not a look: frame 0 that is a thumbnail,
// words on screen that add to the voice instead of repeating it, a change where a line is said, a
// hit you see and hear, the beat, and an ending that calls back to the opening by drawing another
// shot. Each is a view: its props are what its script in script.ts returns, the moments it keys
// to, and it reads the moment it's drawn at, `Video.Time`, and the film laid out, `Cut.Cut`. The
// magenta tag marks every placeholder: replace the shot, and the tag goes with it.

/** The placeholder tag, at the top left of the safe area: what this shot is for. */
const Tag = (h: Video.H, text: string) =>
  Safe(h).children(
    h.group
      .overlap({ padding: { x: 14, y: 8 } })
      .style({ fill: color.placeholder, radius: 6 })
      .children(h.label.style({ fontSize: 30, font: font.body, fill: "#FFFFFF" }).children(`PLACEHOLDER · ${text}`)),
  )

/** A shake that starts `age` frames after a hit and dies out within half a second: noise, so every render matches. */
const shake = (age: number, amount: number) => {
  const left = Math.max(0, 1 - age / 14)
  if (age < 0 || left === 0) return { x: 0, y: 0 }
  return { x: amount * left * Animation.noise(age / 1.5, 3), y: amount * left * Animation.noise(age / 1.5, 4) }
}

/** Frame 0 is the thumbnail: the title is already there, punched in on the first hit, then still. */
export const Hook = Video.view({
  name: "Hook",
  props: Schema.Struct({ punch: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { punch } = h.props
    const now = h.reads.time
    const pop = Animation.spring({
      frame: Video.since(now, punch),
      fps: now.fps,
      from: 1.08,
      to: 1,
      stiffness: 260,
      damping: 18,
    })
    return Frame(h).children(
      // Centered in the frame, it shakes and scales about its middle without moving anything else.
      h.label
        .geometry({ align: "center" })
        .style({
          fontSize: size.hero,
          font: font.display,
          fill: color.ink,
          translate: shake(Video.since(now, punch), 10),
          transform: { scale: pop },
        })
        .children("HOOK"),
      Tag(h, "hook: a specific image, moving, on frame 0"),
    )
  },
})

/**
 * One idea, changed where its line says so. The words on screen are keywords that add to the
 * narration rather than repeat it, and the shape breathes on the beat.
 */
export const Turn = Video.view({
  name: "Turn",
  props: Schema.Struct({ setup: Said, change: Said }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const { setup, change } = h.props
    const now = h.reads.time
    const morph = Animation.spring({ frame: Video.since(now, change.start), fps: now.fps, stiffness: 160, damping: 14 })
    const beat = 1 + 0.04 * pulse(h.reads.cut, now)
    const side = 260
    // Each word fades in from its line on. It holds its place before then, so the row doesn't move
    // when it arrives.
    const word = (text: string, from: Moment.Moment) =>
      h.label
        .style({
          fontSize: size.title,
          font: font.display,
          fill: color.ink,
          opacity: Moment.isLessThan(now.at, from)
            ? 0
            : Animation.progress(Video.since(now, from), { from: 0, to: 6, easing: Easing.easeOut }),
        })
        .children(text)
    return Frame(h).children(
      // The shape and its words side by side in the middle of the safe area, or, where they don't
      // fit side by side, as in a tall frame, one over the other.
      Safe(h).children(
        h.group
          .row({ gap: 160, align: "center", justify: "center", wrap: true })
          .geometry({ width: "fill", align: "center" })
          .children(
            h.rect
              .geometry({ width: side, height: side })
              .style({
                fill: morph > 0.5 ? color.accent : color.surface,
                radius: lerp(12, side / 2, clamp01(morph)),
                transform: { rotation: 90 * morph, scale: beat },
              }),
            h.group.column().children(word("ONE", setup.start), word("CHANGED", change.start)),
          ),
      ),
      Tag(h, "turn: one idea, changed where its line says so"),
    )
  },
})

/**
 * A beat of stillness, then the payoff slammed in on the hit, the moment its script took, which
 * the sound lands on too: you see it as well as hear it.
 */
export const Button = Video.view({
  name: "Button",
  props: Schema.Struct({ hit: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { hit } = h.props
    const now = h.reads.time
    const age = Video.since(now, hit)
    const slam = Animation.spring({ frame: age, fps: now.fps, stiffness: 300, damping: 16 })
    const flash = age < 0 ? 0 : Math.exp(-age / 3)
    return Frame(h).children(
      h.label
        .geometry({ align: "center" })
        .style({
          fontSize: size.hero,
          font: font.display,
          fill: color.accent,
          opacity: slam,
          translate: shake(age, 18),
          transform: { scale: lerp(1.5, 1, slam) },
        })
        .children("PAYOFF"),
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#FFFFFF", opacity: 0.5 * flash }),
      Tag(h, "button: stillness, then the hit"),
    )
  },
})

/**
 * The landing calls back to the opening by drawing it: every frame is a function, so a shot can
 * show any moment of another. The cut says where the hook was and what it was drawn with; here its
 * first frame comes back, framed, and holds.
 */
export const Landing = Video.view({
  name: "Landing",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    const settle = Animation.progress(now.frame, { from: 0, to: 24, easing: Easing.easeOut })
    // The opening's first frame, as the film drew it.
    const hook = Option.gen(function* () {
      const shot = yield* Cut.find(h.reads.cut, Hook)
      const now = yield* Cut.time(h.reads.cut, shot.start, { shot })
      return Video.at(h, { key: "hook", now }, () => Hook(h, { key: "hook", props: shot.props }))
    })
    return Frame(h, color.surface).children(
      // The whole frame, handed to the hook with `fit: "expand"`, cut to rounded corners and scaled
      // down about the middle: the opening, framed, at any aspect.
      h.group
        .geometry({ width: "fill", height: "fill" })
        .overlap({ fit: "expand" })
        .style({
          clip: { x: 0, y: 0, width: "100%", height: "100%", radius: 24 },
          transform: { scale: lerp(0.62, 0.5, settle) },
        })
        .children(Option.getOrNull(hook)),
      Tag(h, "landing: the ending answers the opening"),
    )
  },
})
