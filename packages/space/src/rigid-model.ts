import * as Schema from "effect/Schema"
import type { Mesh, Vec3 } from "@corte/core/Space"
import type { Edge, Now } from "@corte/core/Video"
import type { Placement } from "./world.ts"

// Data that can cross from the Space vocabulary to Physics. Space never loads a solver.
export type Solid =
  | { readonly kind: "box"; readonly width?: number; readonly height?: number; readonly depth?: number }
  | { readonly kind: "sphere"; readonly radius?: number }
  | { readonly kind: "cylinder"; readonly radius?: number; readonly height?: number }
  | { readonly kind: "hull"; readonly mesh: Mesh }
export type Shape = Solid | { readonly kind: "surface"; readonly mesh: Mesh }
export type Start = Pick<Placement, "position" | "rotation">
export type Colliders<S extends Shape> = (S & Start) | readonly [S & Start, ...Array<S & Start>]
export interface Push {
  readonly at: Edge
  readonly velocity?: Vec3
  readonly spin?: Vec3
}
export type Kind = "dynamic" | "fixed" | "kinematic"
export interface Options extends Start {
  readonly name?: string
  readonly kind?: Kind
  readonly placement?: (now: Now) => Start
  readonly collider?: Colliders<Shape>
  readonly friction?: number
  readonly bounce?: number
  readonly velocity?: Vec3
  readonly spin?: Vec3
  readonly pushes?: ReadonlyArray<Push>
  readonly density?: number
  readonly drag?: number
}
export class Body {
  readonly options: Options
  constructor(options: Options) {
    this.options = options
  }
}

export const isBody = Schema.is(Schema.instanceOf(Body))

// A joint as the body that holds it says it: what it lets the body do, the body it holds it to
// (`to`, or the world when left out), and where, in the body's own coordinates. Physics works out
// the other body's side from where the two are placed, at rest, and a hinge's `angle` or a slide's
// `travel` then opens it from there before the simulation starts.
export type Stops =
  | { readonly min: number; readonly max: number }
  | { readonly min?: undefined; readonly max?: undefined }
type Pinned = {
  readonly axis?: undefined
  readonly min?: undefined
  readonly max?: undefined
  readonly angle?: undefined
  readonly travel?: undefined
}
export type Hold =
  | ({ readonly kind: "hinge"; readonly axis: Vec3; readonly angle?: number; readonly travel?: undefined } & Stops)
  | ({ readonly kind: "slide"; readonly axis: Vec3; readonly travel?: number; readonly angle?: undefined } & Stops)
  | ({ readonly kind: "ball" } & Pinned)
  | ({ readonly kind: "weld" } & Pinned)
export type Joint<To = string> = Hold & { readonly to?: To; readonly anchor?: Vec3 }
export type Named = Joint & { readonly name?: string }
// What `h.joint.hinge` and its kin take: a joint of that kind, said without its kind.
export type JointOptions<K extends Hold["kind"]> =
  Extract<Named, { readonly kind: K }> extends infer J ? (J extends unknown ? Omit<J, "kind"> : never) : never
export class Linked {
  readonly joint: Named
  constructor(joint: Named) {
    this.joint = joint
  }
}
export const isLinked = Schema.is(Schema.instanceOf(Linked))
