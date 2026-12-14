// Only labels sharing a drawing can meet. Use clipped lettering bounds to rule out
// pairs cheaply, then let Skia decide whether any of their glyphs share a pixel.
import * as Effect from "effect/Effect"
import type { MissingAsset } from "../assets/errors.ts"
import type { Loaded } from "../assets/assets.ts"
import type * as Drawn from "../layout/drawn.ts"
import * as Geometry from "../layout/geometry.ts"
import type { Label } from "../layout/inspect.ts"
import type { Laid } from "../layout/layout.ts"
import { textCommand, type InkCommand } from "../layout/text-command.ts"
import * as Tiles from "../scene/tiles.ts"
import * as DrawnBy from "../scene/drawn-by.ts"
import * as Metrics from "../text/metrics.ts"

const allows = (layout: Laid, a: Label, b: Label) => {
  let group: Drawn.Group | undefined
  for (const [i, parent] of a.parents.entries()) {
    if (parent !== b.parents[i]) break
    group = parent
  }
  const source = group && layout.sources.get(group)?.node
  return source?._tag === "Group" && source.allowTextOverlap === true
}

const identify = (layout: Laid, { node, label, parents }: Label) => {
  const text = label.text
  for (const part of [...parents, label].reverse()) {
    const source = layout.sources.get(part)?.node
    const view = source && DrawnBy.of(source).at(-1)?.view
    if (view !== undefined) return { node, text, view }
  }
  return { node, text }
}

const describe = ({ node, text, view }: ReturnType<typeof identify>) =>
  `${JSON.stringify(text.length > 40 ? text.slice(0, 39) + "…" : text)} at ${view === undefined ? "" : view + " "}${node}`

// A mask paints its own alpha. It never competes with the text it reveals.
const maskCommand = (
  node: Drawn.Node,
  assets: Loaded,
  fonts: ReadonlyMap<string, number>,
): Effect.Effect<InkCommand | undefined, MissingAsset> => {
  // Alpha from sampled pictures needs the composited layers. Do not
  // claim a collision through a mask whose coverage we cannot establish.
  if (Tiles.of(node).length > 0) return Effect.undefined
  switch (node._tag) {
    case "Text":
    case "TextPath":
      return textCommand(node, assets.fonts, fonts)
    case "Group":
      return Effect.gen(function* () {
        const children = yield* Effect.forEach(node.children, (child) => maskCommand(child, assets, fonts))
        const mask = node.mask && (yield* Effect.forEach(node.mask, (child) => maskCommand(child, assets, fonts)))
        if (!children.every((item) => item !== undefined) || (mask && !mask.every((item) => item !== undefined))) {
          return undefined
        }
        return { ...node, children, mask }
      })
    case "Path":
    case "Ellipse":
    case "Rect":
      return Effect.succeed(node)
    case "Image":
    case "Video":
    case "Pixels":
    case "Instances":
      return Effect.undefined
  }
}

const lettering = Effect.fnUntraced(function* (item: Label, assets: Loaded, fonts: ReadonlyMap<string, number>) {
  let command: InkCommand = yield* textCommand(item.label, assets.fonts, fonts, "ink")
  for (const group of [...item.parents].reverse()) {
    const { translate, transform, opacity, clip, antialias, deformation } = group
    if (
      !translate &&
      !transform &&
      opacity === undefined &&
      !clip &&
      antialias === undefined &&
      !deformation &&
      !group.mask
    ) {
      continue
    }
    const mask = group.mask && (yield* Effect.forEach(group.mask, (child) => maskCommand(child, assets, fonts)))
    if (mask && !mask.every((item) => item !== undefined)) return undefined
    command = {
      _tag: "Group",
      translate,
      transform,
      opacity,
      clip,
      ...(antialias === undefined ? {} : { antialias }),
      ...(deformation === undefined ? {} : { deformation }),
      mask,
      children: [command],
    }
  }
  return command
})

export const overlaps = Effect.fnUntraced(function* (
  labels: ReadonlyArray<Label>,
  layout: Laid,
  assets: Loaded,
  frame: Geometry.Bounds,
) {
  const engine = Metrics.engineOf(assets.fonts)
  if (engine === undefined || labels.length < 2) return []
  const fonts = new Map(assets.files.map(({ name }, index) => [name, index]))
  const cache = new Map<Label, InkCommand | undefined>()
  const command = Effect.fnUntraced(function* (item: Label) {
    if (!cache.has(item)) {
      const ink = yield* lettering(item, assets, fonts).pipe(Effect.catchTag("MissingAsset", () => Effect.undefined))
      cache.set(item, ink)
    }
    return cache.get(item)
  })
  const found = []
  const sorted = labels.map((item, index) => ({ item, index })).sort((a, b) => a.item.bounds.left - b.item.bounds.left)
  for (const [i, first] of sorted.entries()) {
    for (let j = i + 1; j < sorted.length; j++) {
      const second = sorted[j]
      if (second === undefined || second.item.bounds.left >= first.item.bounds.right) break
      // Preserve tree order even when two words exchange places.
      const [a, b] = first.index < second.index ? [first.item, second.item] : [second.item, first.item]
      if (a.texture !== b.texture) continue
      const shared = Geometry.meet(a.bounds, b.bounds)
      if (!shared) continue
      const area = Geometry.meet(
        shared,
        a.texture === undefined ? frame : { left: 0, top: 0, right: a.texture.width, bottom: a.texture.height },
      )
      if (!area || allows(layout, a, b)) continue
      const left = yield* command(a)
      const right = yield* command(b)
      if (!left || !right) continue
      const bounds = [Math.floor(area.left), Math.floor(area.top), Math.ceil(area.right), Math.ceil(area.bottom)]
      const box = yield* Effect.try(() => Metrics.readOverlap(engine.inkOverlap(left, right, bounds)))
      if (!box) continue
      const label = identify(layout, a)
      const other = identify(layout, b)
      const within = a.texture === undefined ? "" : ` in texture "${a.texture.name}" at ${a.texture.node}`
      found.push({
        code: "text_overlap" as const,
        severity: "warning" as const,
        ...label,
        other,
        box,
        ...(a.texture === undefined ? {} : { texture: a.texture }),
        message: `Text ${describe(label)} overlaps ${describe(other)}${within}. Separate the words or adjust their timing. For an intentional overlap, use .allowTextOverlap(true) on their common group.`,
      })
    }
  }
  return found
})
