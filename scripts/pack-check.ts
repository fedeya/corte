import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema, Stdio } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { addon, corte, natives } from "./packages.ts"
import * as Readme from "./readme.ts"

// After `bun run build`: every published entry point exists, `bun pm pack` ships it, the bundle
// no longer imports the internal @corte/* packages, which never reach npm, and every manifest names
// corte's repository, which npm's trusted publishing requires of a package the workflow publishes,
// and its site and issues, which npm's page links.
//   bun scripts/pack-check.ts             checks the addons built on this machine
//   bun scripts/pack-check.ts --natives   requires the addon for every platform, as a release does
const publishable = [`${corte}/dist`, ...natives.map(({ directory }) => directory)]

const Target = Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)])
const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    exports: Schema.optionalKey(Schema.Record(Schema.String, Target)),
    bin: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    repository: Schema.optionalKey(Schema.Struct({ url: Schema.String })),
    homepage: Schema.optionalKey(Schema.String),
    bugs: Schema.optionalKey(Schema.Struct({ url: Schema.String })),
  }),
)
const Links = Schema.Struct({
  repository: Schema.Struct({ url: Schema.String }),
  homepage: Schema.String,
  bugs: Schema.Struct({ url: Schema.String }),
})
const Source = Schema.fromJsonString(Links)

class PackError extends Schema.TaggedError<PackError>()("PackError", { message: Schema.String }) {}

// Files a package ships besides its entry points.
const assets = new Map<string, ReadonlyArray<string>>([
  [
    `${corte}/dist`,
    // The CLI starts the threads that draw the terminal and a render's sources from these files,
    // next to its own.
    [
      "./skills/corte/SKILL.md",
      "./skills/corte/references/3d.md",
      "./skills/corte/references/motion.md",
      "./skills/corte/references/sound.md",
      // `corte new --template film` copies every file of it.
      "./skills/corte/templates/film/Film.ts",
      "./skills/corte/templates/film/animatic.sh",
      "./skills/corte/templates/film/tsconfig.json",
      "./skills/corte/templates/starter/Film.ts",
      "./skills/corte/templates/starter/tsconfig.json",
      "./skills/corte-director/SKILL.md",
      // `corte docs` reads the API from it.
      "./docs.json",
      // corte.film/docs shows the released version's guides from them.
      "./guides/getting-started.md",
      "./guides/3d/index.md",
      "./google-fonts.jsonl",
      "./render-worker.js",
      "./source-worker.js",
      "./terminal-worker.js",
    ],
  ],
])

const nativePlatforms = new Map(natives.map(({ platform, directory }) => [directory, platform]))

const check = Effect.fn("PackCheck.package")(function* (
  directory: string,
  allNatives: boolean,
  links: typeof Links.Type,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const manifest = yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString(path.join(directory, "package.json")))
  if (manifest.repository?.url !== links.repository.url) {
    return yield* new PackError({
      message: `${manifest.name}: its manifest's repository is ${manifest.repository?.url ?? "missing"}, not ${links.repository.url}: the release can't publish it through trusted publishing`,
    })
  }
  const unlinked = [
    ...(manifest.homepage === links.homepage ? [] : [`homepage ${links.homepage}`]),
    ...(manifest.bugs?.url === links.bugs.url ? [] : [`bugs ${links.bugs.url}`]),
  ]
  if (unlinked.length > 0) {
    return yield* new PackError({
      message: `${manifest.name}: its manifest lacks corte's ${unlinked.join(" and ")}, which its npm page links`,
    })
  }
  const relative = Readme.relativeTargets(yield* fs.readFileString(path.join(directory, "README.md")))
  if (relative.length > 0) {
    return yield* new PackError({
      message: `${manifest.name}: its README links ${relative.join(", ")}, which npm can't open`,
    })
  }
  const platform = nativePlatforms.get(directory)
  if (platform !== undefined && !(yield* fs.exists(path.join(directory, addon.file)))) {
    if (allNatives) {
      return yield* new PackError({
        message: `${manifest.name}: missing ${addon.file} (bun scripts/natives.ts build --platform ${platform.key})`,
      })
    }
    return yield* Console.log(`${manifest.name}: skipping unbuilt ${addon.file}`)
  }
  const targets = [
    ...Object.values(manifest.exports ?? {}).flatMap((target) =>
      typeof target === "string" ? [target] : Object.values(target),
    ),
    ...Object.values(manifest.bin ?? {}),
    ...(assets.get(directory) ?? []),
  ].map((entry) => path.normalize(entry))
  const missing = yield* Effect.filter(targets, (target) =>
    Effect.map(fs.exists(path.join(directory, target)), (exists) => !exists),
  )
  if (missing.length > 0) {
    return yield* new PackError({ message: `${manifest.name}: missing ${missing.join(", ")}. Run bun run build.` })
  }

  const leaks = yield* Effect.filter(yield* fs.readDirectory(directory, { recursive: true }), (file) =>
    /\.(js|d\.ts)$/.test(file)
      ? Effect.map(fs.readFileString(path.join(directory, file)), (text) => /["']@corte\//.test(text))
      : Effect.succeed(false),
  )
  if (leaks.length > 0) {
    return yield* new PackError({ message: `${manifest.name}: ${leaks.join(", ")} still import @corte/*` })
  }

  const staging = yield* fs.makeTempDirectoryScoped({ prefix: "corte-pack-" })
  const listing = yield* spawner.string(
    ChildProcess.make("bun", ["pm", "pack", "--dry-run", "--destination", staging], { cwd: directory }),
  )
  const unshipped = targets.filter((target) => !listing.includes(target.replace(/^\.\//, "")))
  if (unshipped.length > 0) {
    return yield* new PackError({ message: `${manifest.name}: the tarball leaves out ${unshipped.join(", ")}` })
  }
  yield* Console.log(`${manifest.name}: ${targets.length} entry points and files, all shipped`)
})

const program = Effect.gen(function* () {
  const allNatives = (yield* (yield* Stdio.Stdio).args).includes("--natives")
  const fs = yield* FileSystem.FileSystem
  const links = yield* Schema.decodeEffect(Source)(yield* fs.readFileString(`${corte}/package.json`))
  yield* Effect.forEach(publishable, (directory) => check(directory, allNatives, links), { discard: true })
})

BunRuntime.runMain(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)))
