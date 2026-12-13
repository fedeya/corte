import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Component from "effect/ui/Component"
import * as Laying from "../layout/layout.ts"
import type * as Scene from "../scene.ts"
import * as Tiles from "../scene/tiles.ts"
import * as Metrics from "../text/metrics.ts"
import { component as define, type Elements } from "./elements.ts"
import { type SceneTreeError, treeError } from "./errors.ts"
import { type Rooms, RoomsProvider, roomPrefix, type Size, SizeSchema } from "./shared.ts"

// Every tree is drawn under the rooms its layout gave its `Video.room`s. The owner sits above the
// root, so a path is the root's own once the owner's part of it is taken off.
const roomsOwner = "/Rooms/RoomsProvider[]"
export const wrap = <Name extends string, Props, Model, Msg, Events, R>(
  component: Component.Component<Name, Props, Model, Msg, Events, R, Elements>,
) => {
  const name = component.definition.name
  const own = `${roomsOwner}/${name}[]`
  const local = (path: string) =>
    path === own || path.startsWith(`${own}/`) ? `/${name}${path.slice(own.length)}` : path
  const root = define({
    name: "Rooms",
    props: Schema.Struct({ rooms: Schema.Record(Schema.String, SizeSchema), props: component.props }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      RoomsProvider(h, { props: { rooms: h.props.rooms }, view: () => component(h, { props: h.props.props }) }),
  })
  return { root, name, own, local }
}

/** The fonts a frame's root carries, to lay its rooms out with: a shot's, a caption's, or given ones. */
export const fontsIn = (props: unknown): Metrics.Fonts | undefined =>
  Predicate.hasProperty(props, "fonts") && Schema.is(Metrics.Fonts)(props.fonts) ? props.fonts : undefined

interface Box {
  readonly group: Scene.Group
  readonly id: string
  readonly level: number
}

// A transition's shots were already measured in their own frames. Skip those
// subtrees, even when their room ids coincide with one another.
const collect = (
  node: Scene.Node,
  boxes: Array<Box>,
  settled: ReadonlySet<Scene.Node> | undefined,
  level: number,
): void => {
  if (settled?.has(node)) return
  for (const tile of Tiles.of(node)) for (const child of tile.children) collect(child, boxes, settled, level)
  if (node._tag === "Group") {
    if (node.id?.startsWith(roomPrefix)) {
      boxes.push({ group: node, id: node.id, level })
      level++
    }
    for (const child of node.children) collect(child, boxes, settled, level)
    for (const child of node.mask ?? []) collect(child, boxes, settled, level)
  }
  if (node._tag === "Pixels" || node._tag === "Instances") {
    for (const input of node.inputs ?? []) for (const child of input.children) collect(child, boxes, settled, level)
  }
}

/**
 * @internal The natural sizes of the pictures a frame may place, by asset id, which layout sizes them
 * by: a film gives its declared images', videos' and nests', so a `Video.room` beside a picture gets
 * the room the picture leaves it. Drawn alone, a component's pictures have none.
 */
export const PictureSizes = Context.Reference<Laying.Sizes>("corte/internal/PictureSizes", {
  defaultValue: () => new Map(),
})

interface Layout {
  readonly initial: Rooms
  readonly fonts: Metrics.Fonts | undefined
  readonly sizes: Laying.Sizes
  readonly settled?: ReadonlySet<Scene.Node>
}

// Mount events can resize a parent several times, even revisiting a previous
// size. Like Effect UI's shared-value flush, bound feedback from readers.
// Discovering or resizing successively deeper rooms does not spend this budget.
const maxRetries = 100

// Each room fills its box before its contents exist. Once the outermost
// changed level settles we can work inwards, one layout at a time.
export const settle = Effect.fnUntraced(function* <A extends { readonly scene: Scene.Frame }, R>(
  layout: Layout,
  draw: (rooms: Rooms) => Effect.Effect<A, SceneTreeError, R>,
) {
  let known = layout.initial
  let deepest = -1
  let retries = 0
  while (true) {
    const result = yield* draw(known)
    const boxes: Array<Box> = []
    collect(result.scene.root, boxes, layout.settled, 0)
    if (boxes.length === 0) return { result, rooms: Object.keys(known).length === 0 ? known : {} }
    const laid = Laying.lay(result.scene, layout.fonts ?? Metrics.empty(), layout.sizes)
    let first = Infinity
    const measured = new Map<string, Size>()
    for (const { group, id, level } of boxes) {
      const placed = laid.boxes.get(group)
      const width = placed?.width ?? 0
      const height = placed?.height ?? 0
      const was = known[id]
      if (was === undefined || was.width !== width || was.height !== height) first = Math.min(first, level)
      measured.set(id, { width, height })
    }
    if (first === Infinity) {
      // A room that disappears must measure from scratch if its key returns.
      const rooms = measured.size === Object.keys(known).length ? known : Object.fromEntries(measured)
      return { result, rooms }
    }
    if (first > deepest) {
      deepest = first
      retries = 0
    } else if (++retries > maxRetries) {
      return yield* treeError(
        "Video.room layout did not settle: check whether mounting its contents keeps changing the size offered by its parent",
      )
    }
    known = Object.fromEntries(measured)
  }
})
