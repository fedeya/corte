import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Stdio from "effect/Stdio"
import * as CliError from "effect/cli/CliError"
import type * as Assets from "@corte/core/Assets"
import * as Composition from "@corte/core/Composition"
import * as Rate from "@corte/core/internal/rate"
import * as Scenes from "@corte/core/internal/scenes"
import * as Rasterizer from "@corte/core/Rasterizer"
import { again, Hinted } from "./terminal/report.ts"
import type * as SkiaModule from "@corte/skia"
import { DrawSize, type Size } from "@corte/skia/internal/draw-size"
import { RasterDevice, rasterDevices } from "./flags.ts"

// What a command does with a film first: load it, prepare it, give it Skia to draw with, give its
// format, and when a frame is past a shot's end, say the frame likely meant.

// One of Skia's layers. Skia brings a native addon, loaded only when a command draws; one with no
// build for this machine, or that won't load, fails saying so.
const skia = <E>(
  pick: (module: typeof SkiaModule) => Layer.Layer<Rasterizer.Rasterizer | Rasterizer.Device, E, Path.Path>,
): Layer.Layer<Rasterizer.Rasterizer | Rasterizer.Device, E | CliError.UserError, Path.Path> =>
  Layer.unwrap(
    Effect.tryPromise({
      try: (): Promise<typeof SkiaModule> => import("@corte/skia"),
      catch: (cause) => new CliError.UserError({ userMessage: "Could not load Skia.", cause }),
    }).pipe(Effect.map(pick)),
  )

/**
 * Skia drawing on the CPU, whatever the machine has, for frames compared with frames another
 * machine drew: the CPU draws them alike everywhere, and a GPU's edges differ from it by a shade.
 */
export const rasterizerOnCpu = skia((module) => module.layer)

const rasterizers = {
  cpu: rasterizerOnCpu,
  gpu: skia((module) => module.layerGpu),
  auto: skia((module) => module.layerAuto),
}

/** Skia for CLI draws. `auto` prefers hardware; an explicit GPU must be usable. */
export const rasterizer = Layer.unwrap(
  Effect.gen(function* () {
    const flag = yield* RasterDevice
    const mode = Option.isSome(flag)
      ? flag.value
      : yield* Config.Literals(rasterDevices, "CORTE_RASTER_DEVICE").pipe(Config.withDefault("auto"))
    return rasterizers[mode]
  }),
)

/** Selects a device using the largest frame the command needs. */
export const rasterizerFor = (size: Size) => rasterizer.pipe(Layer.provide(Layer.succeed(DrawSize, size)))

/** Prepares a canvas on a device that can draw the requested size. */
export const canvasFor = (assets: Assets.Loaded, size: Size) =>
  Effect.flatMap(Rasterizer.Rasterizer, (raster) => raster.prepare(assets)).pipe(Effect.provide(rasterizerFor(size)))

const load = Effect.fn("CLI.loadComposition")(function* (source: string) {
  const path = yield* Path.Path
  const url = yield* path.toFileUrl(path.resolve(source))
  const module: unknown = yield* Effect.tryPromise({
    try: () => import(url.href),
    catch: (cause) =>
      new CliError.UserError({
        userMessage: `Cannot load composition ${source}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
  })
  const film = Predicate.hasProperty(module, "default") ? module.default : undefined
  // A module loaded at run time has no types left to check: `Composition.entry` checked them.
  if (Composition.isEntry(film)) return film
  return yield* new CliError.UserError({
    userMessage: Composition.isComposition(film)
      ? `${source} exports a composition that isn't an entry. Export it as \`export default Composition.entry(film)\`, which checks that it needs only what corte provides.`
      : `${source} must export its film as default: \`export default Composition.entry(film)\``,
    cause: source,
  })
})

// The composition, or the nest of it asked for, as a composition of its own.
export const prepare = (source: string, input: Option.Option<unknown>, nest: Option.Option<string>) =>
  load(source).pipe(
    Effect.flatMap((film) =>
      Composition.decodeInput(film, Option.getOrUndefined(input)).pipe(
        Effect.flatMap((props) => Composition.prepare(film, props)),
      ),
    ),
    Effect.flatMap((prepared) =>
      Option.match(nest, { onNone: () => Effect.succeed(prepared), onSome: (name) => Scenes.findNest(prepared, name) }),
    ),
  )

// A frame given with --scene past the scene's end, when the number, counted from the start of the
// whole, is in that scene: the command again, giving the scene's own frame it likely meant.
const isFrameError = Schema.is(Composition.FrameError)
const meantFrame = (error: unknown) =>
  isFrameError(error) && error.reason._tag === "OutsideSceneError" ? error.reason : undefined
export const withMeant =
  (
    rewrite: (outside: {
      readonly frame: number
      readonly meant: number
    }) => Effect.Effect<Readonly<Record<string, string>>, never, Stdio.Stdio>,
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | Hinted, R | Stdio.Stdio> =>
    Effect.catch(effect, (error): Effect.Effect<never, E | Hinted, Stdio.Stdio> => {
      const outside = meantFrame(error)
      if (outside?.meant === undefined) return Effect.fail(error)
      return rewrite({ frame: outside.frame, meant: outside.meant }).pipe(
        Effect.flatMap(again),
        Effect.flatMap((next) => Effect.fail(new Hinted({ cause: error, next }))),
      )
    })
export const meantAt = withMeant(({ meant }) => Effect.succeed({ "--at": String(meant) }))

// A video's format as `--json` gives it: a rate that isn't whole also as the ratio FFmpeg writes,
// `rate: "30000/1001"`, since its `fps` is a double.
export const withRatio = (video: Composition.Spec) =>
  Number.isInteger(video.fps) ? video : { ...video, rate: Rate.ratio(video.fps) }
