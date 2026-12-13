import type * as Component from "effect/ui/Component"
import type * as AsyncResult from "effect/reactivity/AsyncResult"
import type { DrawnInput } from "./elements.ts"
import type * as View from "effect/ui/View"

// Effect UI carries requirements across builders, child components and
// View.toNode. A span requires a label parent and a mask requires a group.
// The parent meets that requirement, leaving time, fonts and services alone.
declare const parent: unique symbol
export interface InLabel {
  readonly [parent]: "label"
}
export interface InGroup {
  readonly [parent]: "group"
}
export interface Metrics {
  readonly [parent]: "unmeasured"
}
export type Span = InLabel | Metrics
export type Drawing = object & { readonly [parent]?: never }
export type GroupItem = object & { readonly [parent]?: "group" }

type Text = string | View.Text | View.Outlet | false | null | undefined
export type Words = Text | ReadonlyArray<Text>
type NotInline<T> = T extends Text
  ? never
  : T extends ReadonlyArray<infer C>
    ? NotInline<C>
    : Extract<View.Requirements<T>, Span> extends never
      ? T
      : never

export type Inline<C, K = "inline"> = [NotInline<C>] extends [never]
  ? K extends "measured"
    ? Extract<View.Requirements<C>, Metrics> extends never
      ? unknown
      : { readonly "a measured label takes spans without font, fontSize or box": never }
    : unknown
  : { readonly "a label takes text and spans": never }

type Position<C> = C extends unknown ? (Extract<View.Requirements<C>, Span> extends never ? "drawing" : "span") : never
export type Root<C> = ["drawing" | "span"] extends [Position<C>]
  ? { readonly "a view must consistently return spans or drawings": never }
  : unknown

type Place = "inline" | "measured" | "words" | "drawing" | "group"
export type LabelKind<B> = B extends { readonly laid: true } ? "measured" : "inline"

// The view places a named outlet in a label or span. Its caller supplies
// content for that position. A drawing slot is the default.
declare const slot: unique symbol
type Slot<Name extends string, Kind extends Place> = { readonly [slot]: Name; readonly accepts: Kind }
export type Placed<C, K extends Place> =
  C extends ReadonlyArray<infer A>
    ? Placed<A, K>
    : C extends View.Outlet
      ? string extends C["name"]
        ? never
        : Slot<C["name"], K>
      : never
export type Slots<Sl extends string> = [Sl] extends [never]
  ? Empty
  : { readonly slots: { readonly [K in Sl]: View.Outlet & { readonly name: K } } }
type AnySlot = Slot<string, Place>
export type Laid<R> = R extends Slot<infer K, "inline"> ? Slot<K, "measured"> : R
export type Drawings<C, Allowed> =
  | Exclude<View.Requirements<C>, InGroup>
  | Placed<C, InGroup extends Allowed ? "group" : "drawing">
type KindOf<R, K> =
  Extract<R, AnySlot & { readonly [slot]: K }> extends never
    ? "drawing"
    : Extract<R, AnySlot & { readonly [slot]: K }>["accepts"]
// A slot used in different branches must fit every place it can appear.
type Supply<Msg, V, K> = ("drawing" extends K ? ([V] extends [DrawnInput<Msg, Drawing>] ? unknown : never) : unknown) &
  ("group" extends K ? ([V] extends [DrawnInput<Msg, GroupItem>] ? unknown : never) : unknown) &
  ("words" extends K ? ([V] extends [Words] ? unknown : never) : unknown) &
  ("measured" extends K ? Inline<V, "measured"> : "inline" extends K ? Inline<V> : unknown)
type Inputs<Msg, Sl, R, S> = {
  readonly [K in keyof S]: K extends Sl
    ? S[K] extends View.Input<Msg, unknown>
      ? Supply<Msg, S[K], KindOf<R, K>>
      : never
    : never
}
type SlotNeeds<R, S> = S extends unknown
  ? { [K in keyof S]-?: Exclude<View.Requirements<S[K]>, Span | InGroup> | Placed<S[K], KindOf<R, K>> }[keyof S]
  : never

type Empty = Record<never, never>
// A fallback is another possible root. Keep it separate so a drawing
// with an inline fallback cannot pose as a span, or the other way around.
type MountedChild<Msg, R, F> =
  | View.Child<Msg, R>
  | ([F] extends [never] ? never : View.Child<Msg, View.Requirements<F>>)

export type Mounted<
  Name extends string,
  Props,
  R,
  V extends View.Elements,
  Sl extends string,
  Model = Empty,
  Message = never,
  Events = never,
  L = Empty,
> = string extends Sl
  ? Component.Component<Name, Props, Model, Message, Events, R, V, L, Sl>
  : Component.Members<Name, Props, Model, Message, Events, Exclude<R, AnySlot>, V, L, Sl> &
      (<Msg, F extends View.Content<NoInfer<Msg>, unknown> = never, const SC extends object = never>(
        h: View.HelperBase<Msg, unknown>,
        options: View.Child.Options<Props, Events, NoInfer<Msg>> & {
          readonly fallback?: ((result: AsyncResult.Failure<never, unknown>) => F) | undefined
          readonly slots?: [Sl] extends [never] ? never : SC & NoInfer<Inputs<Msg, Sl, R, SC>>
        },
      ) => MountedChild<Msg, Exclude<R, AnySlot> | SlotNeeds<R, SC>, F>)
