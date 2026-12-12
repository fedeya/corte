import type * as Drawn from "@corte/core/internal/drawn"

// What a frame draws, counted: the kinds of node, and the things that cost a rasterizer most, such
// as blurs, shadows, masks, layers and sources of pixels. Said next to a slow frame, it names what
// to look at in it.

/** What a frame draws, counted; a count left out is none. */
export interface Contents {
  /** Every node in it, groups included. */
  readonly nodes: number
  readonly shapes?: number
  readonly copies?: number
  readonly texts?: number
  readonly images?: number
  readonly videos?: number
  /** Each source of pixels it draws, by name, with how many pixels it fills. */
  readonly sources?: ReadonlyArray<{ readonly name: string; readonly pixels: number }>
  /** Groups blurred, and the widest blur's radius. */
  readonly blurs?: number
  readonly widestBlur?: number
  readonly shadows?: number
  readonly masks?: number
  /** Groups drawn as layers of pixels of their own, and the filters run on them, by name. */
  readonly layers?: number
  readonly filters?: ReadonlyArray<string>
  readonly blends?: number
}

/** What `scene` draws, counted, laid out: a source fills the pixels its box does. */
export const contents = (scene: Drawn.Frame): Contents => {
  let nodes = 0
  let shapes = 0
  let copies = 0
  let texts = 0
  let images = 0
  let videos = 0
  let blurs = 0
  let widestBlur = 0
  let shadows = 0
  let masks = 0
  let layers = 0
  let blends = 0
  const sources = new Map<string, number>()
  const filters = new Set<string>()
  const visit = (node: Drawn.Node) => {
    nodes++
    switch (node._tag) {
      case "Rect":
      case "Ellipse":
      case "Path":
        shapes++
        return
      case "Text":
      case "TextPath":
        texts++
        return
      case "Image":
        images++
        return
      case "Video":
        videos++
        return
      case "Instances":
        copies += node.placements.length
        for (const input of node.inputs) input.children.forEach(visit)
        return
      case "Pixels":
        sources.set(node.source, (sources.get(node.source) ?? 0) + Math.round(node.width * node.height))
        for (const input of node.inputs ?? []) input.children.forEach(visit)
        return
      case "Group":
        if (node.blur !== undefined && node.blur > 0) {
          blurs++
          widestBlur = Math.max(widestBlur, node.blur)
        }
        if (node.shadow !== undefined) shadows++
        if (node.blend !== undefined && node.blend !== "normal") blends++
        if (node.mask !== undefined) {
          masks++
          node.mask.forEach(visit)
        }
        if (node.layer !== undefined) {
          layers++
          for (const { filter } of node.layer.filters ?? []) filters.add(filter)
        }
        node.children.forEach(visit)
    }
  }
  visit(scene.root)
  return {
    nodes,
    ...(copies === 0 ? {} : { copies }),
    ...(shapes === 0 ? {} : { shapes }),
    ...(texts === 0 ? {} : { texts }),
    ...(images === 0 ? {} : { images }),
    ...(videos === 0 ? {} : { videos }),
    ...(sources.size === 0 ? {} : { sources: [...sources].map(([name, pixels]) => ({ name, pixels })) }),
    ...(blurs === 0 ? {} : { blurs, widestBlur }),
    ...(shadows === 0 ? {} : { shadows }),
    ...(masks === 0 ? {} : { masks }),
    ...(layers === 0 ? {} : { layers }),
    ...(filters.size === 0 ? {} : { filters: [...filters] }),
    ...(blends === 0 ? {} : { blends }),
  }
}
