// The secret path under the site: how far the reader went down it, shared by every part of the
// site that changes with it.
//
// Four pokes, found in any order: the top bar's Clac knocked three times (logo), Clac on the home's
// stage poked three times (hero), the moth on the cartoon caught (moth), the footer's seal knocked
// three times (seal). Each one found leaves Clac a little more loose on the site (`effects`), and
// all four stack; the site cut and spliced back again (`spliced`) is clean, and signed. Every poke
// works every time: one done again brings its effect back for the visit, even on a spliced site
// (`woken`).

import { Context, Effect, Layer, Option, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Atom, AtomRegistry } from "effect/reactivity"
import { Mount, UiAtom } from "effect/ui"

export const Poke = Schema.Literals(["logo", "hero", "moth", "seal"])
export type Poke = typeof Poke.Type

/**
 * The hole the moth burned in the home's film: its middle as fractions of the screen, its radius as
 * a fraction of the screen's shorter side, and the seed of its edge, so it keeps its shape.
 */
export const Hole = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, r: Schema.Finite, seed: Schema.Int })
export type Hole = typeof Hole.Type

/** What the browser keeps from one visit to the next, in local storage. */
export const Kept = Schema.Struct({
  found: Schema.Array(Poke),
  /** Clac cut the whole site, and the reader spliced it back. */
  spliced: Schema.Boolean,
  hole: Schema.optional(Hole),
})

/** The secret path, as the site reads it. */
export const Secret = Schema.Struct({
  /**
   * Whether the browser's storage has been read: the server renders the site as a new reader sees
   * it, and the page catches up once it's open.
   */
  loaded: Schema.Boolean,
  found: Schema.Array(Poke),
  spliced: Schema.Boolean,
  /** The pokes done again this visit, in the session's storage: their effects are back until it ends. */
  woken: Schema.Array(Poke),
  /** How many pokes were done this visit, and the last: a part that shows one plays it as it happens. */
  done: Schema.Int,
  last: Schema.NullOr(Poke),
  /** The hole the moth burned in the film, the last time it was caught. */
  hole: Schema.NullOr(Hole),
})
export type Secret = typeof Secret.Type

/** A reader who hasn't found anything: what the server renders. */
export const untouched: Secret = {
  loaded: false,
  found: [],
  spliced: false,
  woken: [],
  done: 0,
  last: null,
  hole: null,
}

/** How far down the path: 0 to 4, the pokes found; 5 once the site is spliced back. */
export const level = (secret: Secret) => (secret.spliced ? 5 : secret.found.length)

/**
 * An effect is on once its own poke is found or the level reaches it, so they stack; on a spliced
 * site, only while its poke is woken.
 */
const on = (secret: Secret, poke: Poke, from: number) =>
  secret.woken.includes(poke) || (!secret.spliced && (secret.found.includes(poke) || level(secret) >= from))

/** What Clac does to the site at this point of the path. */
export const effects = (secret: Secret) => ({
  /** Clac's eyes in the top bar's mark and the footer's seal open, and follow the reader. */
  eyes: on(secret, "logo", 1),
  /** A tiny Clac leans on the page's title, and a copied sentence now and then comes back with a word cut. */
  tiny: on(secret, "hero", 2),
  /** Links go missing from the top bar and the footer, and lie at the bottom of the page: 0, 1 or 2 cuts' worth. */
  links: on(secret, "moth", 3) ? (level(secret) >= 4 ? 2 : 1) : 0,
  /** The page's title has its last word crossed out, and "cut" lettered over it. */
  title: on(secret, "seal", 4),
  /** The site spliced back: signed "Projectionist: you". */
  signed: secret.spliced,
  /** The hole the moth burned, left in the home's film while the moth's effect is on. */
  scar: secret.hole !== null && (secret.woken.includes("moth") || (!secret.spliced && secret.found.includes("moth"))),
})

/** `poke` done: found if it wasn't, and woken for the rest of the visit. */
export const poked = (secret: Secret, poke: Poke): Secret => ({
  ...secret,
  found: secret.found.includes(poke) ? secret.found : [...secret.found, poke],
  woken: secret.woken.includes(poke) ? secret.woken : [...secret.woken, poke],
  done: secret.done + 1,
  last: poke,
})

/** The moth caught: the film burned through where it was, and the hole left in it. */
export const burned = (secret: Secret, hole: Hole): Secret => ({ ...poked(secret, "moth"), hole })

/** The site spliced back: clean, so what was woken before goes too. */
export const splice = (secret: Secret): Secret => ({ ...secret, spliced: true, woken: [] })

/** Everything forgotten: the signature's "uncut". */
export const uncut = (secret: Secret): Secret => ({ ...untouched, loaded: true, done: secret.done })

/** The pokes not yet found, in the order Clac nudges toward them. */
export const left = (secret: Secret) => Poke.literals.filter((poke) => !secret.found.includes(poke))

/** What Clac says in the console when a poke is done. */
export const said: Record<Poke, string> = {
  logo: "now I can see you.",
  hero: "I'm out. follow me.",
  moth: "you burned my picture. now I cut the rest.",
  seal: "I signed your title. you're welcome.",
}

/** Clac's nudge toward a poke not yet found. */
export const nudges: Record<Poke, string> = {
  logo: "ps. knock on my head. top left. three times.",
  hero: "ps. I'm on the stage, waiting for you. poke me.",
  moth: "ps. there's a moth loose on my film. catch it.",
  seal: "ps. my seal, down at the bottom. it has three knocks coming.",
}

/** The console's voice: Clac's lines bold, his asides grey and in italics. */
export const voice = {
  said: "font-family:ui-monospace,Menlo,monospace;font-size:12px;font-weight:bold;color:#141311",
  aside: "font-family:ui-monospace,Menlo,monospace;font-size:11px;font-style:italic;color:#8a857a",
} as const

/** What Clac says in the console as `poke` is done, and his nudge toward the next one still to find. */
export const lines = (secret: Secret, poke: Poke) => {
  const next = left(secret)[0]
  return [
    { text: said[poke], style: voice.said },
    ...(next === undefined ? [] : [{ text: nudges[next], style: voice.aside }]),
  ]
}

/** The path as every part of the site shares it, in one Atom. */
export const secretAtom = Atom.make(untouched).pipe(Atom.keepAlive)

/** The secret path, read by the parts of the site that change with it, and written with `Secreto.set`. */
export const Secreto = UiAtom.share(secretAtom, { name: "Secreto", schema: Secret })

const keptKey = "corte-secreto"
const wokenKey = "corte-secreto-woken"

const Woken = Schema.Array(Poke)

/** A key of a browser's storage, read and written through its Schema. */
const entry = <S extends Schema.Top>(storage: () => Storage, key: string, schema: S) => {
  const store = Effect.gen(function* () {
    return KeyValueStore.toSchemaStore(yield* KeyValueStore.KeyValueStore, schema)
  }).pipe(Effect.provide(KeyValueStore.layerStorage(storage)))
  return {
    get: store.pipe(Effect.flatMap((values) => values.get(key))),
    set: (value: S["Type"]) => store.pipe(Effect.flatMap((values) => values.set(key, value))),
  }
}

/**
 * Where the path is kept: what was found in local storage, so every page and every visit read it;
 * what was woken in the session's, so it ends with the visit. Storage that can't be read (a browser
 * that blocks it) counts as nothing found, and a write it refuses is dropped. The browser's storage
 * is only reached when a method runs, so the server, which never runs one, builds it too.
 */
export class SecretStore extends Context.Service<
  SecretStore,
  {
    /** The path as the browser kept it. */
    readonly load: Effect.Effect<Secret>
    readonly save: (secret: Secret) => Effect.Effect<void>
  }
>()("docs/SecretStore") {
  static readonly layer = Layer.sync(SecretStore, () => {
    const kept = entry(() => window.localStorage, keptKey, Kept)
    const woken = entry(() => window.sessionStorage, wokenKey, Woken)
    return {
      load: Effect.all([kept.get, woken.get]).pipe(
        Effect.map(([found, again]) => ({
          ...untouched,
          loaded: true,
          ...Option.match(found, {
            onNone: () => ({ found: [], spliced: false, hole: null }),
            onSome: (kept) => ({ found: kept.found, spliced: kept.spliced, hole: kept.hole ?? null }),
          }),
          woken: Option.getOrElse(again, () => []),
        })),
        Effect.orElseSucceed(() => ({ ...untouched, loaded: true })),
      ),
      save: (secret) =>
        Effect.all([
          kept.set({
            found: secret.found,
            spliced: secret.spliced,
            ...(secret.hole === null ? {} : { hole: secret.hole }),
          }),
          woken.set(secret.woken),
        ]).pipe(Effect.ignore),
    }
  })
}

/**
 * Keeps the shared path and the browser's storage together while the site is open: reads it once
 * the page is open (the server rendered it untouched), keeps every change, and follows a change made
 * in another tab. It tells the site nothing: the parts that read the path re-render.
 */
export const KeepSecret = Mount.makeStream("KeepSecret", {}, (_node: HTMLElement) =>
  Stream.callback<never, never, AtomRegistry.AtomRegistry | SecretStore>(() =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry
      const store = yield* SecretStore
      const load = store.load.pipe(
        Effect.map((kept) => registry.set(secretAtom, { ...kept, done: registry.get(secretAtom).done })),
      )
      yield* load
      // Every change from here on is kept, the one just loaded aside.
      yield* AtomRegistry.toStream(registry, secretAtom).pipe(
        Stream.drop(1),
        Stream.runForEach(store.save),
        Effect.forkScoped,
      )
      yield* Stream.fromEventListener<StorageEvent>(window, "storage").pipe(
        Stream.filter((event) => event.key === keptKey),
        Stream.runForEach(() => load),
        Effect.forkScoped,
      )
    }),
  ),
)
