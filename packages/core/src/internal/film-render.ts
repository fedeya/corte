import type * as Component from "effect/ui/Component"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Cut, Shape } from "../cut.ts"
import { component } from "../effect-ui/elements.ts"
import { prerender, type SceneTreeError } from "../effect-ui/renderer.ts"
import type { Fonts, Now } from "../effect-ui/shared.ts"
import type { View } from "../film.ts"
import type * as Scene from "../scene.ts"

// How a film draws a shot: its view under everything a shot has above it, the moment, the fonts and
// the cut, and, for a shot that shares a value, an owner of its key.

/** Where a shot is drawn: the frame's moment in the shot, the fonts, the film's cut and its size. */
export interface ShotAt {
  readonly now: Now
  readonly fonts: Fonts
  readonly cut: Shape
  readonly viewport: Scene.Viewport
}

/** Draws a shot at a frame. */
export type Draw = (at: ShotAt) => Effect.Effect<Scene.Frame, SceneTreeError>

/** Decodes what a shot recorded, once, and returns what draws it. */
export type Drawer = (
  recorded: { readonly props: unknown } | { readonly value: unknown },
) => Effect.Effect<Draw, Schema.SchemaError>

/** Shares the film's cut with everything below it. */
const CutProvider = component({
  name: "CutProvider",
  props: Schema.Struct({ cut: Shape }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Cut, schema: Shape, value: ({ props }) => props.cut },
}).make({ init: () => ({}), update: {} })

/**
 * What draws the shots of `view`, and, with `shares`, under an owner of that key. A layout makes one
 * when a shot starts, where the view's and the key's types are known.
 */
export const drawerOf = <Props, A>(
  view: View<string, Props, unknown, unknown, unknown, Component.Shared<string>>,
  shares: Component.SharedKey<string, A> | undefined,
  schema: Schema.Codec<A, unknown> | undefined,
): Drawer => {
  const decodeProps = Schema.decodeUnknownEffect(Schema.toCodecJson(view.props))
  if (shares === undefined || schema === undefined) {
    const Shot = component({
      name: "Shot",
      props: Schema.Struct({ cut: Shape, props: view.props }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) => CutProvider(h, { props: { cut: h.props.cut }, view: () => view(h, { props: h.props.props }) }),
    })
    return (recorded) =>
      Effect.map(
        decodeProps("props" in recorded ? recorded.props : {}),
        (props) => (at) =>
          Effect.map(
            ownedAbove(prerender(Shot, { cut: at.cut, props }, at.viewport, { now: at.now, fonts: at.fonts })),
            ({ scene }) => scene,
          ),
      )
  }
  const Owner = component({
    name: shares.name,
    props: Schema.Struct({ value: schema }),
    model: Schema.Struct({}),
    message: Schema.Never,
    shares: { key: shares, schema, value: ({ props }) => props.value },
  }).make({ init: () => ({}), update: {}, parts: (p) => ({ value: p.props.value }) })
  const Shot = component({
    name: "Shot",
    props: Schema.Struct({ cut: Shape, props: view.props, value: schema }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      CutProvider(h, {
        props: { cut: h.props.cut },
        view: () => Owner(h, { props: { value: h.props.value }, view: () => view(h, { props: h.props.props }) }),
      }),
  })
  const decodeValue = Schema.decodeUnknownEffect(Schema.toCodecJson(schema))
  return (recorded) =>
    Effect.gen(function* () {
      // A view under a shared value takes no props: its Schema's are what `{}` decodes to.
      const props = yield* decodeProps({})
      const value = yield* decodeValue("value" in recorded ? recorded.value : undefined)
      const draw: Draw = (at) =>
        Effect.map(
          ownedAbove(prerender(Shot, { cut: at.cut, props, value }, at.viewport, { now: at.now, fonts: at.fonts })),
          ({ scene }) => scene,
        )
      return draw
    })
}

// Every key a shot's view reads has its owner above it: the moment and the fonts from the frame, the
// cut and the shot's key from `drawerOf`. `Film.shot`'s overloads check, where the view's and the
// key's types are known, that it reads nothing else. Effect UI can't see an owner discharge a key
// whose name is a type parameter, as here, so what's left of `R` names keys that are owned.
const ownedAbove = <A, E, R>(drawn: Effect.Effect<A, E, R>): Effect.Effect<A, E> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  drawn as Effect.Effect<A, E>
