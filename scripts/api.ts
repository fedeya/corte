import { BunRuntime, BunServices } from "@effect/platform-bun"
import type * as Markdown from "effect/ui/html/Markdown"
import * as MarkdownParser from "effect/ui/html/MarkdownParser"
import { Console, Effect, FileSystem, Path, Predicate, Result, Schema } from "effect"
import ts from "typescript"
import { type Entry, Group, type Module, ReferenceJson } from "../apps/docs/src/reference.ts"

// Reads corte with the TypeScript compiler and writes the docs site's API reference: every module
// `corte` exports, with the summary its barrel comment gives, and every export of each, with its
// kind, signature, TSDoc and `@category`. TSDoc is Markdown, and each `ts` code block in it is an
// example, type-checked as a module of its own that imports `corte`, as is each `ts` block of the
// docs site's guides. It fails, listing what's missing, when a module or an export has no TSDoc or
// category, or an example doesn't compile.

/** A line of a source, for messages: `packages/core/src/scene.ts:12`. */
interface Location {
  readonly file: string
  readonly line: number
}

/** What an export is, by its declaration, and its signature, written as TypeScript. */
type Declared = Pick<Entry, "kind" | "signature">

/** An export, and the `@category` it's under in its module. */
interface Described {
  readonly category: string
  readonly entry: Entry
}

/** A `ts` code block of a comment, where it opens, and the export it documents: `Movie.render`. */
interface Example {
  readonly code: string
  readonly at: Location
  readonly owner: string
}

class IncompleteReferenceError extends Schema.TaggedError<IncompleteReferenceError>()("IncompleteReferenceError", {
  message: Schema.String,
}) {}

// Code blocks in TypeScript, and the lines in a comment that open one.
const exampleBlock = /^```(?:ts|typescript)\b[^\n]*\n([\s\S]*?)^```/gm
const exampleOpening = /^\s*\*?\s*```(?:ts|typescript)\b/

const empty: Markdown.Document = { blocks: [] }

// Categories that every module may have, as Effect names them, shown after the module's own.
const supporting = ["models", "services", "layers", "type-level", "guards", "symbols", "errors"]

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const corte = path.join(root, "packages/corte/src/index.ts")

  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )
  // An example is a module of its own: what it declares and never uses is still the example.
  const options: ts.CompilerOptions = { ...config?.options, noUnusedLocals: false, noUnusedParameters: false }
  const program = ts.createProgram([corte], options)
  const checker = program.getTypeChecker()
  // Short names: `MissingImage`, not `import("./svg.ts").MissingImage`.
  const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope

  const problems: Array<string> = []
  const examples: Array<Example> = []
  const report = ({ file, line }: Location, message: string) => problems.push(`${file}:${line}  ${message}`)
  const locate = (node: ts.Node): Location => {
    const source = node.getSourceFile()
    return {
      file: path.relative(root, source.fileName),
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
    }
  }

  /** The comment as Markdown, and its examples kept to check; where it opens, for messages. */
  const document = (text: string, node: ts.Node, owner: string): Markdown.Document => {
    const source = node.getSourceFile()
    const openings = ts
      .getJSDocCommentsAndTags(node)
      .filter(ts.isJSDoc)
      .flatMap((comment) => {
        const first = source.getLineAndCharacterOfPosition(comment.getStart()).line
        return source.text
          .slice(comment.getStart(), comment.end)
          .split("\n")
          .flatMap((line, index) => (exampleOpening.test(line) ? [first + index + 1] : []))
      })
    const at = locate(node)
    for (const [index, match] of [...text.matchAll(exampleBlock)].entries()) {
      examples.push({ code: match[1] ?? "", at: { file: at.file, line: openings[index] ?? at.line }, owner })
    }
    const parsed = Result.try({
      try: () => MarkdownParser.parseMarkdown(text),
      catch: (cause) => (Predicate.isError(cause) ? cause.message : String(cause)),
    })
    if (Result.isSuccess(parsed)) return parsed.success
    report(at, `${owner}: its TSDoc isn't Markdown the docs can show: ${parsed.failure}`)
    return empty
  }

  const kindAndSignature = (name: string, target: ts.Symbol, declaration: ts.Declaration | undefined): Declared => {
    if (declaration === undefined) return { kind: "const", signature: name }
    if (ts.isClassDeclaration(declaration)) {
      return { kind: "class", signature: declaration.getText().replace(/\s+\{[\s\S]*$/, "") }
    }
    if (ts.isInterfaceDeclaration(declaration)) return { kind: "interface", signature: declaration.getText() }
    if (ts.isTypeAliasDeclaration(declaration)) return { kind: "type", signature: declaration.getText() }
    if (ts.isModuleDeclaration(declaration) || ts.isNamespaceExport(declaration)) {
      return { kind: "namespace", signature: `namespace ${name}` }
    }
    const type = checker.getTypeOfSymbolAtLocation(target, declaration)
    const calls = type.getCallSignatures()
    // Written as declarations, so the docs highlight them as TypeScript.
    return calls.length > 0
      ? {
          kind: "function",
          signature: calls
            .map((call) => `function ${name}${checker.signatureToString(call, declaration, flags)}`)
            .join("\n"),
        }
      : { kind: "const", signature: `const ${name}: ${checker.typeToString(type, declaration, flags)}` }
  }

  const describe = (module: string, symbol: ts.Symbol): Described => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const name = symbol.getName()
    const owner = `${module}.${name}`
    const declarations = target.declarations ?? []
    const declaration = declarations[0]
    // The declaration its comment is on, for messages and examples: an overload, a merged type.
    const commented = declarations.find((node) => ts.getJSDocCommentsAndTags(node).some(ts.isJSDoc)) ?? declaration
    const text = ts.displayPartsToString(target.getDocumentationComment(checker)).trim()
    const categories = [
      ...new Set(
        target
          .getJsDocTags(checker)
          .filter((tag) => tag.name === "category")
          .map((tag) => ts.displayPartsToString(tag.text).trim()),
      ),
    ]
    if (commented !== undefined) {
      if (text === "") report(locate(commented), `${owner} has no TSDoc: say what it is and what it's for`)
      if (categories.length === 0) report(locate(commented), `${owner} has no @category`)
      if (categories.length > 1) report(locate(commented), `${owner} has more than one @category: ${categories}`)
    }
    return {
      category: categories[0] ?? "",
      entry: {
        name,
        ...kindAndSignature(name, target, declaration),
        doc: commented === undefined || text === "" ? empty : document(text, commented, owner),
      },
    }
  }

  const source = program.getSourceFile(corte)
  const root_ = source === undefined ? undefined : checker.getSymbolAtLocation(source)
  const modules: Array<Module> = (root_ === undefined ? [] : checker.getExportsOfModule(root_)).flatMap((symbol) => {
    const name = symbol.getName()
    const declaration = symbol.declarations?.[0]
    if (declaration === undefined || !ts.isNamespaceExport(declaration)) {
      if (declaration !== undefined) report(locate(declaration), `corte exports ${name}, which isn't a module`)
      return []
    }
    // `export * as Movie from "./render/movie.ts"`: its comment is the module's summary, the one
    // an editor shows over `Movie`, and its `@category` the module's place in the sidebar.
    const barrel = declaration.parent
    const comment = ts.getJSDocCommentsAndTags(barrel).filter(ts.isJSDoc).at(-1)
    const summary = ts.getTextOfJSDocComment(comment?.comment)?.trim() ?? ""
    const group = (comment?.tags ?? [])
      .filter((tag) => tag.tagName.text === "category")
      .map((tag) => ts.getTextOfJSDocComment(tag.comment)?.trim())
      .find(Schema.is(Group))
    if (summary === "") report(locate(barrel), `${name} has no summary: a TSDoc comment on its export`)
    if (group === undefined) report(locate(barrel), `${name} needs a @category of ${Group.literals.join(" or ")}`)

    const entries = checker
      .getExportsOfModule(checker.getAliasedSymbol(symbol))
      .filter((member) => !member.getName().endsWith("_base"))
      .map((member) => describe(name, member))
    // The module's own categories first, in the order it first exports one of each; then what
    // supports them, in `supporting` order, errors last.
    const categories = [...new Set(entries.map(({ category }) => category))].sort(
      (a, b) => supporting.indexOf(a) - supporting.indexOf(b),
    )
    return [
      {
        slug: name.toLowerCase(),
        name,
        group: group ?? "authoring",
        summary: summary === "" ? empty : document(summary, barrel, name),
        categories: categories.map((category) => ({
          name: category,
          entries: entries
            .filter((entry) => entry.category === category)
            .map(({ entry }) => entry)
            .sort((a, b) => a.name.localeCompare(b.name)),
        })),
      },
    ]
  })
  modules.sort((a, b) => a.name.localeCompare(b.name))

  // The guides' code blocks are examples too: each is whole, imports included, and compiles as one.
  const guides = path.join(root, "apps/docs/src/content")
  for (const name of (yield* fs.readDirectory(guides)).filter((name) => name.endsWith(".md")).sort()) {
    const file = path.join("apps/docs/src/content", name)
    const text = yield* fs.readFileString(path.join(root, file))
    for (const match of text.matchAll(exampleBlock)) {
      const line = text.slice(0, match.index).split("\n").length
      examples.push({ code: match[1] ?? "", at: { file, line }, owner: `guide ${name}` })
    }
  }

  // Each example compiles on its own, against corte as a film imports it: from "corte".
  const files = new Map(examples.map((example, index) => [path.join(root, "scripts/examples", `${index}.ts`), example]))
  const host = ts.createCompilerHost(options)
  const checked = ts.createProgram({
    rootNames: [...files.keys()],
    options,
    oldProgram: program,
    host: {
      ...host,
      fileExists: (file) => files.has(file) || host.fileExists(file),
      readFile: (file) => files.get(file)?.code ?? host.readFile(file),
      getSourceFile: (file, language, onError, create) => {
        const example = files.get(file)
        return example === undefined
          ? host.getSourceFile(file, language, onError, create)
          : ts.createSourceFile(file, example.code, language)
      },
    },
  })
  for (const [file, example] of files) {
    const source = checked.getSourceFile(file)
    if (source === undefined) continue
    for (const diagnostic of [...checked.getSyntacticDiagnostics(source), ...checked.getSemanticDiagnostics(source)]) {
      const line = diagnostic.start === undefined ? 0 : source.getLineAndCharacterOfPosition(diagnostic.start).line
      report(
        { file: example.at.file, line: example.at.line + 1 + line },
        `${example.owner}: example: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
      )
    }
  }

  // Written even when incomplete, so the docs site still builds what there is.
  const output = path.join(root, "apps/docs/src/generated/api.json")
  yield* fs.makeDirectory(path.dirname(output), { recursive: true })
  yield* fs.writeFileString(output, `${yield* Schema.encodeEffect(ReferenceJson)(modules)}\n`)
  const count = modules.reduce(
    (total, module) => total + module.categories.reduce((sum, category) => sum + category.entries.length, 0),
    0,
  )
  yield* Console.log(`API reference: ${modules.length} modules, ${count} exports, ${examples.length} examples`)
  if (problems.length > 0) {
    yield* Console.error(problems.join("\n"))
    return yield* new IncompleteReferenceError({
      message: `${problems.length === 1 ? "A problem" : `${problems.length} problems`} in corte's TSDoc, listed above: fix them where they point`,
    })
  }
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
