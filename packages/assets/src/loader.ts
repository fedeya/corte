import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import { AssetUnreadableError, pathOf } from "./files.ts"
import type { ReadNames } from "./font-files.ts"
import type { FontFile } from "./fonts.ts"

// Loading a local file needs neither the remote client nor the generated family catalog.
export const provider = Effect.promise(() => import("./provider.ts"))
const formats = Effect.promise(() => import("./font-files.ts"))

/** The declared path for diagnostics, and the single face to hand to the renderer. */
export const readFont = Effect.fnUntraced(function* ({ name, origin }: FontFile, readNames: ReadNames) {
  const fs = yield* FileSystem.FileSystem
  const unreadable = (path: string) => (cause: unknown) =>
    new AssetUnreadableError({ kind: "font", asset: name, path, cause })
  const source =
    origin._tag === "File"
      ? yield* pathOf(origin.file).pipe(Effect.mapError(unreadable(String(origin.file))))
      : yield* (yield* provider).resolve(name, origin)
  const data = yield* fs.readFile(source).pipe(Effect.mapError(unreadable(source)))
  const face = origin._tag === "File" ? origin.face : undefined
  const { prepare } = yield* formats
  const { path, bytes } = yield* prepare(name, source, data, face, readNames)
  return { source, path, bytes }
})
