import { Effect, Path } from "effect"
import type { Version } from "./src/versions.ts"

// Where each version of the docs is read from, at build: the released one from the package npm
// has, which apps/docs/package.json pins as `corte-released` and the release workflow moves on
// once a release is out; the next one from this checkout.

/** A version's docs, as files: its guides' folder, its `docs.json` and GoogleFonts' families. */
export interface Source {
  readonly guides: string
  readonly reference: string
  readonly fontFamilies: string
}

/** The pinned release's folder: where `corte-released` is installed. */
const releasedPackage = Effect.gen(function* () {
  const path = yield* Path.Path
  return path.dirname(yield* path.fromFileUrl(new URL(import.meta.resolve("corte-released/package.json"))))
})

/** Each version's files, from the docs app's folder. */
export const sources = Effect.fnUntraced(function* (docs: string) {
  const path = yield* Path.Path
  const released = yield* releasedPackage
  const repository = path.resolve(docs, "../..")
  const files: Record<Version, Source> = {
    released: {
      guides: path.join(released, "guides"),
      reference: path.join(released, "docs.json"),
      fontFamilies: path.join(released, "google-fonts.jsonl"),
    },
    next: {
      guides: path.join(docs, "src/content"),
      // scripts/api.ts writes it, and the docs' build runs that first.
      reference: path.join(repository, "packages/cli/generated/docs.json"),
      fontFamilies: path.join(repository, "packages/assets/google-fonts.jsonl"),
    },
  }
  return files
})
