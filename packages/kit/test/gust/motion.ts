import { Animation, Easing, type Kinematics, Path, Rig2D } from "corte-video"
import { Effect, Option, Result } from "effect"
import { Gesture } from "corte-video/kit"

export type Point = typeof Kinematics.ReachOptions.fields.root.Type

export const length = "4 seconds"
const rig = Rig2D.make({
  joints: {
    chest: { rest: { x: 0, y: 0 } },
    knot: { rest: { x: -36, y: -64 }, parent: "chest" },
    crest: { rest: { x: -20, y: -148 }, parent: "chest" },
  },
})
const rise = (t: number, a: number, b: number) =>
  Animation.interpolate(t, [
    [a, 0],
    [b, 1, Easing.easeInOut],
  ])
export const actor = (t: number) => {
  const lean = rise(t, 1.08, 1.46) - rise(t, 1.84, 2.4)
  return Rig2D.pose(rig, { root: { at: { x: 331 + 52 * lean, y: 269 - 18 * lean } }, rotations: { chest: 11 * lean } })
    .joints
}
export const take = (delay: number) => {
  const gust = (t: number) => rise(t - delay, 0.46, 0.67) - rise(t - delay, 2.14, 2.55)
  const scarf = {
    length,
    pin: (t: number) => actor(t).knot.at,
    angle: (t: number) => 13 + 70 * gust(t),
    size: 235,
    links: 12,
    frequency: 4.7,
    damping: 0.64,
    inertia: 1.4,
  } satisfies Parameters<typeof Gesture.chain>[0]
  const back = { ...scarf, size: 167, angle: (t: number) => 29 + 72 * gust(t), frequency: 3.4, damping: 0.72 }
  const tuft = {
    ...scarf,
    pin: (t: number) => actor(t).crest.at,
    size: 85,
    angle: (t: number) => 55 + 57 * gust(t),
    links: 7,
    frequency: 8,
    damping: 0.82,
  }
  return { scarf, back, tuft }
}
export const record = (delay: number) => {
  const { scarf, back, tuft } = take(delay)
  return Effect.all({ scarf: Gesture.chain(scarf), back: Gesture.chain(back), tuft: Gesture.chain(tuft) })
}

export const lineThrough = ([root, ...rest]: readonly [Point, ...Array<Point>]) =>
  Result.getOrThrow(Path.fromCommands([Path.moveTo(root), ...rest.map(Path.lineTo)]))
export const band = (cloth: Path.Path) => Option.getOrThrow(Path.trim(cloth, { from: 0, to: 0.9 }))
