import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as CliError from "effect/cli/CliError"
import * as Digest from "effect/crypto/Digest"
import * as Cache from "@corte/runtime/Cache"
import * as Output from "@corte/core/internal/output"
import { run } from "./generate/machine.ts"

// Content, including relative paths, determines what another worktree can reuse. A source
// edit in a film only invalidates the film graph, not the checked reference and its snippets.
export const inputs = Effect.fn("Docs.inputs")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const digest = yield* Digest.Digest
  const files = Effect.fnUntraced(function* (folder: string, extension: string) {
    const dir = path.join(root, folder)
    const entries = yield* fs.readDirectory(dir, { recursive: true })
    return entries
      .filter((name) => name.endsWith(extension) && !name.split(path.sep).includes("node_modules"))
      .map((name) => path.join(folder, name))
  })
  const hash = Effect.fnUntraced(function* (names: Array<string>) {
    const rows = yield* Effect.forEach(
      names.sort(),
      (name) =>
        Effect.gen(function* () {
          const bytes = yield* fs.readFile(path.join(root, name))
          return [name, yield* digest.digestHex(Digest.sha256, bytes)]
        }),
      { concurrency: 16 },
    )
    return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(JSON.stringify(rows)))
  })
  const sources = [
    "bun.lock",
    "tsconfig.json",
    "package.json",
    "scripts/api.ts",
    "scripts/example-graph.ts",
    "apps/docs/src/reference.ts",
  ]
  for (const name of yield* fs.readDirectory(path.join(root, "packages"))) {
    const folder = path.join("packages", name)
    if (
      !(yield* fs.exists(path.join(root, folder, "src"))) ||
      !(yield* fs.exists(path.join(root, folder, "package.json")))
    ) {
      continue
    }
    sources.push(path.join(folder, "package.json"), ...(yield* files(path.join(folder, "src"), ".ts")))
  }
  sources.push(...(yield* files("skills", ".md")), ...(yield* files("apps/docs/src/content", ".md")))
  const base = yield* hash(sources)
  const films = yield* hash(yield* files("examples", ".ts"))
  const cache = path.join(yield* Cache.directory, "docs")
  return { base: path.join(cache, base + ".json"), full: path.join(cache, base + "-" + films + ".json") }
})

export const checkout = Effect.fn("Docs.checkout")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { base, full } = yield* inputs(root)
  if (!(yield* fs.exists(full)) || !(yield* fs.exists(base))) {
    yield* Output.publish(full, (temporary) =>
      Effect.gen(function* () {
        const staged = path.join(path.dirname(temporary), "reference.json")
        const snapshot = (yield* fs.exists(base)) ? base : staged
        const result = yield* run(process.execPath, ["scripts/api.ts", "--lookup", snapshot, temporary], { cwd: root })
        if (result.code !== 0) {
          return yield* new CliError.UserError({
            userMessage: "Could not build the local API reference. " + result.stderr.trim(),
            cause: result.code,
          })
        }
        const current = yield* inputs(root)
        if (current.full !== full) {
          return yield* new CliError.UserError({
            userMessage: "Sources changed while indexing. Run corte docs again.",
            cause: full,
          })
        }
        if (snapshot === staged) yield* fs.rename(staged, base)
      }),
    )
  }
  return { base, full }
})
