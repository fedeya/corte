import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Film from "../film/value.ts"
import * as Inspect from "../layout/inspect.ts"
import * as Layout from "../layout/layout.ts"
import * as Scene from "../scene.ts"
import { ClipsId, ModelsId } from "../space/resources.ts"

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
    clips: assets[ClipsId],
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

/**
 * `frame` with only what the nodes `shown` draw showing, each where the whole frame puts it: every
 * other node is still laid out, so nothing moves, but faded out, and a group holding some of them
 * draws them through its own effects without painting a fill or a stroke of its own. The root is
 * one of them like any group. A mask shows nothing of its own, so a group shaped by a mask that
 * holds some of them is kept whole: what it reveals through the mask is what the mask draws.
 */
export const only = (frame: Scene.Frame, shown: ReadonlySet<Scene.Node>): Scene.Frame => {
  // Whether a node is one of them or holds one, asked once a node.
  const known = new Map<Scene.Node, boolean>()
  const holds = (node: Scene.Node): boolean => {
    const asked = known.get(node)
    if (asked !== undefined) return asked
    const answer =
      shown.has(node) || (node._tag === "Group" && (node.children.some(holds) || (node.mask ?? []).some(holds)))
    known.set(node, answer)
    return answer
  }
  const group = (node: Scene.Group): Scene.Group => {
    if (shown.has(node) || (node.mask ?? []).some(holds)) return node
    const { fill: _fill, stroke: _stroke, ...unpainted } = node
    return Scene.Group({ ...unpainted, children: node.children.map(visit) })
  }
  const visit = (node: Scene.Node): Scene.Node =>
    !holds(node) ? { ...node, opacity: 0 } : node._tag === "Group" ? group(node) : node
  return { ...frame, root: holds(frame.root) ? group(frame.root) : { ...frame.root, opacity: 0 } }
}
