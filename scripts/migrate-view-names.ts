import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path } from "effect"
import ts from "typescript"

// Names view functions as Effect UI does, in CapitalCase like components, and lets them return
// their builder: `const chip = (h: Video.H, text: string): Video.Content => h.label…` becomes
// `const Chip = (h: Video.H, text: string) => h.label…`, so a caller can go on chaining. A view
// function is a function bound to a name whose first parameter is `h`. Every reference is
// renamed with the language service, so `{ hook }` becomes `{ hook: Hook }` and a shot keeps its
// name. A name that would clash with one already in scope (an import, a global such as `Set`), or
// that a module of corte, Effect UI or Effect already has, is left as it is and listed; `chosen`
// below names this repository's, so a branch that runs it again gets the same names.
//
//   bun scripts/migrate-view-names.ts            every TypeScript file of the workspace; it can run again
//   bun scripts/migrate-view-names.ts --dry-run  list what it would rename
//   bun scripts/migrate-view-names.ts examples/mine

interface Edit {
  readonly start: number
  readonly end: number
  readonly text: string
}

/** The innermost node at `position`. */
const nodeAt = (source: ts.SourceFile, position: number): ts.Node => {
  let found: ts.Node = source
  const visit = (node: ts.Node) => {
    if (node.getStart(source) <= position && position < node.getEnd()) {
      found = node
      ts.forEachChild(node, visit)
    }
  }
  ts.forEachChild(source, visit)
  return found
}

/** Names a view function shouldn't take: modules of corte, Effect UI and Effect a reader knows by them. */
const modules = new Set([
  "Animation", "Assets", "Audio", "Captions", "Composition", "Movie", "Output", "Pixels", "Rasterizer", "Replay",
  "Resvg", "Scene", "Sequence", "Skia", "Sound", "Space", "Speech", "Strip", "Svg", "Video", "VideoUI",
  "Command", "Component", "Feature", "Head", "Html", "Mount", "Query", "Route", "Router", "Story", "Subscription",
  "UiSchema", "UiStruct", "Validation", "View",
  "Cause", "Context", "Data", "Effect", "Layer", "Option", "Schedule", "Schema", "Stream",
])

/**
 * Names chosen by hand where the plain one is taken, by file and binding: the options type a view
 * already had becomes its props, a view that only shows a source is that source's view.
 */
const chosen: ReadonlyArray<readonly [file: string, name: string, target: string]> = [
  ["examples/cuadro/look.ts", "Stamp", "StampProps"],
  ["examples/turbina/skin.ts", "Skin", "SkinProps"],
  ["examples/cubo/look.ts", "world", "WorldView"],
  ["examples/pase/look.ts", "world", "WorldView"],
  ["examples/turbina/look.ts", "pampa", "PampaView"],
  ["examples/turbina/look.ts", "trip", "TripView"],
  ["examples/turbina/fractal.ts", "fractal", "FractalShot"],
  ["examples/turbina/tele.ts", "view", "TeleScreen"],
  ["examples/cuadro/digital.ts", "pixels", "PixelEra"],
  ["examples/launch/EveryCut.ts", "sound", "SoundEffects"],
  ["examples/launch/EveryCut.ts", "space", "ThreeD"],
  // Sources bound to `Set` hid JavaScript's own.
  ["examples/cuadro/sources.ts", "Set", "Stage"],
  ["examples/features/Caballo.ts", "Set", "ChessSet"],
]

const capitalized = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`

/** The function a declaration binds, when it binds one directly. */
const functionOf = (node: ts.Node): ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | undefined => {
  if (ts.isFunctionDeclaration(node)) return node
  if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
    const initializer = node.initializer
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) return initializer
  }
  return undefined
}

/** Whether a function takes the view helper first: a parameter `h`, typed as an `H` or by context. */
const takesH = (fn: ts.SignatureDeclarationBase) => {
  const [first] = fn.parameters
  if (first === undefined || !ts.isIdentifier(first.name) || first.name.text !== "h") return false
  return first.type === undefined || /\bH\b/.test(first.type.getText())
}

/** Whether a function calls itself by `name`, so its return type has to be written out. */
const recursive = (fn: ts.Node, name: string): boolean => {
  let found = false
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name) found = true
    else if (!found) ts.forEachChild(node, visit)
  }
  ts.forEachChild(fn, visit)
  return found
}

/** `: Video.Content` on a view function: what keeps its caller from chaining on the builder. Kept on a recursive one. */
const closedReturn = (fn: ts.SignatureDeclarationBase & { readonly body?: ts.Node | undefined }, name: string) =>
  fn.type !== undefined && /^(Video\.)?Content(<[^>]*>)?$/.test(fn.type.getText()) &&
    !(fn.body !== undefined && recursive(fn.body, name))
    ? fn.type
    : undefined

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const args = process.argv.slice(2)
  const dryRun = args.includes("--dry-run")
  const given = args.filter((arg) => arg !== "--dry-run").map((file) => path.resolve(file))

  const config = ts.getParsedCommandLineOfConfigFile(path.join(root, "tsconfig.json"), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: () => {},
  })
  const files = (config?.fileNames ?? []).map((file) => path.resolve(file))
  const inside = (file: string) => given.length === 0 || given.some((target) => file === target || file.startsWith(`${target}${path.sep}`))
  const meaning = ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Namespace | ts.SymbolFlags.Alias
  // What the files hold now: edits of the first pass, unwritten in a dry run, are read by the second.
  const texts = new Map<string, string>()
  const textOf = (file: string) => texts.get(file) ?? ts.sys.readFile(file)

  const languageService = () => {
    const service = ts.createLanguageService({
      getCompilationSettings: () => config?.options ?? {},
      getScriptFileNames: () => files,
      getScriptVersion: () => String(texts.size),
      getScriptSnapshot: (file) => {
        const text = textOf(file)
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
      },
      getCurrentDirectory: () => root,
      getDefaultLibFileName: ts.getDefaultLibFilePath,
      fileExists: ts.sys.fileExists,
      readFile: textOf,
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
    }, ts.createDocumentRegistry())
    const languageProgram = service.getProgram()!
    return { service, languageProgram, checker: languageProgram.getTypeChecker() }
  }

  const apply = (edits: Map<string, Array<Edit>>) => {
    for (const [file, list] of edits) {
      // Last first, so earlier offsets stay where they were.
      const sorted = [...list].sort((a, b) => b.start - a.start)
      let text = textOf(file) ?? ""
      for (const { start, end, text: replacement } of sorted) text = text.slice(0, start) + replacement + text.slice(end)
      texts.set(file, text)
    }
  }

  const renamed: Array<string> = []
  const skipped: Array<string> = []

  // First pass: the names chosen by hand.
  {
    const { service, languageProgram } = languageService()
    const edits = new Map<string, Array<Edit>>()
    for (const [relative, name, target] of chosen) {
      const file = path.join(root, relative)
      const source = languageProgram.getSourceFile(file)
      if (source === undefined || !inside(file)) continue
      type Named = ts.VariableDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.FunctionDeclaration
      const declaration = source.statements.flatMap((statement): ReadonlyArray<Named> =>
        ts.isVariableStatement(statement) ? statement.declarationList.declarations
        : ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isFunctionDeclaration(statement) ? [statement]
        : []).find((node) => node.name !== undefined && ts.isIdentifier(node.name) && node.name.text === name)
      // Run before: the target is there already, and the name may now be the view's own.
      const named = (wanted: string) => source.statements.some((statement) =>
        ts.isVariableStatement(statement)
          ? statement.declarationList.declarations.some((node) => ts.isIdentifier(node.name) && node.name.text === wanted)
          : (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isFunctionDeclaration(statement)) &&
            statement.name?.text === wanted)
      if (declaration?.name === undefined || named(target)) continue
      const at = declaration.name.getStart(source)
      for (const location of service.findRenameLocations(file, at, false, false, { providePrefixAndSuffixTextForRename: true }) ?? []) {
        edits.set(location.fileName, [...(edits.get(location.fileName) ?? []), {
          start: location.textSpan.start,
          end: location.textSpan.start + location.textSpan.length,
          text: `${location.prefixText ?? ""}${target}${location.suffixText ?? ""}`,
        }])
      }
      renamed.push(`${relative} ${name} → ${target}`)
    }
    apply(edits)
  }

  // Second pass: every other view function, and its closed return type.
  const { service, languageProgram, checker } = languageService()
  const edits = new Map<string, Array<Edit>>()
  const add = (file: string, edit: Edit) => edits.set(file, [...(edits.get(file) ?? []), edit])
  for (const file of files.filter(inside)) {
    const source = languageProgram.getSourceFile(file)
    if (source === undefined || source.isDeclarationFile) continue
    const visit = (node: ts.Node): void => {
      const fn = functionOf(node)
      const name = (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) ? node.name : undefined
      if (fn !== undefined && name !== undefined && ts.isIdentifier(name) && takesH(fn)) {
        const where = `${path.relative(root, file)}:${source.getLineAndCharacterOfPosition(name.getStart(source)).line + 1}`
        if (/^[a-z]/.test(name.text)) {
          const target = capitalized(name.text)
          const locations = service.findRenameLocations(file, name.getStart(source), false, false, { providePrefixAndSuffixTextForRename: true }) ?? []
          // A name already in scope at the declaration or at any reference: an import, a local, a global.
          const clash = modules.has(target) || locations.some((location) => {
            const at = languageProgram.getSourceFile(location.fileName)
            return at !== undefined && checker.getSymbolsInScope(nodeAt(at, location.textSpan.start), meaning).some((symbol) => symbol.getName() === target)
          })
          if (clash) skipped.push(`${where} ${name.text}: ${target} is already a name there, or a module's`)
          else {
            renamed.push(`${where} ${name.text} → ${target}`)
            for (const location of locations) {
              add(location.fileName, {
                start: location.textSpan.start,
                end: location.textSpan.start + location.textSpan.length,
                text: `${location.prefixText ?? ""}${target}${location.suffixText ?? ""}`,
              })
            }
          }
        }
        const closed = closedReturn(fn, name.text)
        if (closed !== undefined) {
          // From the `:` after the parameters to the end of the type.
          const colon = source.text.lastIndexOf(":", closed.getStart(source))
          add(file, { start: colon, end: closed.getEnd(), text: "" })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  apply(edits)

  if (!dryRun) for (const [file, text] of texts) yield* fs.writeFileString(file, text)
  yield* Console.log(`${dryRun ? "Would rename" : "Renamed"} ${renamed.length} view functions and types in ${texts.size} files`)
  if (dryRun) yield* Console.log(renamed.join("\n"))
  if (skipped.length > 0) yield* Console.log(`Left as they are, to name by hand:\n${skipped.join("\n")}`)
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
