import type { Placement } from "./world.ts"
import { type Plane, placedPlane, roles } from "./engine/pass.ts"
import * as Schema from "effect/Schema"
import type { Helper } from "./vocabulary.ts"

type Lens = Parameters<Helper["world"]["camera"]>[0]

export const Layer = Schema.TaggedStruct("SpaceLayer", { name: Schema.NonEmptyString })
export const isLayer = Schema.is(Layer)
export type Layer = typeof Layer.Type
export const layer = (name: string): Layer => ({ _tag: "SpaceLayer", name })

type PlaneInput =
  | (Plane & { readonly placements?: never })
  | { readonly placements: ReadonlyArray<Placement>; readonly point?: never; readonly normal?: never }
type Options = {
  /** Layers this view leaves out, `Space.layer`s: a monitor that would show itself. */
  readonly exclude?: ReadonlyArray<Layer>
} & (
  | {
      /** Another camera to see the world from, as `h.world.camera` takes one: the world's when left out. */
      readonly camera?: Lens
      /** A plane, `{ point, normal }` or `{ placements }`; the view keeps what's on its normal's side. */
      readonly clip?: PlaneInput
      /** The world's camera reflected across a plane: not with `camera` or `clip`. */
      readonly mirror?: never
    }
  | {
      /** Not with `mirror`: a mirror sees from the world's camera, reflected. */
      readonly camera?: never
      /** Not with `mirror`, which keeps the camera's side of its plane. */
      readonly clip?: never
      /**
       * The world's camera reflected across a plane: `"surface"`, the plane of the reader itself,
       * a flat `h.plane`, or a plane in the world, `{ point, normal }`, or one that moves with a
       * part, `{ placements }`, outermost first.
       */
      readonly mirror: PlaneInput | "surface"
    }
)
const plane = (value: PlaneInput): Plane => (value.placements ? placedPlane(value.placements) : value)
export type Role = (typeof roles)[keyof typeof roles]
interface View {
  readonly name: string
  readonly camera?: Lens
  readonly exclude: ReadonlyArray<string>
  readonly mirror?: Plane | "surface"
  readonly clip?: Plane
}

export class Output<R extends Role = Role> {
  declare private readonly brand: R
  readonly pass: View
  readonly channel: keyof typeof roles
  readonly role: R
  readonly layer: string | undefined
  constructor(pass: View, channel: keyof typeof roles, role: R, layer?: string) {
    this.pass = pass
    this.channel = channel
    this.role = role
    this.layer = layer
  }
}
export const isOutput = Schema.is(Schema.instanceOf(Output))
export const label = (output: Output) =>
  output.pass.name + "." + output.channel + (output.layer === undefined ? "" : "(" + output.layer + ")")
export const make = (name: string, options: Options = {}) => {
  const pass: View = {
    name,
    exclude: (options.exclude ?? []).map((l) => l.name),
    ...(options.camera ? { camera: options.camera } : {}),
    ...(options.clip ? { clip: plane(options.clip) } : {}),
    ...(options.mirror ? { mirror: options.mirror === "surface" ? "surface" : plane(options.mirror) } : {}),
  }
  return {
    color: new Output(pass, "color", roles.color),
    normal: new Output(pass, "normal", roles.normal),
    depth: new Output(pass, "depth", roles.depth),
    mask: (selection: Layer) => new Output(pass, "mask", roles.mask, selection.name),
  }
}
