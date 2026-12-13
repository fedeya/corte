import type * as Effect from "effect/Effect"
import type * as View from "effect/ui/View"
import type * as Pixels from "../pixels.ts"
import { Bindings } from "../pixels/sources.ts"
import type { InspectWorld } from "../space/inspection.ts"
import type * as Space from "../space.ts"
import type { Drawing } from "./compiler/inputs.ts"
import type { VisibleNode } from "./compiler/tree.ts"
import type { ShutterOptions } from "./samples.ts"
import type { NonText } from "./elements.ts"
import type { SceneTreeError } from "./errors.ts"

export const name = "space"
// These provider names are also used to attribute outlet content to its original view.
export const painterNames = { view: "SurfaceDrawings", space: "PaintedSpace" } as const
export const content = Symbol.for("corte/Space/content")
export const owner = Symbol.for("corte/Space/owner")
export declare const entryType: unique symbol

// Video accepts one complete world. Its clock and shared requirements survive the
// handoff, while the vocabulary that built it decides what its children mean.
export interface Picture<R, Clock extends boolean> {
  readonly [entryType]: { readonly kind: "world"; readonly requirements: R; readonly clock: Clock }
  readonly [owner]: WorldBindings
  readonly [content]: NonText<unknown, unknown>
}

type Shot = Space.World<string, string> | Space.Exposures<string, string>
type Root = (
  input: NonText<unknown, unknown>,
  key: string,
  exposure: typeof ShutterOptions.Type | undefined,
) => View.Node<unknown, unknown>
export interface CompiledWorld {
  readonly params: Shot
  readonly inspect: InspectWorld
  readonly inputs: ReadonlyArray<unknown>
}
type Compile = (
  drawing: Drawing,
  node: VisibleNode,
  at: string,
  view: string,
) => Effect.Effect<CompiledWorld, SceneTreeError>

// The compiler travels with its source. Mounting a video or importing Video alone
// needs neither a global vocabulary registry nor the spatial component builders.
export class WorldBindings extends Bindings {
  readonly source: Pixels.Source<Shot>
  readonly root: Root
  readonly compile: Compile
  constructor(source: Pixels.Source<Shot>, root: Root, compile: Compile) {
    super([source])
    this.source = source
    this.root = root
    this.compile = compile
  }
}
