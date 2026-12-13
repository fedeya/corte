import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Path from "effect/Path"

/** Where corte keeps what it downloads and makes: `$CORTE_CACHE`, else `$XDG_CACHE_HOME/corte`, else `~/.cache/corte`. */
export const directory = Effect.gen(function* () {
  const path = yield* Path.Path
  const read = (name: string) => Config.String(name).pipe(Config.option)
  const explicit = yield* read("CORTE_CACHE")
  if (Option.isSome(explicit)) return path.resolve(explicit.value)
  const xdg = yield* read("XDG_CACHE_HOME")
  if (Option.isSome(xdg)) return path.join(xdg.value, "corte")
  const home = yield* read("HOME")
  return Option.isSome(home) ? path.join(home.value, ".cache", "corte") : path.resolve(".corte-cache")
})
