import { Effect, Path, Predicate, Schema } from "effect"

// corte's GPU addon: a native module that draws 3D and shaders with wgpu. It ships in a package
// of its own a platform, such as corte-space-darwin-arm64, which corte lists as an optional
// dependency. Each part of corte that draws on the GPU reads what it needs from its exports.

/** The addon couldn't be loaded, isn't the one corte expects, or refused what it was asked. */
export class GpuFailed extends Schema.TaggedError<GpuFailed>()("GpuFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export const NativeFunction = Schema.declare(Predicate.isFunction)

export const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

const failed = (message: string) => (cause: unknown) => new GpuFailed({ message, cause })

const open = Effect.fnUntraced(function* () {
  const platform = `${process.platform}-${process.arch}`
  const href = yield* Effect.try({
    try: () => import.meta.resolve(`corte-space-${platform}/corte_space.node`),
    catch: failed(`3D and shaders draw on the GPU through corte-space-${platform}, which isn't installed: corte has no build of it for ${platform} yet, or it was installed without its optional dependencies`),
  })
  const path = yield* Path.Path
  const binary = yield* path.fromFileUrl(new URL(href)).pipe(Effect.mapError(failed(`The GPU renderer resolved to an invalid path: ${href}`)))
  return yield* Effect.try({
    try: (): unknown => {
      const module: { exports: unknown } = { exports: {} }
      process.dlopen(module, binary)
      return module.exports
    },
    catch: failed(`Could not load the GPU renderer from corte-space-${platform}. Reinstall corte.`),
  })
})

// The addon is loaded once a process: a binary can't be opened twice.
let opened: unknown

/** The addon's exports, loaded the first time they're asked for. */
export const addon: Effect.Effect<unknown, GpuFailed, Path.Path> = Effect.suspend(() => opened === undefined
  ? open().pipe(Effect.tap((exports) => Effect.sync(() => {
    opened = exports
  })))
  : Effect.succeed(opened))
