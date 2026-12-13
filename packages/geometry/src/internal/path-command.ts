import * as Schema from "effect/Schema"
import svgpath from "svgpath"

const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
const MoveTo = Schema.Tuple([Schema.Literal("M"), Point])
export const CubicTo = Schema.Tuple([Schema.Literal("C"), Point, Point, Point])
const Radius = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const ArcFlag = Schema.Literals([0, 1])

export const Command = Schema.Union([
  MoveTo,
  Schema.Tuple([Schema.Literal("L"), Point]),
  Schema.Tuple([Schema.Literal("Q"), Point, Point]),
  CubicTo,
  Schema.Tuple([Schema.Literal("A"), Radius, Radius, Schema.Finite, ArcFlag, ArcFlag, Point]),
  Schema.Tuple([Schema.Literal("Z")]),
])
export type Command = typeof Command.Type

export const Commands = Schema.TupleWithRest(Schema.Tuple([MoveTo]), [Command])
export type Commands = typeof Commands.Type

export const read = (svg: string): Commands | undefined => {
  const parsed = svgpath(svg)
  if (parsed.err !== "") return undefined
  const commands: Array<Command> = []
  let at = { x: 0, y: 0 }
  let start = at
  for (const step of parsed.abs().unshort().segments) {
    if (step.some((value) => typeof value === "number" && !Number.isFinite(value))) return undefined
    switch (step[0]) {
      case "M":
        start = at = { x: step[1], y: step[2] }
        commands.push(["M", at])
        break
      case "H":
        at = { x: step[1], y: at.y }
        commands.push(["L", at])
        break
      case "V":
        at = { x: at.x, y: step[1] }
        commands.push(["L", at])
        break
      case "L":
        at = { x: step[1], y: step[2] }
        commands.push(["L", at])
        break
      case "Q":
        at = { x: step[3], y: step[4] }
        commands.push(["Q", { x: step[1], y: step[2] }, at])
        break
      case "C":
        at = { x: step[5], y: step[6] }
        commands.push(["C", { x: step[1], y: step[2] }, { x: step[3], y: step[4] }, at])
        break
      case "A":
        at = { x: step[6], y: step[7] }
        commands.push([
          "A",
          Math.abs(step[1]),
          Math.abs(step[2]),
          step[3],
          step[4] === 1 ? 1 : 0,
          step[5] === 1 ? 1 : 0,
          at,
        ])
        break
      case "Z":
      case "z":
        at = start
        commands.push(["Z"])
        break
      default:
        return undefined
    }
  }
  const [first, ...rest] = commands
  return first?.[0] === "M" ? [first, ...rest] : undefined
}

/** Freeze commands whose arrays and points are owned by the path. */
export const freeze = (commands: Commands): Commands => {
  for (const command of commands) {
    for (const value of command) if (typeof value === "object") Object.freeze(value)
    Object.freeze(command)
  }
  return Object.freeze(commands)
}

export const write = (commands: Commands): string =>
  commands
    .map((command) => command.map((value) => (typeof value === "object" ? `${value.x} ${value.y}` : value)).join(" "))
    .join(" ")
