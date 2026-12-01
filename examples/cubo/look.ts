import { Animation } from "corte"
import type { Space, Video } from "corte"
import { cream, full, lime, World } from "./model.ts"
import { height, width } from "./timeline.ts"

// What every part shares: the stage, the version tag, typing, the portal into the next version,
// skies, and the counter.

/** One part of the film, drawn at its moment: its frame counted from its start. */
export type Part = (h: Video.H, now: Video.Moment, ctx: Ctx) => Video.Content

export interface Ctx {
  readonly fonts: Video.Fonts
}

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share
export const ease = (value: number) =>
  Animation.interpolate(
    clamp01(value),
    [
      [0, 0],
      [1, 1],
    ],
    "easeInOut",
  )
export const easeOut = (value: number) => 1 - (1 - clamp01(value)) ** 3
export const easeIn = (value: number) => clamp01(value) ** 3
/** From 0 past 1 and back: how things pop in. */
export const pop = (value: number) => {
  const t = clamp01(value)
  if (t === 0 || t === 1) return t
  return 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
}
/** A spring from 0 to 1 that overshoots and settles, `t` in frames since it started. */
export const spring = (t: number, stiffness = 0.25, damping = 0.18) =>
  t <= 0 ? 0 : 1 - Math.exp(-damping * t) * Math.cos(stiffness * t)

/** Draws a 3D world over the whole frame. */
export const WorldView = (
  h: Video.H,
  shot: Space.World | Space.Exposures,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } = full,
) =>
  h.group
    .saturate(1.18)
    .brightness(1.06)
    .children(h.pixels.source(World.with(shot)).geometry(box))

/** A sky: a vertical gradient over the whole frame. */
export const Sky = (h: Video.H, top: string, bottom: string) =>
  h.rect.geometry(full).style({
    fill: {
      kind: "linear",
      from: { x: 0, y: 0 },
      to: { x: 0, y: height },
      stops: [
        { offset: 0, color: top },
        { offset: 1, color: bottom },
      ],
    },
  })

/**
 * The version tag, top left: its number, and the line of code that made it, in a pill dark
 * enough to read on any sky.
 */
export const Tag = (h: Video.H, version: string, code: string, frame: number) => {
  const shown = clamp01(frame / 8)
  return h.group
    .translateBy({ x: 0, y: -12 * (1 - shown) })
    .opacity(shown)
    .children(
      h.label
        .geometry({ x: 72, y: 104 })
        .style({
          fontSize: 46,
          family: "Bold",
          fill: "#FFFFFF",
          box: { fill: "#15121C", opacity: 0.78, padding: { x: 22, y: 12 }, radius: 14 },
        })
        .children(
          version,
          h.span.style({ fill: lime, family: "Mono", fontSize: 34 }).children(`   ${typedText(code, frame - 6, 1.6)}`),
        ),
    )
}

/** `text` typed `rate` characters a frame from `frame` 0. */
export const typedText = (text: string, frame: number, rate = 0.7) =>
  Animation.typewriter(text, frame, { perFrame: rate })

/** A block cursor that blinks twice a second. */
export const cursorOn = (frame: number) => Math.floor(frame / 15) % 2 === 0

/** The path of a circle, for a clip or an outline. */
export const circle = (cx: number, cy: number, r: number) =>
  `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`

/**
 * A portal: a bubble that opens at `center`, shows `inside` through it, wobbles, and then swells
 * to fill the frame. `progress` runs from 0, closed, through 0.6, open as a bubble, to 1, the
 * frame filled.
 */
export const Portal = (
  h: Video.H,
  center: readonly [number, number],
  radius: number,
  progress: number,
  frame: number,
  inside: Video.Content,
) => {
  if (progress <= 0) return h.group()
  const opening = easeOut(progress / 0.35)
  const wobble = 1 + Math.sin(frame * 0.5) * 0.025 * (1 - clamp01((progress - 0.6) / 0.1))
  const swell = easeIn((progress - 0.6) / 0.4)
  const reach = Math.hypot(Math.max(center[0], width - center[0]), Math.max(center[1], height - center[1])) + 40
  const r = lerp(radius * opening * wobble, reach, swell)
  const [cx, cy] = [lerp(center[0], center[0], swell), center[1]]
  return h.group.children(
    h.group.clip({ d: circle(cx, cy, r) }).children(inside),
    h.group
      .shadow({ x: 0, y: 0, blur: 24, color: cream, opacity: 0.9 })
      .children(
        h.path.geometry({ d: circle(cx, cy, r) }).style({ stroke: { color: cream, width: 6 + 4 * (1 - opening) } }),
      ),
  )
}

/** A number in thousands, for the counter: 1,048,576. */
export const thousands = (value: number) => Math.round(value).toLocaleString("en-US")

/** The counter, top left, as the original film counted copies: "× 4,096". */
export const Counter = (h: Video.H, count: number, dark = true) =>
  h.label
    .geometry({ x: 72, y: 104 })
    .style({
      fontSize: 46,
      family: "Mono",
      fill: dark ? "#FFFFFF" : "#15121C",
      box: { fill: dark ? "#15121C" : "#FFFAED", opacity: 0.8, padding: { x: 22, y: 12 }, radius: 14 },
    })
    .children(`× ${thousands(count)}`)
