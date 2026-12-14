import * as Function from "effect/Function"
import type * as Scene from "../scene.ts"
import * as Tiles from "./tiles.ts"

/**
 * Visit each occurrence in a scene. Paint tiles belong to the enclosing scope
 * and come before their owner. The visitor gives the scope for that node's
 * children, or undefined to stop there. Excluded drawings skip even their paint.
 */
export const walk = <Scope>(
  node: Scene.Node,
  scope: Scope,
  visit: (node: Scene.Node, scope: Scope) => Scope | undefined,
  excluded?: ReadonlySet<Scene.Node>,
): void => {
  if (excluded?.has(node)) return
  for (const tile of Tiles.of(node)) {
    for (const child of tile.children) walk(child, scope, visit, excluded)
  }
  const inside = visit(node, scope)
  if (inside === undefined) return
  switch (node._tag) {
    case "Group":
      for (const input of node.inputs ?? []) for (const child of input.children) walk(child, inside, visit, excluded)
      for (const child of node.mask ?? []) walk(child, inside, visit, excluded)
      for (const child of node.children) walk(child, inside, visit, excluded)
      return
    case "Instances":
    case "Pixels":
      for (const input of node.inputs ?? []) {
        for (const child of input.children) walk(child, inside, visit, excluded)
      }
      return
    case "Rect":
    case "Ellipse":
    case "Path":
    case "LinkedPath":
    case "Text":
    case "TextPath":
    case "Image":
    case "Video":
      return
    default:
      return Function.absurd(node)
  }
}

/** A label can name fonts both on the node and on individual runs. */
export const forEachFont = (node: Scene.Text | Scene.TextPath, visit: (family: string) => void): void => {
  if (node.family !== undefined) visit(node.family)
  if (node._tag === "Text") {
    for (const run of node.runs ?? []) if (run.family !== undefined) visit(run.family)
  }
}
