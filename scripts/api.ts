import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import ts from "typescript"

// Reads @corte/core's public modules with the TypeScript compiler and writes the docs site's
// API reference: every export of every module, with its kind, signature and TSDoc comment.

interface Entry {
  readonly name: string
  readonly kind: "function" | "class" | "interface" | "type" | "const" | "namespace"
  readonly signature: string
  readonly doc: string
}

interface Module {
  /** The URL segment: `mp4` for `Mp4`. */
  readonly slug: string
  /** The namespace: `import { Mp4 } from "corte"`. */
  readonly name: string
  readonly specifier: string
  readonly summary: string
  readonly entries: ReadonlyArray<Entry>
}

const Manifest = Schema.fromJsonString(Schema.Struct({ exports: Schema.Record(Schema.String, Schema.String) }))

// The root re-exports every module as a namespace; document each module once, under its name.
const skipped = new Set(["."])

const summaries = new Map<string, string>([
  ["Animation", "Easing curves, interpolation, springs, keyframes and typewriter text: plain math on a frame number."],
  ["Assets", "Fonts and images, read once and embedded in every frame."],
  ["Audio", "Audio clips and the timeline a composition mixes into its MP4."],
  ["Captions", "Subtitles timed from voice clips, and their SRT and VTT export."],
  ["Composition", "A composition: a video spec, its assets, and how to build the scene at any frame."],
  ["Mp4", "`Mp4.render`, a prepared composition to an MP4, and the `Encoder` service behind it."],
  ["Output", "Atomic writes: a file appears only once it is complete."],
  ["Png", "resvg, as a PNG rasterizer and as the `Rasterizer` service."],
  ["Rasterizer", "The `Rasterizer` service that turns frames into RGBA pixels."],
  ["Replay", "Rebuilds a component's model at any frame from timed messages."],
  ["Scene", "The scene IR: groups, shapes, text and images that every frame is made of."],
  ["Sequence", "Shots placed back to back, with transitions and captions."],
  ["Skia", "Skia CPU, behind the same `Rasterizer` service as resvg, from a native addon."],
  ["Strip", "Contact sheets of chosen frames."],
  ["Svg", "Scene frames to SVG."],
  ["Pixels", "Pixels drawn by code: a source is a pure function from params to pixels, shown with `h.pixels`."],
  [
    "Space",
    "3D as a source of pixels: meshes made in code or read from OBJ and glTF files, textures, a camera with focus, light that casts shadows, and a world of things and groups drawn with a depth buffer, fog, occlusion and motion blur.",
  ],
  [
    "Video",
    "The Effect UI vocabulary: `Video.component` and its `h.group`, `h.rect`, `h.label`, … and `Video.textWidth` for the rare layout a text box doesn't cover.",
  ],
  ["VideoUI", "Renders a `Video.component` to the scene IR."],
])

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const core = path.join(root, "packages/core")
  const { exports } = yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString(path.join(core, "package.json")))
  const modules = [
    ...Object.entries(exports)
      // `./internal/*` is for corte's own packages, the command's, never a film's.
      .filter(([subpath]) => !skipped.has(subpath) && !subpath.startsWith("./internal/"))
      .map(([subpath, target]) => ({ name: subpath.slice(2), file: path.join(core, target) })),
    { name: "Skia", file: path.join(root, "packages/skia/src/index.ts") },
  ].map(({ name, file }) => ({ slug: name.toLowerCase(), name, file }))

  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )
  const program = ts.createProgram(
    modules.map(({ file }) => file),
    config?.options ?? {},
  )
  const checker = program.getTypeChecker()
  // Short names: `MissingImage`, not `import("./svg.ts").MissingImage`.
  const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope

  const describe = (symbol: ts.Symbol): Entry => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const declaration = target.declarations?.[0]
    const doc = ts.displayPartsToString(target.getDocumentationComment(checker)).trim()
    const name = symbol.getName()
    if (declaration === undefined) return { name, kind: "const", signature: name, doc }
    const source = declaration.getText().replace(/\s+\{[\s\S]*$/, "")
    if (ts.isClassDeclaration(declaration)) return { name, kind: "class", signature: source, doc }
    if (ts.isInterfaceDeclaration(declaration)) {
      return { name, kind: "interface", signature: declaration.getText(), doc }
    }
    if (ts.isTypeAliasDeclaration(declaration)) return { name, kind: "type", signature: declaration.getText(), doc }
    if (ts.isModuleDeclaration(declaration) || ts.isNamespaceExport(declaration)) {
      return { name, kind: "namespace", signature: `namespace ${name}`, doc }
    }
    const type = checker.getTypeOfSymbolAtLocation(target, declaration)
    const calls = type.getCallSignatures()
    if (calls.length > 0) {
      // Written as declarations, so the docs highlight them as TypeScript.
      const signature = calls
        .map((call) => `function ${name}${checker.signatureToString(call, declaration, flags)}`)
        .join("\n")
      return { name, kind: "function", signature, doc }
    }
    return { name, kind: "const", signature: `const ${name}: ${checker.typeToString(type, declaration, flags)}`, doc }
  }

  const reference: Array<Module> = modules.map(({ slug, name, file }) => {
    const sourceFile = program.getSourceFile(file)
    const symbol = sourceFile === undefined ? undefined : checker.getSymbolAtLocation(sourceFile)
    const entries =
      symbol === undefined
        ? []
        : checker
            .getExportsOfModule(symbol)
            .filter((member) => !member.getName().endsWith("_base"))
            .map(describe)
            .sort((a, b) => a.name.localeCompare(b.name))
    return { slug, name, specifier: `corte/${name}`, summary: summaries.get(name) ?? "", entries }
  })

  const output = path.join(root, "apps/docs/src/generated/api.json")
  yield* fs.makeDirectory(path.dirname(output), { recursive: true })
  yield* fs.writeFileString(output, `${JSON.stringify(reference)}\n`)
  const count = reference.reduce((total, module) => total + module.entries.length, 0)
  yield* Console.log(`API reference: ${reference.length} modules, ${count} exports`)
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
