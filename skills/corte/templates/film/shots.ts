import { Animation, Cut, Moment, Video } from "corte"
import { Option, Schema } from "effect"
import { center, clamp01, color, font, full, lerp, pulse, safe, size } from "./look.ts"
import { Said } from "./script.ts"

// The shots, as placeholders that show the mechanics, not a look: frame 0 that is a thumbnail,
// words on screen that add to the voice instead of repeating it, a change where a line is said, a
// hit you see and hear, the beat, and an ending that calls back to the opening by drawing another
// shot. Each is a view: its props are what its script in script.ts returns, the moments it keys
// to, and it reads the moment it's drawn at, `Video.Time`, and the film laid out, `Cut.Cut`. The
// magenta tag marks every placeholder: replace the shot, and the tag goes with it.

/** The placeholder tag, top left: what this shot is for. */
const Tag = (h: Video.H, text: string) =>
  h.group
    .geometry({ at: { x: safe.x - 14, y: safe.y + 34 }, anchor: { y: "baseline" } })
    .overlap({ padding: { x: 14, y: 8 } })
    .style({ fill: color.placeholder, radius: 6 })
    .children(h.label.style({ fontSize: 30, font: font.body, fill: "#FFFFFF" }).children(`PLACEHOLDER · ${text}`))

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
  view: (h, { punch }) => {
    const now = h.reads.time
    const pop = Animation.spring({
      frame: Video.since(now, punch),
      fps: now.fps,
      from: 1.08,
      to: 1,
      stiffness: 260,
      damping: 18,
    })
    const jolt = shake(Video.since(now, punch), 10)
    return h.group(
      h.rect.style({ fill: color.ground }).geometry(full),
      h.group
        .geometry({ at: { x: center.x + jolt.x, y: center.y + jolt.y } })
        .style({ transform: { origin: { x: 0, y: 0 }, scale: pop } })
        .children(
          h.label
            .geometry({ at: { x: 0, y: size.hero * 0.35 }, anchor: { x: "center", y: "baseline" } })
            .style({ fontSize: size.hero, font: font.display, fill: color.ink, textAlign: "center" })
            .children("HOOK"),
        ),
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
  view: (h, { setup, change }) => {
    const now = h.reads.time
    const morph = Animation.spring({ frame: Video.since(now, change.start), fps: now.fps, stiffness: 160, damping: 14 })
    const beat = 1 + 0.04 * pulse(h.reads.cut, now)
    const side = 260
    // Each word from its line on, faded in over a few frames.
    const word = (text: string, from: Moment.Moment, y: number) =>
      Moment.isGreaterThanOrEqualTo(now.at, from) &&
      h.label
        .geometry({ at: { x: center.x + 260, y: y }, anchor: { y: "baseline" } })
        .style({
          fontSize: size.title,
          font: font.display,
          fill: color.ink,
          opacity: Animation.progress(Video.since(now, from), 0, 6, "easeOut"),
        })
        .children(text)
    return h.group(
      h.rect.style({ fill: color.ground }).geometry(full),
      h.group
        .geometry({ at: { x: center.x - 420, y: center.y } })
        .style({ transform: { origin: { x: 0, y: 0 }, rotation: 90 * morph, scale: beat } })
        .children(
          h.rect
            .geometry({ at: { x: -side / 2, y: -side / 2 }, width: side, height: side })
            .style({ fill: morph > 0.5 ? color.accent : color.surface, radius: lerp(12, side / 2, clamp01(morph)) }),
        ),
      word("ONE", setup.start, center.y - 20),
      word("CHANGED", change.start, center.y + 100),
      Tag(h, "turn: one idea, changed where its line says so"),
    )
  },
})

/** A beat of stillness, then the payoff where its line starts, with a hit you can see as well as hear. */
export const Button = Video.view({
  name: "Button",
  props: Schema.Struct({ payoff: Said }),
  reads: { time: Video.Time },
  view: (h, { payoff }) => {
    const now = h.reads.time
    const age = Video.since(now, payoff.start)
    const slam = Animation.spring({ frame: age, fps: now.fps, stiffness: 300, damping: 16 })
    const flash = age < 0 ? 0 : Math.exp(-age / 3)
    const jolt = shake(age, 18)
    return h.group(
      h.rect.style({ fill: color.ground }).geometry(full),
      h.group
        .geometry({ at: { x: center.x + jolt.x, y: center.y + jolt.y } })
        .style({ opacity: slam, transform: { origin: { x: 0, y: 0 }, scale: lerp(1.5, 1, slam) } })
        .children(
          h.label
            .geometry({ at: { x: 0, y: size.hero * 0.35 }, anchor: { x: "center", y: "baseline" } })
            .style({ fontSize: size.hero, font: font.display, fill: color.accent, textAlign: "center" })
            .children("PAYOFF"),
        ),
      h.rect.style({ fill: "#FFFFFF", opacity: 0.5 * flash }).geometry(full),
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
    const settle = Animation.progress(now.frame, 0, 24, "easeOut")
    const scale = lerp(0.62, 0.5, settle)
    // The opening's first frame, as the film drew it.
    const hook = Option.gen(function* () {
      const shot = yield* Cut.find(h.reads.cut, Hook)
      const now = yield* Cut.time(h.reads.cut, shot.start, { shot })
      return Video.at(h, { key: "hook", now }, () => Hook(h, { key: "hook", props: shot.props }))
    })
    return h.group(
      h.rect.style({ fill: color.surface }).geometry(full),
      h.group
        .geometry({ at: { x: center.x * (1 - scale), y: center.y * (1 - scale) } })
        .style({ transform: { origin: { x: 0, y: 0 }, scale } })
        .children(h.group.style({ clip: { x: 0, y: 0, ...full, radius: 24 } }).children(Option.getOrNull(hook))),
      Tag(h, "landing: the ending answers the opening"),
    )
  },
})
