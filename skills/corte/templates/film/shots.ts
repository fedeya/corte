import { Animation } from "corte"
import type { Video } from "corte"
import { center, clamp01, color, font, full, lerp, type Part, safe, size } from "./look.ts"
import { fps, pulse } from "./timeline.ts"

// The shots, as placeholders that show the mechanics, not a look: frame 0 that is a thumbnail,
// words on screen that add to the voice instead of repeating it, a change on a cue, a hit you see
// and hear, the beat, and an ending that calls back to the opening by drawing another shot. The
// magenta tag marks every placeholder: replace the shot, and the tag goes with it.

/** The placeholder tag, top left: what this shot is for. */
const tag = (h: Video.H, text: string): Video.Content =>
  h.label.geometry({ x: safe.x, y: safe.y + 34 }).style({
    fontSize: 30, family: font.body, fill: "#FFFFFF",
    box: { fill: color.placeholder, padding: { x: 14, y: 8 }, radius: 6 },
  }).children(`PLACEHOLDER · ${text}`)

/** A shake that starts at `hit` and dies out within half a second: noise, so every render matches. */
const shake = (frame: number, hit: number, amount: number) => {
  const left = Math.max(0, 1 - (frame - hit) / 14)
  if (frame < hit || left === 0) return { x: 0, y: 0 }
  return { x: amount * left * Animation.noise(frame / 1.5, 3), y: amount * left * Animation.noise(frame / 1.5, 4) }
}

/** Frame 0 is the thumbnail: the title is already there, punched in on the first hit, then still. */
export const hook: Part = (h, frame, ctx) => {
  const punch = Animation.spring({ frame, fps, delay: ctx.cue("punch").start, from: 1.08, to: 1, stiffness: 260, damping: 18 })
  const jolt = shake(frame, ctx.cue("punch").start, 10)
  return h.group(
    h.rect.geometry(full).style({ fill: color.ground }),
    h.group.translateBy({ x: center.x + jolt.x, y: center.y + jolt.y }).transform({ scale: punch }).children(
      h.label.geometry({ x: 0, y: size.hero * 0.35 })
        .style({ fontSize: size.hero, family: font.display, fill: color.ink, anchor: "middle" })
        .children("HOOK"),
    ),
    tag(h, "hook: a specific image, moving, on frame 0"),
  )
}

/**
 * One idea, changed on its cue. The words on screen are keywords that add to the narration rather
 * than repeat it, and the shape breathes on the beat.
 */
export const turn: Part = (h, frame, ctx) => {
  const setup = ctx.cue("setup")
  const change = ctx.cue("change")
  const morph = Animation.spring({ frame, fps, delay: change.start, stiffness: 160, damping: 14 })
  const beat = 1 + 0.04 * pulse(ctx.global)
  const side = 260
  const word = (text: string, at: number, y: number) => frame < at ? [] : [
    h.label.geometry({ x: center.x + 260, y }).style({ fontSize: size.title, family: font.display, fill: color.ink }).children(text),
  ]
  return h.group(
    h.rect.geometry(full).style({ fill: color.ground }),
    h.group.translateBy({ x: center.x - 420, y: center.y }).transform({ rotation: 90 * morph, scale: beat }).children(
      h.rect.geometry({ x: -side / 2, y: -side / 2, width: side, height: side, radius: lerp(12, side / 2, clamp01(morph)) })
        .style({ fill: morph > 0.5 ? color.accent : color.surface }),
    ),
    ...word("ONE", setup.start, center.y - 20),
    ...word("CHANGED", change.start, center.y + 100),
    tag(h, "turn: one idea, changed on its cue"),
  )
}

/** A beat of stillness, then the payoff on its cue, with a hit you can see as well as hear. */
export const button: Part = (h, frame, ctx) => {
  const payoff = ctx.cue("payoff")
  const slam = Animation.spring({ frame, fps, delay: payoff.start, stiffness: 300, damping: 16 })
  const flash = frame < payoff.start ? 0 : Math.exp(-(frame - payoff.start) / 3)
  const jolt = shake(frame, payoff.start, 18)
  return h.group(
    h.rect.geometry(full).style({ fill: color.ground }),
    h.group.translateBy({ x: center.x + jolt.x, y: center.y + jolt.y }).transform({ scale: lerp(1.5, 1, slam) }).opacity(slam).children(
      h.label.geometry({ x: 0, y: size.hero * 0.35 })
        .style({ fontSize: size.hero, family: font.display, fill: color.accent, anchor: "middle" })
        .children("PAYOFF"),
    ),
    h.rect.geometry(full).style({ fill: "#FFFFFF", opacity: 0.5 * flash }),
    tag(h, "button: stillness, then the hit"),
  )
}

/**
 * The landing calls back to the opening by drawing it: every frame is a function, so a shot can
 * show any frame of another. Here the hook's first frame comes back, framed, and holds.
 */
export const landing: Part = (h, frame, ctx) => {
  const settle = Animation.progress(frame, 0, 24, "easeOut")
  const scale = lerp(0.62, 0.5, settle)
  return h.group(
    h.rect.geometry(full).style({ fill: color.surface }),
    h.group.translateBy({ x: center.x * (1 - scale), y: center.y * (1 - scale) }).transform({ scale }).children(
      h.group.clip({ ...full, radius: 24 }).children(ctx.shot(h, "hook", 0)),
    ),
    tag(h, "landing: the ending answers the opening"),
  )
}
