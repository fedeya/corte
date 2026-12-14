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
