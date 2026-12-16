import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Component from "effect/ui/Component"
import * as Laying from "../layout/layout.ts"
import type * as Scene from "../scene.ts"
import * as Traversal from "../scene/traversal.ts"
import * as Metrics from "../text/metrics.ts"
import { component as define, type Elements } from "./elements.ts"
import { SceneTreeError, treeError } from "./errors.ts"
import { type Room, type Rooms, RoomsProvider, RoomsSchema, roomPrefix } from "./shared.ts"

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
    props: Schema.Struct({ rooms: RoomsSchema, props: component.props }),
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

const roomsIn = (root: Scene.Node, settled?: ReadonlySet<Scene.Node>) => {
  const boxes: Array<Box> = []
  // Transition shots were measured in their own frames, with their own room ids.
  Traversal.walk(
    root,
    0,
    (node, level) => {
      if (node._tag !== "Group" || !node.id?.startsWith(roomPrefix)) return level
      boxes.push({ group: node, id: node.id, level })
      return level + 1
    },
    settled,
  )
  return boxes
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

const same = (a: Room, b: Room) =>
  a.width === b.width &&
  a.height === b.height &&
  Object.keys(a.points).length === Object.keys(b.points).length &&
  Object.entries(b.points).every(([name, { x, y }]) => a.points[name]?.x === x && a.points[name]?.y === y)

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
    const boxes = roomsIn(result.scene.root, layout.settled)
    if (boxes.length === 0) return { result, rooms: Object.keys(known).length === 0 ? known : {} }
    const laid = Laying.lay(result.scene, layout.fonts ?? Metrics.empty(), layout.sizes)
    let first = Infinity
    // A Video.measure whose points layout can't read yet: another room may still have to draw a target.
    let pending: Box | undefined
    const measured = new Map<string, Room>()
    for (const box of boxes) {
      const { group, id, level } = box
      const placed = laid.boxes.get(group)
      const names = Object.keys(group.measures ?? {})
      const found = laid.measurements.get(group)
      if (names.length !== (found?.size ?? 0)) {
        pending ??= box
        continue
      }
      const room: Room = {
        width: placed?.width ?? 0,
        height: placed?.height ?? 0,
        points: Object.fromEntries(Array.from(found ?? [], ([name, { local }]) => [name, local])),
      }
      const was = known[id]
      if (was === undefined || !same(was, room)) first = Math.min(first, level)
      measured.set(id, room)
    }
    if (first === Infinity) {
      if (pending !== undefined) {
        const [reason] = laid.errors
        return yield* reason === undefined
          ? treeError(`Video.measure couldn't read its points: draw what they refer to outside it`)
          : new SceneTreeError({ reason })
      }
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
