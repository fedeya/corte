import type * as Deform from "../deform.ts"
import { definition, type Registered } from "../internal/deformation.ts"
import * as Result from "effect/Result"
import * as Repetition from "./instances.ts"
import type * as Copies from "../internal/instances.ts"
import type { Capture } from "../internal/space-instances.ts"
import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Record from "effect/Record"
import * as Predicate from "effect/Predicate"
import type * as Schema from "effect/Schema"
import type * as Space from "../space.ts"
import { isFontFile, type FontFile } from "../internal/fonts.ts"
import type * as Pixels from "../pixels.ts"
import * as Sources from "../internal/sources.ts"
import type { NonText } from "./elements.ts"
import type { ViewReads } from "./vocabulary.ts"
import { stateless } from "./stateless.ts"
import type * as Types from "effect/Types"

export const name = "space"
type Empty = Record<never, never>
export type Role = "texture" | "normalMap"
export interface Catalog {
  readonly name: string
  readonly meshes: string
  readonly fields: Deform.Call
  readonly planes: string
  readonly textures: string
  readonly normals: string
  readonly panoramas: string
  readonly inputs: Readonly<Record<string, Role>>
}

// A component with no named dependencies can be placed in any catalog.
export interface Basic {
  readonly name: "corte/Space"
  readonly meshes: never
  readonly fields: never
  readonly planes: never
  readonly textures: never
  readonly normals: never
  readonly panoramas: never
  readonly inputs: Empty
}
type Keys<I, K> = string extends keyof I ? string : { [P in keyof I]: I[P] extends K ? P : never }[keyof I] & string
type Paint<T extends Catalog> = Space.Material & {
  readonly color?: string
  readonly texture?: T["textures"] | Keys<T["inputs"], "texture">
  readonly normalMap?: T["normals"] | Keys<T["inputs"], "normalMap">
}
type Environment<T extends Catalog> = Omit<Space.World<T["meshes"], T["panoramas"]>, "camera" | "things" | "lights">
type Kind = "node" | "world"
type Binding = Pixels.Source<Space.World<string, string> | Space.Exposures<string, string>> & {
  readonly portable?: boolean
  readonly capture: Capture
}
// A spatial call gets its world when the UI tree is captured, after its children
// have been evaluated. Keep its catalog available to take the same snapshot as .with.
export class WorldBindings extends Sources.Bindings {
  readonly source: Binding
  constructor(source: Binding) {
    super([source])
    this.source = source
  }
}

export const content = Symbol.for("corte/Space/content")
export const owner = Symbol.for("corte/Space/owner")
declare const type: unique symbol

// Effect UI's Child carries Msg and R, but loses the vocabulary and root kind. Keep these
// until the parent unwraps the child. In particular a world isn't a drawing in a 2D group.
export class Entry<T extends Catalog, K extends Kind, R = never, Clock extends boolean = never> {
  declare readonly [type]: {
    readonly catalog: Types.Invariant<T>
    readonly kind: K
    readonly requirements: R
    readonly clock: Clock
  }
  readonly [owner]: Binding
  readonly [content]: NonText<unknown, unknown>
  constructor(binding: Binding, drawn: NonText<unknown, unknown>) {
    this[owner] = binding
    this[content] = drawn
  }
}
export type Node<T extends Catalog, R, Clock extends boolean> =
  | Entry<T, "node", R, Clock>
  | Entry<Basic, "node", R, Clock>
type Part<T extends Catalog> = Node<T, unknown, boolean> | null | false | undefined
type Root<T extends Catalog> = Entry<T, Kind, unknown, boolean> | Entry<Basic, "node", unknown, boolean>
type Input<T extends Catalog> = Part<T> | ReadonlyArray<Part<T>>
type Children<T extends Catalog> = ReadonlyArray<Input<T>>
type Needs<X> =
  X extends ReadonlyArray<infer Y> ? Needs<Y> : X extends Entry<infer _T, infer _K, infer R, boolean> ? R : never
type KindOf<X> = X extends Entry<infer _T, infer K, unknown, boolean> ? K : never
type SlotNeeds<X> = X extends unknown ? Needs<X[keyof X]> : never
// An optional time reader can move during an exposure without requiring a clock.
// Static children contribute never, so one timed sibling suffices for the whole world.
type ReadsTime<SR> =
  Component.Shared<"TimeProvider"> extends Component.Shared.Of<Component.SharedOwner<SR[keyof SR]>> ? true : never
type ClockOf<X> =
  X extends ReadonlyArray<infer Y>
    ? ClockOf<Y>
    : X extends Entry<infer _T, infer _K, unknown, infer Clock>
      ? boolean extends Clock
        ? never
        : Clock
      : never
type ViewClock<C, SR, X> = ClockOf<C> | ReadsTime<SR> | (X extends unknown ? ClockOf<X[keyof X]> : never)
type Names<X> = X extends unknown ? keyof X : never
export type Inputs = Readonly<Record<string, Role>> | "dynamic"
export type InputMap<I extends Inputs> = I extends "dynamic" ? Readonly<Record<string, Role>> : I
export type Checked<I extends Inputs> = [I] extends [string]
  ? I
  : string extends keyof I
    ? never
    : I & Record<Exclude<Names<I>, keyof I & string>, never>

interface Placement {
  key(key: string): this
  position(value: Space.Vec3): this
  rotation(degrees: Space.Vec3): this
  scale(value: number | Space.Vec3): this
  target(world: Space.Vec3): this
  up(value: Space.Vec3): this
  placement(value: Space.Placement): this
}
interface Solid<T extends Catalog, Grid = never> extends Placement {
  /** Move this copy from its rest shape before its animation and placement. */
  deform(value: T["fields"] | Grid): this
  material(value: Paint<T>): this
  shadow(casts: boolean): this
}
type ShapeOf<K extends Space.Shape["kind"]> = Extract<Space.Shape, { readonly kind: K }>
type Geometry<S> = S extends Space.Shape ? Omit<S, "kind"> & { readonly kind?: never } : never
interface Figure<T extends Catalog, K extends Space.Shape["kind"]> extends Solid<
  T,
  K extends "plane" ? Deform.Grid : never
> {
  geometry(value: Geometry<ShapeOf<K>>): this & Entry<T, "node">
}
type Simple<T extends Catalog, K extends Space.Shape["kind"]> = Figure<T, K> & Entry<T, "node">
interface Lettering<T extends Catalog> extends Solid<T> {
  /** Extrude the face in ems. Depth defaults to 0.2, spacing to zero. */
  geometry(value: Omit<ShapeOf<"text">, "kind" | "font" | "text"> & { readonly font: FontFile }): Words<T>
}
interface Words<T extends Catalog> extends Solid<T> {
  children(text: string): Entry<T, "node"> & Solid<T>
}
interface Model<T extends Catalog, K extends T["meshes"]>
  extends Entry<T, "node">, Solid<T, [K] extends [T["planes"]] ? Deform.Grid : never> {
  materials(values: Readonly<Record<string, Paint<T>>>): this
  animation(play: NonNullable<Space.Thing["animation"]>): this
}
interface Group<T extends Catalog, R = never, Clock extends boolean = never>
  extends Entry<T, "node", R, Clock>, Placement {
  children<const C extends Children<T>>(...xs: C): Group<T, R | Needs<C[number]>, Clock | ClockOf<C[number]>>
}
// Copies share the children's clock and requirements. Like a light, the batch
// becomes a spatial part only once its required field has been supplied.
type Repeated<
  T extends Catalog,
  R = never,
  Clock extends boolean = never,
  K extends string | undefined = undefined,
  Placed extends boolean = false,
> = Placement & {
  /** Place one copy of the selected drawing per row, in order. */
  placements<const A extends ReadonlyArray<Space.Instance<Exclude<K, undefined>>>>(
    rows: Copies.Rows<Space.Instance<Exclude<K, undefined>>, A>,
  ): Repeated<T, R, Clock, K, true>
} & Copies.Stage<
    K,
    Placed,
    {
      children<const C extends readonly [Input<T>, ...Array<Input<T>>]>(
        ...children: C
      ): Repeated<T, R | Needs<C[number]>, Clock | ClockOf<C[number]>, never, Placed>
    },
    {
      /** Give each alternative a name. Select one with variant on each row. */
      variants<const X extends Readonly<Record<string, Input<T>>>>(
        templates: Copies.Choices<X>,
      ): Repeated<T, R | Needs<X[keyof X]>, Clock | ClockOf<X[keyof X]>, keyof X & string, false>
    },
    Entry<T, "node", R, Clock>
  >

interface World<T extends Catalog, R = never, Clock extends boolean = never> extends Entry<T, "world", R, Clock> {
  camera(value: Space.Camera): this
  environment(value: Environment<T>): this
  children<const C extends Children<T>>(...xs: C): World<T, R | Needs<C[number]>, Clock | ClockOf<C[number]>>
}
type Target =
  | { readonly local: Space.Vec3; readonly world?: never }
  | { readonly world: Space.Vec3; readonly local?: never }
type Point = Omit<typeof Space.PointLight.Type, "kind" | "position">
type Spot = Omit<typeof Space.SpotLight.Type, "kind" | "position" | "target">
// A light becomes a child when all its properties are set, in either order.
type Light<T extends Catalog, F, Missing extends keyof F = keyof F> = { key(value: string): Light<T, F, Missing> } & {
  readonly [K in keyof F]: (value: F[K]) => Light<T, F, Exclude<Missing, K>>
} & ([Missing] extends [never] ? Entry<T, "node"> : unknown)

interface Tags<T extends Catalog> {
  readonly group: Omit<Group<T>, never> & {
    <const C extends Children<T>>(...xs: C): Group<T, Needs<C[number]>, ClockOf<C[number]>>
  }
  /** Repeat the same parts at every placement, with a single evaluation per sample. */
  readonly instances: Repeated<T>
  readonly box: Simple<T, "box">
  readonly sphere: Simple<T, "sphere">
  readonly cylinder: Simple<T, "cylinder">
  readonly plane: Simple<T, "plane">
  readonly extrude: Figure<T, "extrude">
  readonly lathe: Figure<T, "lathe">
  readonly tube: Figure<T, "tube">
  readonly sweep: Figure<T, "sweep">
  readonly text: Lettering<T>
  readonly mesh: <K extends T["meshes"]>(name: K) => Model<T, K>
  readonly pointLight: Light<T, { position: Space.Vec3; style: Point }>
  readonly spotLight: Light<T, { position: Space.Vec3; target: Target; style: Spot }>
  readonly world: { camera(value: Space.Camera): World<T> }
}

interface Elements<T extends Catalog> extends View.Elements {
  readonly Tags: Tags<T>
  readonly Host: never
}

export type Helper<
  T extends Catalog,
  P = unknown,
  SR extends ViewReads = Empty,
  S extends string = never,
> = View.HelperBase<never, P> &
  Tags<T> &
  Component.SharedHelpers<SR> & { readonly slots: { readonly [K in S]: Entry<T, "node"> } }

type Options<T extends Catalog, P, SR extends ViewReads, Sl extends string, C> = {
  readonly name: string
  readonly props?: Schema.Codec<P, unknown>
  readonly reads?: SR
  readonly slots?: ReadonlyArray<Sl>
  readonly view: (h: Helper<T, NoInfer<P>, NoInfer<SR>, NoInfer<Sl>>) => C
} & (Empty extends NoInfer<P> ? unknown : { readonly props: Schema.Codec<P, unknown> }) &
  (Empty extends NoInfer<SR> ? unknown : { readonly reads: SR }) &
  ([NoInfer<Sl>] extends [never] ? unknown : { readonly slots: ReadonlyArray<Sl> })

type Args<P, Sl extends string, X> = { readonly key?: string } & (0 extends 1 & P ? { readonly props: P } : Empty) &
  (Empty extends P ? { readonly props?: P } : { readonly props: P }) &
  ([Sl] extends [never] ? { readonly slots?: never } : { readonly slots?: X & Record<Exclude<Names<X>, Sl>, never> })

export interface Library<T extends Catalog> extends Tags<T> {
  /** A pure spatial component. Its root determines whether it belongs in a group or on h.space. */
  view<P = Empty, const SR extends ViewReads = Empty, const Sl extends string = never, C extends Root<T> = Root<T>>(
    this: void,
    options: Options<T, P, SR, Sl, C>,
  ): <Msg, const X extends Partial<Record<Sl, Input<T>>> = Empty>(
    h: View.HelperBase<Msg, unknown>,
    args: Args<P, Sl, X>,
  ) => Entry<T, KindOf<C>, Needs<C> | Component.SharedRequirements<SR> | SlotNeeds<X>, ViewClock<C, SR, X>>
}

const unwrap = <T extends Catalog>(binding: Binding, value: Root<T>) => {
  if (value[owner] !== binding && !value[owner].portable) {
    throw new Error(
      `Use a component of "${binding.name}" here, received one from a different Space catalog ("${value[owner].name}")`,
    )
  }
  return value[content]
}
const fields = (previous: unknown, next: object) => ({
  ...(typeof previous === "object" && previous !== null ? previous : {}),
  ...next,
})

export const catalog = <T extends Catalog>(
  binding: Binding,
  names: ReadonlyArray<string>,
  programs: ReadonlyArray<Registered> = [],
): Library<T> => {
  const part = (item: Part<T>) => item && unwrap(binding, item)
  const input = (x: Input<T>) => (!x || content in x ? part(x) : x.map(part))
  const children = (xs: Children<T>) => xs.map(input)

  class Element<K extends Kind> extends View.ElementBuilder<never> {
    declare readonly [type]: Entry<T, K>[typeof type]
    get [owner]() {
      return binding
    }
    get [content]() {
      return this
    }
  }
  class Placed extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    rotation(value: Space.Vec3) {
      return this.prop("rotation", value)
    }
    scale(value: number | Space.Vec3) {
      return this.prop("scale", value)
    }
    target(value: Space.Vec3) {
      return this.prop("target", value)
    }
    up(value: Space.Vec3) {
      return this.prop("up", value)
    }
    placement(value: Space.Placement) {
      let next = this
      for (const key of ["position", "rotation", "scale", "target", "up"] as const) {
        if (value[key] !== undefined) next = next.prop(key, value[key])
      }
      return next
    }
  }
  class Surface extends Placed {
    deform(value: Deform.Call | Deform.Grid) {
      if (!(definition in value)) return this.prop("deformationError", undefined).prop("deformation", value)
      const owner = value[definition]
      const matches = programs.filter((f) => f.name === owner.name)
      if (matches.length !== 1 || matches[0]?.[definition] !== owner) {
        return this.prop("deformationError", "Declare the same field once in Space.make fields: " + owner.name)
      }
      const encoded = owner.encode(value.params)
      if (Result.isFailure(encoded)) return this.prop("deformationError", owner.name + ": " + encoded.failure.message)
      return this.prop("deformationError", undefined).prop("deformation", { name: owner.name, params: encoded.success })
    }
    material(value: Paint<T>) {
      return this.prop("material", fields(this.elementProps["material"], value))
    }
    shadow(casts: boolean) {
      return this.prop("shadow", casts)
    }
  }
  class Mesh extends Surface {
    declare readonly "~With"?: Mesh
    children(name: T["meshes"]): Mesh {
      return models.get(name) ?? this.prop("mesh", name)
    }
    materials(values: Readonly<Record<string, Paint<T>>>) {
      const previous = this.elementProps["materials"]
      return this.prop("materials", Predicate.isObject(previous) ? Record.union(previous, values, fields) : values)
    }
    animation(play: NonNullable<Space.Thing["animation"]>) {
      return this.prop("animation", play)
    }
  }
  class Primitive extends Surface {
    geometry(value: object) {
      const previous = this.elementProps["mesh"]
      const kind = Predicate.hasProperty(previous, "kind") ? previous.kind : undefined
      return this.prop("mesh", { ...value, kind })
    }
  }
  class Text extends Surface {
    geometry({
      font,
      depth,
      spacing,
    }: {
      readonly font: FontFile
      readonly depth?: number
      readonly spacing?: number
    }) {
      if (!isFontFile(font)) return this.prop("fontError", "Give h.text a font from Assets.font or GoogleFonts")
      return this.prop("mesh", {
        kind: "text",
        font: font.name,
        ...(depth === undefined ? {} : { depth }),
        ...(spacing === undefined ? {} : { spacing }),
      }).prop("corte/bindings", new Sources.Bindings([font]))
    }
    children(text: string) {
      return View.withContent(this, [text])
    }
  }
  class Cluster extends Placed {
    declare readonly "~With"?: Cluster
    children<const C extends Children<T>>(...xs: C): this {
      return View.withContent(this, children(xs))
    }
  }
  class Instances extends Placed {
    declare readonly "~With"?: Instances
    override key(key: string) {
      return super.key(key).prop("batchKey", key)
    }
  }
  class PointLight extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    style(value: Point) {
      return this.props(value)
    }
  }
  class SpotLight extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    target(value: Target) {
      return this.prop("point", value)
    }
    style(value: Spot) {
      return this.props(value)
    }
  }
  class WorldRoot extends Element<"world"> {
    camera(value: Space.Camera) {
      return this.prop("camera", value)
    }
    environment(value: Environment<T>) {
      return this.prop("environment", fields(this.elementProps["environment"], value))
    }
    children<const C extends Children<T>>(...xs: C) {
      return View.withContent(this, children(xs))
    }
  }
  // Builders are immutable. Start every use of a catalog mesh from the same
  // unplaced element, including uses in different components and frames.
  const mesh = new Mesh("space-mesh")
  const models = new Map(names.map((name) => [name, mesh.prop("mesh", name)]))
  const shape = (kind: Exclude<Space.Shape["kind"], "text">) => new Primitive("space-mesh").prop("mesh", { kind })
  const tags = {
    box: shape("box"),
    plane: shape("plane"),
    sphere: shape("sphere"),
    cylinder: shape("cylinder"),
    lathe: shape("lathe"),
    extrude: shape("extrude"),
    tube: shape("tube"),
    sweep: shape("sweep"),
    text: new Text("space-text"),
    group: View.shorthand(new Cluster("space-group")),
    instances: Repetition.builder<Input<T>, Instances>(new Instances("instances").forward(Repetition.finish), input),
    mesh: View.shorthand(mesh),
    pointLight: new PointLight("space-point"),
    spotLight: new SpotLight("space-spot"),
    world: new WorldRoot("space-world"),
  } satisfies Tags<T>
  const component = Component.withElements<Elements<T>>({ name, tags, textParents: ["space-text"] })
  return {
    ...tags,
    view: <P, SR extends ViewReads, Sl extends string, C extends Root<T>>(options: Options<T, P, SR, Sl, C>) => {
      const mount = stateless(component, {
        ...options,
        view: (h: Component.ViewHelper<P, never, Elements<T>, Empty, string, SR>) => {
          const slots = slotEntries<Sl, T>(options.slots ?? [], h.slots, binding)
          return unwrap<T>(binding, options.view(Object.assign(h, { slots })))
        },
      })
      return <Msg, const X extends Partial<Record<Sl, Input<T>>>>(
        h: View.HelperBase<Msg, unknown>,
        args: Args<P, Sl, X>,
      ) => {
        const slots: Record<string, View.Input<unknown, unknown>> = args.slots === undefined
          ? {}
          : Record.map(args.slots, input)
        return new Entry<T, KindOf<C>, Needs<C> | Component.SharedRequirements<SR> | SlotNeeds<X>, ViewClock<C, SR, X>>(
          binding,
          mount(h, Object.assign({}, args, { slots, fallback: undefined })),
        )
      }
    },
  }
}

function slotEntries<S extends string, T extends Catalog>(
  names: ReadonlyArray<S>,
  outlets: Readonly<Record<string, View.Outlet>> | undefined,
  binding: Binding,
): Record<S, Entry<T, "node">>
function slotEntries<T extends Catalog>(
  names: ReadonlyArray<string>,
  outlets: Readonly<Record<string, View.Outlet>> | undefined,
  binding: Binding,
) {
  return Record.fromIterableWith(names, (key) => {
    const outlet = outlets?.[key]
    if (outlet === undefined) throw new Error(`Missing outlet for Space slot "${key}"`)
    return [key, new Entry<T, "node">(binding, outlet)]
  })
}
