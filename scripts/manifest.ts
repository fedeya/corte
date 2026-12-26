import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { corte as corteDirectory, natives } from "./packages.ts"
import * as Readme from "./readme.ts"
import * as Docs from "../packages/cli/src/docs.ts"

// Writes packages/corte/dist/package.json: the manifest npm sees. The repo manifest points at the
// sources and the internal @corte/* packages; the published one points at the bundle in dist/.
const Dependencies = Schema.Record(Schema.String, Schema.String)
const Source = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.String,
    description: Schema.String,
    license: Schema.String,
    type: Schema.Literal("module"),
    sideEffects: Schema.Boolean,
    keywords: Schema.Array(Schema.String),
    homepage: Schema.String,
    bugs: Schema.Struct({ url: Schema.String }),
    repository: Schema.Struct({ type: Schema.Literal("git"), url: Schema.String, directory: Schema.String }),
    engines: Dependencies,
    exports: Schema.Record(Schema.String, Schema.String),
    bin: Schema.Record(Schema.String, Schema.String),
    dependencies: Dependencies,
    optionalDependencies: Dependencies,
    peerDependencies: Dependencies,
    peerDependenciesMeta: Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })),
  }),
)
const Versioned = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

class ManifestError extends Schema.TaggedError<ManifestError>()("ManifestError", { message: Schema.String }) {}

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const corte = path.join(root, corteDirectory)
  const source = yield* Schema.decodeEffect(Source)(yield* fs.readFileString(path.join(corte, "package.json")))
  // The native packages corte lists by workspace range, published at their own versions.
  const platforms = yield* Effect.forEach(natives, ({ directory }) =>
    Effect.flatMap(
      fs.readFileString(path.join(root, directory, "package.json")),
      Schema.decodeUnknownEffect(Versioned),
    ),
  )
  const versions = new Map(platforms.map(({ name, version }) => [name, version]))

  // ./src/render/png.ts → ./render/png.js and ./render/png.d.ts
  const built = (target: string) => {
    const match = /^\.\/src\/(.+)\.ts$/.exec(target)
    return match === null ? undefined : `./${match[1]}`
  }
  const exports: Record<string, { readonly types: string; readonly default: string }> = {}
  for (const [subpath, target] of Object.entries(source.exports)) {
    const file = built(target)
    if (file === undefined) {
      return yield* new ManifestError({ message: `Export ${subpath} does not point at ./src/*.ts` })
    }
    exports[subpath] = { types: `${file}.d.ts`, default: `${file}.js` }
  }
  const bin: Record<string, string> = {}
  for (const [command, target] of Object.entries(source.bin)) {
    const file = built(target)
    if (file === undefined) return yield* new ManifestError({ message: `Bin ${command} does not point at ./src/*.ts` })
    // Without the leading ./, which npm strips on publish with a warning.
    bin[command] = `${file.replace(/^\.\//, "")}.js`
  }
  const optionalDependencies = Object.fromEntries(
    Object.entries(source.optionalDependencies).map(([name, range]) => [
      name,
      range.startsWith("workspace:") ? (versions.get(name) ?? range) : range,
    ]),
  )

  const published = {
    name: source.name,
    version: source.version,
    description: source.description,
    license: source.license,
    keywords: source.keywords,
    homepage: source.homepage,
    bugs: source.bugs,
    // npm's trusted publishing checks that a release from CI comes from this repository.
    repository: source.repository,
    type: source.type,
    sideEffects: source.sideEffects,
    engines: source.engines,
    // Tools that read a package's manifest by its own specifier find it too.
    exports: { ...exports, "./package.json": "./package.json" },
    bin,
    dependencies: source.dependencies,
    optionalDependencies,
    // Speech needs onnxruntime-node; only the projects that say lines install it.
    peerDependencies: source.peerDependencies,
    peerDependenciesMeta: source.peerDependenciesMeta,
  }
  const dist = path.join(corte, "dist")
  yield* fs.writeFileString(path.join(dist, "package.json"), `${JSON.stringify(published, null, 2)}\n`)
  // The repository's README, with its links made to work on npm and its section for contributors
  // left out; its links open the files at the release's tag.
  const repository = /^git\+(https:\/\/github\.com\/.+?)\.git$/.exec(source.repository.url)?.[1]
  if (repository === undefined) {
    return yield* new ManifestError({
      message: `The repository ${source.repository.url} isn't git+https://github.com/….git`,
    })
  }
  const readme = Readme.forNpm(yield* fs.readFileString(path.join(root, "README.md")), {
    repository,
    ref: `v${source.version}`,
    repoOnly: ["Developing"],
  })
  if ("missing" in readme) {
    return yield* new ManifestError({
      message: `README.md has no section ${readme.missing.join(", ")} to leave out of npm's`,
    })
  }
  yield* fs.writeFileString(path.join(dist, "README.md"), readme.readme)
  yield* fs.copyFile(path.join(root, "LICENSE"), path.join(dist, "LICENSE"))
  // corte's skills for coding agents, which `corte install skill` installs from here.
  yield* fs.copy(path.join(root, "skills"), path.join(dist, "skills"), { overwrite: true })
  // corte's API as `corte docs` reads it, which scripts/api.ts writes from the TSDoc before the bundle.
  const docs = yield* Schema.decodeEffect(Docs.ReferenceJson)(
    yield* fs.readFileString(path.join(root, "packages/cli/generated/docs.json")),
  )
  // Files live in the repository. Like the README, cite them at the tag for this release.
  const examples = docs.examples.map((example) => {
    if (!example.source.includes("/")) return example
    const target = example.source.replace(/:(\d+)$/, "#L$1")
    return { ...example, source: `${repository}/blob/v${source.version}/${target}` }
  })
  const bundled = yield* Schema.encodeEffect(Docs.ReferenceJson)({ ...docs, examples })
  yield* fs.writeFileString(path.join(dist, "docs.json"), bundled)
  for (const file of Object.values(bin)) yield* fs.chmod(path.join(dist, file), 0o755)
  yield* Console.log(`Wrote dist/package.json for ${source.name}@${source.version}`)
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
