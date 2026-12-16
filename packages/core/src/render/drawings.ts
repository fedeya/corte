import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Film from "../film/value.ts"
import * as Inspect from "../layout/inspect.ts"
import * as Layout from "../layout/layout.ts"
import * as Scene from "../scene.ts"
import { ModelsId } from "../space/resources.ts"

// What each view instance on a frame draws, by the scene nodes it starts: the same nodes on two
// frames are the same drawing, held, as an animator holds one on twos, whatever its parents do to
// where it lands. And the frame with only some instances showing, laid out as the whole frame is,
// for `corte motion` to draw a view's drawings one over another.

/**
 * A frame inspected as `Movie.inspect` inspects it, and, by each view instance's `instance`, the
 * scene nodes it starts: what it draws.
 */
export interface Inspected {
  readonly scene: Scene.Frame
  readonly layout: ReadonlyArray<Inspect.InspectedNode>
  readonly views: ReadonlyArray<Inspect.InspectedView>
  readonly errors: Layout.Laid["errors"]
  readonly findings: Layout.Laid["findings"]
  readonly drawings: ReadonlyMap<string, ReadonlyArray<Scene.Node>>
}

/** Inspects `frame` of a prepared film, and keeps what each view instance on it draws. */
export const inspect = Effect.fnUntraced(function* <E>(prepared: Film.Prepared<E>, frame: Film.FrameIndex) {
  const scene = yield* prepared.sceneAt(frame)
  const { assets } = prepared
  const laid = Layout.lay(scene, assets.fonts, Layout.sizesOf(assets))
  const drawings = new Map<string, Array<Scene.Node>>()
  const reads = {
    models: assets[ModelsId],
    lottieLayers: (asset: string, seconds: number) => {
      const video = assets.videos.get(Scene.AssetId.make(asset))
      return video?.kind === "vector" ? video.layersAt(seconds) : undefined
    },
  }
  const layout = Inspect.nodes(laid, assets.fonts, reads, {
    onView: (instance, node) => {
      const known = drawings.get(instance)
      if (known === undefined) drawings.set(instance, [node])
      else if (!known.includes(node)) known.push(node)
    },
  })
  const inspected: Inspected = {
    scene,
    layout,
    views: Inspect.views(layout),
    errors: laid.errors,
    findings: laid.findings,
    drawings,
  }
  return inspected
})

const sameNode = Schema.toEquivalence(Scene.Node)

/** Whether two instances draw the same: the same nodes, in the same order, field for field. */
export const same = (a: ReadonlyArray<Scene.Node>, b: ReadonlyArray<Scene.Node>): boolean =>
  a.length === b.length &&
  a.every((node, at) => {
    const other = b[at]
    return other !== undefined && sameNode(node, other)
  })

/** A node as `only` leaves it, and whether it shows anything. */
interface Kept {
  readonly node: Scene.Node
  readonly shows: boolean
}

/**
 * `frame` with only what the nodes `shown` draw showing, each where the whole frame puts it: every
 * other node is still laid out, so nothing moves, but faded out, and a group holding some of them
 * draws them through its own effects without painting a fill or a stroke of its own.
 */
export const only = (frame: Scene.Frame, shown: ReadonlySet<Scene.Node>): Scene.Frame => {
  const visit = (node: Scene.Node): Kept => {
    if (shown.has(node)) return { node, shows: true }
    if (node._tag === "Group") {
      const children = node.children.map(visit)
      if (children.some(({ shows }) => shows)) {
        const { fill: _fill, stroke: _stroke, ...unpainted } = node
        return { node: Scene.Group({ ...unpainted, children: children.map(({ node }) => node) }), shows: true }
      }
    }
    return { node: { ...node, opacity: 0 }, shows: false }
  }
  const { fill: _fill, stroke: _stroke, ...root } = frame.root
  return { ...frame, root: Scene.Group({ ...root, children: frame.root.children.map((child) => visit(child).node) }) }
}
