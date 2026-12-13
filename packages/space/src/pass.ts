import type { Placement } from "@corte/core/Space"
import { type Plane, placedPlane } from "@corte/core/internal/space-engine"
import * as Schema from "effect/Schema"
import type { Helper } from "./vocabulary.ts"

type Lens = Parameters<Helper["world"]["camera"]>[0]

const Layer = Schema.TaggedStruct("SpaceLayer", { name: Schema.NonEmptyString })
type Layer = typeof Layer.Type
export const layer = (name: string): Layer => ({ _tag: "SpaceLayer", name })

type PlaneInput =
  | (Plane & { readonly placements?: never })
  | { readonly placements: ReadonlyArray<Placement>; readonly point?: never; readonly normal?: never }
type Options = { readonly exclude?: ReadonlyArray<Layer> } & (
  | { readonly camera?: Lens; readonly clip?: PlaneInput; readonly mirror?: never }
  | { readonly camera?: never; readonly clip?: never; readonly mirror: PlaneInput | "surface" }
)
const plane = (value: PlaneInput): Plane =>
  value.placements ? placedPlane(value.placements) : value
const roles = { color: "passColor", depth: "passDepth", normal: "passNormal", mask: "passMask" } as const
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
