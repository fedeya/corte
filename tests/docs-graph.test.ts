import { expect, it } from "@effect/vitest"
import { BunCrypto, BunServices } from "@effect/platform-bun"
import { Effect, FileSystem, Path } from "effect"
import ts from "typescript"
import { exampleGraph } from "../scripts/example-graph.ts"
import { inputs } from "../packages/cli/src/docs-cache.ts"

it.effect("indexes real uses through renamed imports, excluding unused imports and unrelated lookalikes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped()
    const api = path.join(root, "index.ts")
    const film = path.join(root, "Rain.ts")
    yield* fs.writeFileString(api, 'export * as Sky from "./sky"')
    yield* fs.writeFileString(path.join(root, "sky.ts"), "export const rain = () => 1; export const snow = () => 2")
    yield* fs.writeFileString(
      film,
      [
        "// In a storm",
        'import { Sky as Weather } from "./index"',
        'import { snow as unused } from "./sky"',
        "const fake = { snow: () => 0 }",
        "export const value = Weather.rain() + Weather.rain() + fake.snow()",
      ].join("\n"),
    )
    const program = ts.createProgram([api, film], {
      noLib: true,
      types: [],
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    })
    const graph = exampleGraph(program, {
      entryPoints: [api],
      kitEntry: "",
      films: [film],
      members: new Map(),
      relative: (file) => path.relative(root, file),
    })
    expect(graph).toEqual([{ source: "Rain.ts", title: "Rain", context: "// In a storm", uses: ["Sky.rain"] }])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("shares identical trees while invalidating the right graph for new, edited and deleted inputs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const make = Effect.fnUntraced(function* () {
      const root = yield* fs.makeTempDirectoryScoped()
      for (const folder of ["scripts", "apps/docs/src/content", "packages/lib/src", "skills", "examples"]) {
        yield* fs.makeDirectory(path.join(root, folder), { recursive: true })
      }
      for (const file of [
        "bun.lock",
        "tsconfig.json",
        "package.json",
        "scripts/api.ts",
        "scripts/example-graph.ts",
        "apps/docs/src/reference.ts",
        "packages/lib/package.json",
      ]) {
        yield* fs.writeFileString(path.join(root, file), "")
      }
      return root
    })
    const root = yield* make()
    const first = yield* inputs(root)
    expect(yield* inputs(yield* make())).toEqual(first)
    const film = path.join(root, "examples", "Rain.ts")
    yield* fs.writeFileString(film, "// mist")
    const added = yield* inputs(root)
    expect(added.base).toBe(first.base)
    expect(added.full).not.toBe(first.full)
    yield* fs.writeFileString(film, "// rain")
    expect((yield* inputs(root)).full).not.toBe(added.full)
    yield* fs.remove(film)
    expect(yield* inputs(root)).toEqual(first)
    yield* fs.writeFileString(path.join(root, "packages/lib/src/api.ts"), "// changed")
    const changed = yield* inputs(root)
    expect(changed.base).not.toBe(first.base)
    expect(changed.full).not.toBe(first.full)
  }).pipe(Effect.provide([BunServices.layer, BunCrypto.layerDigest])),
)
