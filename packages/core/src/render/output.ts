import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"

/**
 * Writes `output` whole or not at all: `write` writes to a temporary path beside it, moved into
 * place once it succeeds, so a failed or interrupted write leaves nothing half-written.
 *
 * @category files
 */
export const publish = Effect.fn("Output.publish")(function* <A, E, R>(
  output: string,
  write: (temporary: string) => Effect.Effect<A, E, R>,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const target = path.resolve(output)
  const directory = path.dirname(target)
  yield* fs.makeDirectory(directory, { recursive: true })
  const staging = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".video-" })
  const temporary = path.join(staging, path.basename(target))

  const result = yield* write(temporary)
  yield* fs.rename(temporary, target)
  return result
}, Effect.scoped)
