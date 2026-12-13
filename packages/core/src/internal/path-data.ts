import svgpath from "svgpath"
import type { Command, Commands } from "../path.ts"
import * as Curves from "./path-curves.ts"

/** svgpath's reading of path data, when it's path data that draws: none for anything else. */
export const read = (data: string): ReturnType<typeof svgpath> | undefined => {
  if (data.trim() === "") return undefined
  const path = svgpath(data)
  if (path.err !== "") return undefined
  // svgpath reads `1e999` as Infinity, which no renderer can place.
  for (const segment of path.segments) {
    for (const value of segment) if (typeof value === "number" && !Number.isFinite(value)) return undefined
  }
  return path
}

/**
 * Whether `data` is SVG path data a renderer draws: beginning with a move, its commands complete,
 * implicit ones and adjacent arc flags included, and every number finite.
 */
export const isPathData = (data: string): boolean => read(data) !== undefined

/**
 * Path data mapped by a scale and a move along each axis, `x` to `scaleX * x + moveX`, written in
 * absolute commands: how a path drawn in its own box is put where layout placed it, and stretched
 * from its viewBox to its box without stretching its stroke. An arc stays an arc, its ellipse
 * stretched with it, turned or not, and runs the other way round when one axis is mirrored.
 */
export const mapped = (
  data: string,
  {
    scaleX,
    scaleY,
    moveX,
    moveY,
  }: { readonly scaleX: number; readonly scaleY: number; readonly moveX: number; readonly moveY: number },
): string => {
  if (scaleX === 1 && scaleY === 1 && moveX === 0 && moveY === 0) return data
  return svgpath(data).scale(scaleX, scaleY).translate(moveX, moveY).abs().toString()
}

const startsWithMove = (steps: ReadonlyArray<Command>): steps is Commands => steps[0]?.[0] === "M"

export const readCommands = (svg: string): Commands | undefined => {
  const parsed = read(svg)
  if (parsed === undefined) return undefined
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
  return startsWithMove(commands) ? commands : undefined
}

/** The tight box of the drawing's segments, absent for invalid data or moves alone. */
export const extent = (d: string) => {
  const commands = readCommands(d)
  return commands === undefined ? undefined : Curves.bounds(Curves.readContours(commands))
}
