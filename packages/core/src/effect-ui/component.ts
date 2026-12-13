import type * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import type * as Query from "effect/ui/Query"
import type * as Subscription from "effect/ui/Subscription"
import type * as Content from "./content.ts"
import type { Elements, Drawn } from "./elements.ts"

type Empty = Record<never, never>
type Tag<M> = M extends { readonly _tag: infer T extends string } ? T : never
type Queries<S, M> = {
  readonly [K in keyof S]: M[K & keyof M] extends Query.Query.Any
    ? Component.QueryMany<M[K & keyof M]>
    : S[K] extends Query.Query.Any
      ? Component.QueryOne<S[K]>
      : never
}

// Effect UI's definition.logic has the same init, update and subscription types as make.
// Reuse it to infer commands and services. Only the view needs a more specific helper,
// and its result must still describe the slots when the component is called.
declare class Finish<Name extends string, P, Model, Msg, E, L, Sl extends string, SR, Ch> {
  readonly definition: Component.Definition<Name, P, Model, Msg, E, Elements, L, never, Sl, SR, never, never, never, Ch>
  make<
    UI extends Model | Component.InitStep<Model, Msg, E, unknown> = Model,
    U extends Model | Component.Step<Model, Msg, E, unknown, L> = Model,
    UR extends { readonly [T in Tag<Msg>]: Model | Component.Step<Model, Msg, E, unknown, L> } = {
      readonly [T in Tag<Msg>]: Model
    },
    C extends Drawn<Msg, unknown> = Drawn<Msg>,
    Sub extends Subscription.Subscription<Msg, unknown> = never,
  >(
    options: Parameters<typeof this.definition.logic<UI, U, UR, Sub>>[0] & {
      readonly view: (h: Component.ViewHelper<P, Msg, Elements, L, Sl, SR, Ch> & Content.Slots<Sl>, model: Model) => C
    },
  ): unknown extends Content.Root<C>
    ? Content.Mounted<
        Name,
        P,
        View.Requirements<C> | Component.Requirements<ReturnType<typeof this.definition.logic<UI, U, UR, Sub>>>,
        Elements,
        Sl,
        Model,
        Msg,
        E,
        L
      >
    : Content.Root<C>
}
type Checked<D> =
  D extends Component.Definition<
    infer Name,
    infer P,
    infer Model,
    infer Msg,
    infer E,
    Elements,
    infer L,
    infer _Receives,
    infer Sl,
    infer SR,
    infer SV,
    infer _Rp,
    infer _K,
    infer Ch
  >
    ? [SV] extends [never]
      ? Pick<Finish<Name, P, Model, Msg, E, L, Sl, SR, Ch>, "make"> & D
      : D
    : D
// Keep the upstream definition for owners, parts and hosted logic. Forward the
// type parameters of Component.Define so reads, queries and events still infer.
export interface VideoDefine {
  <
    const Name extends string,
    Model,
    Msg,
    Props = Empty,
    Events = never,
    S = Empty,
    M = Empty,
    L = Queries<S, M>,
    const Tags extends Tag<Msg> = never,
    const Sl extends string = never,
    SR extends Component.SharedReads = Component.SharedReads,
    SO extends { readonly [name: string]: Component.Shared.Owner | Component.Any | "self" } = Empty,
    SOpt = Empty,
    SV = never,
    Rp = never,
    SA = SV,
    SK = never,
    Rc = Rp,
    Ch = Empty,
  >(
    options: Component.DefineOptions<
      Name,
      Model,
      Msg,
      Props,
      Events,
      S,
      M,
      L,
      Tags,
      Sl,
      SR,
      SO,
      SOpt,
      SV,
      Rp,
      SA,
      SK,
      Rc,
      Ch
    >,
  ): Checked<
    ReturnType<
      typeof Component.define<
        Name,
        Model,
        Msg,
        Props,
        Events,
        S,
        M,
        L,
        Elements,
        Tags,
        Sl,
        SR,
        SO,
        SOpt,
        SV,
        Rp,
        SA,
        SK,
        Rc,
        Ch
      >
    >
  >
}
// The vocabulary already implements this call. Nothing wraps the component at runtime.
export function checked(factory: Component.Define<Elements>): VideoDefine & Component.Define<Elements>
export function checked(factory: Component.Define<Elements>): unknown {
  return factory
}
