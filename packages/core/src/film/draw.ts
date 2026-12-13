import type * as Component from "effect/ui/Component"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Shape } from "../cut.ts"
import { component, type Elements } from "../effect-ui/elements.ts"
import type { SceneTreeError } from "../effect-ui/errors.ts"
import { prerender, prerenderWithSlots } from "../effect-ui/renderer.ts"
import { whole } from "./whole.ts"
import { type Provided, type Fonts, FontsProvider, Now, SizeProvider, TimeAt } from "../effect-ui/shared.ts"
import * as Metrics from "../text/metrics.ts"
import { CutProvider } from "../effect-ui/cut-provider.ts"
import * as Scene from "../scene.ts"

// How a film draws a shot: its view under everything a shot has above it, the moment, the fonts, the
// frame's size and the cut, and, for a shot that shares a value, an owner of its key.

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

/** Where a custom transition is drawn: its moment, fonts, cut, size, progress, and both shots. */
export interface TransitionAt extends ShotAt {
  readonly progress: number
  readonly outgoing: Scene.Frame
  readonly incoming: Scene.Frame
}

/** Draws a custom transition at a frame. */
export type TransitionDraw = (at: TransitionAt) => Effect.Effect<Scene.Frame, SceneTreeError>

/** Decodes what a custom transition recorded, once, and returns what draws it. */
export type TransitionDrawer = (recorded: {
  readonly props: unknown
}) => Effect.Effect<TransitionDraw, Schema.SchemaError>

/**
 * What draws a transition made with `Transition.make`: its internal view under the
 * transition's moment, fonts, size and cut, substituting `outgoing` and `incoming` slots into the
 * compiled frame.
 */
export const transitionDrawerOf = <Props, Model, Msg, Events>(
  view: View<string, { readonly progress: number; readonly props: Props }, Model, Msg, Events>,
  propsSchema: Schema.Codec<Props, unknown>,
): TransitionDrawer => {
  const decodeProps = Schema.decodeUnknownEffect(Schema.toCodecJson(propsSchema))
  const TransitionRoot = component({
    name: "Transition",
    props: Schema.Struct({
      now: Now,
      fonts: Metrics.Fonts,
      size: Scene.Viewport,
      cut: Shape,
      progress: Schema.Finite,
      props: propsSchema,
    }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      TimeAt(h, {
        props: { now: h.props.now },
        view: () =>
          FontsProvider(h, {
            props: { fonts: h.props.fonts },
            view: () =>
              SizeProvider(h, {
                props: { size: h.props.size },
                view: () =>
                  CutProvider(h, {
                    props: { cut: h.props.cut },
                    view: () => view(h, { props: { progress: h.props.progress, props: h.props.props } }),
                  }),
              }),
          }),
      }),
  })
  return (recorded) =>
    Effect.map(
      decodeProps(recorded.props),
      (props): TransitionDraw =>
        (at) =>
          prerenderWithSlots(
            TransitionRoot,
            { now: at.now, fonts: at.fonts, size: at.viewport, cut: at.cut, progress: at.progress, props },
            at.viewport,
            {
              outgoing: whole(at.viewport, { children: [at.outgoing.root] }),
              incoming: whole(at.viewport, { children: [at.incoming.root] }),
            },
          ),
    )
}

/** What a film gives every shot and overlay. */
export type Given = Provided | Component.Shared<"CutProvider">

/**
 * A view a film draws as a shot: corte's elements, reading what every shot has above it, the moment,
 * the fonts and the cut, and what its shot shares, `S`.
 *
 * @category type-level
 */
export type View<Name extends string, Props, Model, Msg, Events, S = never> = Component.Component<
  Name,
  Props,
  Model,
  Msg,
  Events,
  Given | S,
  Elements
>

/** Mountable erases the vocabulary. Keep both places a component carries it, including the
 * required `head`, so even a child widened to a host-independent Mountable can't slip through. */
export type OverlayView<Props> = Component.Mountable<Props, unknown, Given> &
  Pick<View<string, Props, never, never, unknown>, "head" | "~V">

/** A view under the film's providers, ready to take the props of each shot or overlay. */
export const drawWithProps = <Props>(view: OverlayView<Props>): ((props: Props) => Draw) => {
  const Shot = component({
    name: "Shot",
    props: Schema.Struct({ now: Now, fonts: Metrics.Fonts, size: Scene.Viewport, cut: Shape, props: view.props }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      TimeAt(h, {
        props: { now: h.props.now },
        view: () =>
          FontsProvider(h, {
            props: { fonts: h.props.fonts },
            view: () =>
              SizeProvider(h, {
                props: { size: h.props.size },
                view: () =>
                  CutProvider(h, { props: { cut: h.props.cut }, view: () => view(h, { props: h.props.props }) }),
              }),
          }),
      }),
  })
  return (props) => (at) =>
    Effect.map(
      prerender(Shot, { now: at.now, fonts: at.fonts, size: at.viewport, cut: at.cut, props }, at.viewport),
      ({ scene }) => scene,
    )
}

/**
 * What draws the shots of `view`, and, with `shares`, under an owner of that key. A layout makes one
 * when a shot starts. The view reads what every shot has, and the key's value is anything its Schema
 * decodes: `Film.shot`'s overloads check, where the view's and the key's types are known, that the
 * view reads nothing else and the program returns the key's value.
 */
export const drawerOf = <Props>(
  view: View<string, Props, unknown, unknown, unknown>,
  shares: Component.SharedKey<string, unknown> | undefined,
  schema: Schema.Codec<unknown, unknown> | undefined,
): Drawer => {
  const decodeProps = Schema.decodeUnknownEffect(Schema.toCodecJson(view.props))
  if (shares === undefined || schema === undefined) {
    const draw = drawWithProps(view)
    return (recorded) => Effect.map(decodeProps("props" in recorded ? recorded.props : {}), draw)
  }
  const Owner = component({
    name: shares.name,
    props: Schema.Struct({ value: schema }),
    model: Schema.Struct({}),
    message: Schema.Never,
    shares: { key: shares, schema, value: ({ props }) => props.value },
  }).make({ init: () => ({}), update: {} })
  const Shot = component({
    name: "Shot",
    props: Schema.Struct({
      now: Now,
      fonts: Metrics.Fonts,
      size: Scene.Viewport,
      cut: Shape,
      props: view.props,
      value: schema,
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      TimeAt(h, {
        props: { now: h.props.now },
        view: () =>
          FontsProvider(h, {
            props: { fonts: h.props.fonts },
            view: () =>
              SizeProvider(h, {
                props: { size: h.props.size },
                view: () =>
                  CutProvider(h, {
                    props: { cut: h.props.cut },
                    view: () =>
                      Owner(h, { props: { value: h.props.value }, view: () => view(h, { props: h.props.props }) }),
                  }),
              }),
          }),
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
          prerender(Shot, { now: at.now, fonts: at.fonts, size: at.viewport, cut: at.cut, props, value }, at.viewport),
          ({ scene }) => scene,
        )
      return draw
    })
}
