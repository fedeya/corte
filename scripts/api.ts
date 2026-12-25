import { BunRuntime, BunServices } from "@effect/platform-bun"
import type * as Markdown from "effect/ui/html/Markdown"
import * as MarkdownParser from "effect/ui/html/MarkdownParser"
import { Console, Effect, FileSystem, Path, Predicate, Result, Schema, Stdio } from "effect"
import { format } from "oxfmt"
import ts from "typescript"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { measureSearch } from "./docs-queries.ts"
import { exampleGraph } from "./example-graph.ts"
import { type Entry, Group, type Module, ReferenceJson } from "../apps/docs/src/reference.ts"
import * as Docs from "../packages/cli/src/docs.ts"

// Reads corte with the TypeScript compiler and writes the docs site's API reference: every module
// `corte` exports, with the summary its barrel comment gives, and every export of each, with its
// kind, signature, TSDoc and `@category`. TSDoc is Markdown, and each `ts` code block in it is an
// example, type-checked as a module of its own that imports `corte-video`, as is each `ts` block of
// the docs site's guides and of the skills corte ships. It fails, listing what's missing, when a
// module or an export has no TSDoc or category, or an example doesn't compile.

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
  readonly context: string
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
// A skill's blocks may sit in a list item, indented: the block closes at its opening's indent.
const indentedBlock = /^( *)```(?:ts|typescript)\b[^\n]*\n([\s\S]*?)^\1```/gm

const empty: Markdown.Document = { blocks: [] }

// Categories that every module may have, as Effect names them, shown after the module's own.
const supporting = ["models", "services", "layers", "type-level", "guards", "symbols", "errors"]

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const kitEntry = path.join(root, "packages/corte/src/kit.ts")
  const { version } = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({ version: Schema.String })))(
    yield* fs.readFileString(path.join(root, "packages/corte/package.json")),
  )
  const entryPoints = [path.join(root, "packages/corte/src/index.ts"), kitEntry]

  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )
  // An example is a module of its own: what it declares and never uses is still the example.
  const options: ts.CompilerOptions = { ...config?.options, noUnusedLocals: false, noUnusedParameters: false }
  const args = yield* (yield* Stdio.Stdio).args
  const lookup = args[0] === "--lookup" && args[1] && args[2] ? { snapshot: args[1], output: args[2] } : undefined
  const relative = (file: string) => path.relative(root, file)
  // The local graph includes unfinished work. Only versioned examples belong in the distribution.
  const local = (config?.fileNames ?? []).filter((file) => relative(file).startsWith("examples" + path.sep)).sort()
  const tracked = new Set<string>()
  if (!lookup && (yield* fs.exists(path.join(root, ".git")))) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const list = yield* spawner.string(ChildProcess.make("git", ["ls-files", "-z", "--", "examples"], { cwd: root }))
    for (const name of list.split("\0")) tracked.add(name)
  }
  const films = lookup ? local : local.filter((file) => tracked.has(relative(file).replaceAll("\\", "/")))
  const graphOptions = { entryPoints, relative, kitEntry }
  if (lookup && (yield* fs.exists(lookup.snapshot))) {
    const saved = yield* Schema.decodeEffect(Docs.SnapshotJson)(yield* fs.readFileString(lookup.snapshot))
    const filmProgram = ts.createProgram([...entryPoints, ...films], options)
    const graph = exampleGraph(filmProgram, { ...graphOptions, films, members: new Map(Object.entries(saved.members)) })
    return yield* fs.writeFileString(lookup.output, yield* Schema.encodeEffect(Docs.FilmsJson)(graph))
  }
  const program = ts.createProgram(entryPoints, options)
  const checker = program.getTypeChecker()
  // Short names: `MissingAsset`, not `import("./rasterizer.ts").MissingAsset`.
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
      examples.push({
        context: text.split("```")[0] ?? "",
        code: match[1] ?? "",
        at: { file: at.file, line: openings[index] ?? at.line },
        owner,
      })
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
    if (calls.length > 0) {
      return { kind: "function", signature: calls.map((call) => functionSignature(name, call, declaration)).join("\n") }
    }
    // A Schema's own type spells out every schema inside it: what a reader needs is the kind of
    // Schema it is and the values it decodes to, with the types corte names called by their names.
    const written = checker.typeToString(type, declaration, flags)
    const values = valuesOf(type)
    if (values === undefined) return { kind: "const", signature: `const ${name}: ${show(type, declaration, 1)}` }
    const kind = written.length > 60 ? written.replace(/<[\s\S]*$/, "<…>") : written
    const shown = show(values, declaration, 0)
    // Values that are plain strings or numbers need no type of their own to say so.
    if (["string", "number", "boolean"].includes(shown)) return { kind: "const", signature: `const ${name}: ${kind}` }
    // A Schema usually has a type of its name for its values; one that hasn't says whose they are.
    const alias = target.flags & ts.SymbolFlags.Type ? name : `${name}Type`
    const label = alias === name ? `${name}'s values` : `typeof ${name}.Type`
    return { kind: "const", signature: `const ${name}: ${kind}\n\n// ${label}\ntype ${alias} = ${shown}` }
  }

  /** The type of the values a Schema decodes to, or nothing for a value that isn't a Schema. */
  const valuesOf = (type: ts.Type): ts.Type | undefined => {
    const decoded = checker.getPropertyOfType(type, "Type")
    return decoded === undefined || checker.getPropertyOfType(type, "ast") === undefined
      ? undefined
      : checker.getTypeOfSymbol(decoded)
  }

  // The types corte exports, by identity, and the module whose export is being described: a type is
  // called by its name, qualified when it's another module's, `Scene.Paint`, instead of spelled out.
  const known = new Map<ts.Type, { readonly module: string; readonly name: string }>()
  let describing = ""
  const nameOf = (type: ts.Type) => {
    const found = known.get(type)
    return found === undefined ? undefined : found.module === describing ? found.name : `${found.module}.${found.name}`
  }

  const isObject = (type: ts.Type): type is ts.ObjectType => (type.flags & ts.TypeFlags.Object) !== 0
  // Arrays, tuples and generic interfaces, `Component.SharedKey<"TimeProvider", Now>`.
  const isReference = (type: ts.Type): type is ts.TypeReference =>
    isObject(type) && (type.objectFlags & ts.ObjectFlags.Reference) !== 0

  const isTuple = (type: ts.GenericType): type is ts.TupleType => "elementFlags" in type
  const nodeFlags =
    ts.NodeBuilderFlags.NoTruncation |
    ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope |
    ts.NodeBuilderFlags.IgnoreErrors

  /** A type as TypeScript, its parts that corte names by their names; the outermost spelled out at depth 0. */
  const show = (type: ts.Type, at: ts.Node, depth: number): string => {
    const named = depth === 0 ? undefined : nameOf(type)
    if (named !== undefined) return named
    if (depth > 6) return checker.typeToString(type, at, flags)
    const inner = (part: ts.Type) => show(part, at, depth + 1)
    if (type.isUnion()) {
      // A boolean is a union of true and false, as TypeScript keeps it.
      const parts = type.types.map(inner)
      const merged =
        parts.includes("true") && parts.includes("false")
          ? ["boolean", ...parts.filter((part) => part !== "true" && part !== "false")]
          : parts
      return [...new Set(merged)].join(" | ")
    }
    if (isReference(type) && checker.isArrayType(type)) {
      const [element] = checker.getTypeArguments(type)
      const array = type.target.symbol.getName() === "ReadonlyArray" ? "ReadonlyArray" : "Array"
      return element === undefined ? checker.typeToString(type, at, flags) : `${array}<${inner(element)}>`
    }
    if (isReference(type) && checker.isTupleType(type) && isTuple(type.target)) {
      // Each element as it's marked: optional, `T?`, the rest, `...Array<T>`, or spread, `...T`.
      const { elementFlags, readonly } = type.target
      const elements = checker.getTypeArguments(type).map((element, index) => {
        const flag = elementFlags[index] ?? ts.ElementFlags.Required
        if (flag & ts.ElementFlags.Rest) return `...Array<${inner(element)}>`
        if (flag & ts.ElementFlags.Variadic) return `...${inner(element)}`
        return flag & ts.ElementFlags.Optional ? `${inner(element)}?` : inner(element)
      })
      return `${readonly ? "readonly " : ""}[${elements.join(", ")}]`
    }
    const alias = type.aliasSymbol
    if (alias !== undefined && type.aliasTypeArguments !== undefined && type.aliasTypeArguments.length > 0) {
      const head = checker.typeToString(type, at, flags).replace(/<[\s\S]*$/, "")
      return `${head}<${type.aliasTypeArguments.map(inner).join(", ")}>`
    }
    if (isReference(type)) {
      const args = checker.getTypeArguments(type)
      if (args.length > 0) {
        const head = checker.typeToString(type, at, flags).replace(/<[\s\S]*$/, "")
        return `${head}<${args.map(inner).join(", ")}>`
      }
    }
    const anonymous =
      isObject(type) &&
      (type.objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped)) !== 0 &&
      type.getCallSignatures().length === 0 &&
      alias === undefined
    if (!anonymous) return checker.typeToString(type, at, flags)
    // Which fields are readonly, as TypeScript's own printer marks them: a mapped type's fields
    // have no declaration of their own to read it from.
    const node = checker.typeToTypeNode(type, at, nodeFlags)
    const readonly = new Set(
      node !== undefined && ts.isTypeLiteralNode(node)
        ? node.members.flatMap((member) =>
            ts.isPropertySignature(member) &&
            member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword) === true &&
            (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
              ? [member.name.text]
              : [],
          )
        : [],
    )
    const properties = checker.getPropertiesOfType(type)
    const indexInfos = checker.getIndexInfosOfType(type)
    // An object whose every field is readonly, as nearly all of corte's are, is written
    // `Readonly<{ … }>`: the same type, with `readonly` said once rather than on every line.
    const allReadonly =
      properties.length + indexInfos.length > 0 &&
      properties.every((property) => readonly.has(property.name)) &&
      indexInfos.every((index) => index.isReadonly)
    const modifier = (isReadonly: boolean) => (isReadonly && !allReadonly ? "readonly " : "")
    const fields = properties.map((property) => {
      const optional = property.flags & ts.SymbolFlags.Optional
      // An optional field's `| undefined` goes with its `?`; `unknown` without it would read `{}`.
      const declared = checker.getTypeOfSymbolAtLocation(property, at)
      const value =
        optional && (declared.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) === 0
          ? checker.getNonNullableType(declared)
          : declared
      const key = /^[A-Za-z_$][\w$]*$/.test(property.name) ? property.name : JSON.stringify(property.name)
      return `${modifier(readonly.has(property.name))}${key}${optional ? "?" : ""}: ${inner(value)}`
    })
    // A record's keys are an index signature, not properties: `{ [key: string]: T }`.
    const indexes = indexInfos.map((index) => {
      const key = checker.typeToString(index.keyType, at, flags)
      return `${modifier(index.isReadonly)}[key: ${key}]: ${inner(index.type)}`
    })
    const object = `{ ${[...indexes, ...fields].join("; ")} }`
    return allReadonly ? `Readonly<${object}>` : object
  }

  // A parameter written as a pattern, `{ fontSize, fill }`, is printed as `options`: its type says the rest.
  const printer = ts.createPrinter({ removeComments: true })
  // A long list of type parameters, one a line, buries the parameters: past a line's worth, each is
  // its name alone, without its bound or default, as a reader calling the function passes none.
  const briefly = (
    parameters: ts.NodeArray<ts.TypeParameterDeclaration> | undefined,
    source: ts.SourceFile,
  ): ReadonlyArray<ts.TypeParameterDeclaration> | undefined => {
    if (parameters === undefined) return undefined
    const written = parameters.map((parameter) => printer.printNode(ts.EmitHint.Unspecified, parameter, source))
    return written.join(", ").length <= 60
      ? parameters
      : parameters.map((parameter) => ts.factory.createTypeParameterDeclaration(undefined, parameter.name))
  }
  const functionSignature = (name: string, call: ts.Signature, declaration: ts.Declaration): string => {
    const node = checker.signatureToSignatureDeclaration(
      call,
      ts.SyntaxKind.FunctionDeclaration,
      declaration,
      nodeFlags,
    )
    if (node === undefined || !ts.isFunctionDeclaration(node)) {
      return `function ${name}${checker.signatureToString(call, declaration, flags)}`
    }
    const named = ts.factory.updateFunctionDeclaration(
      node,
      node.modifiers,
      node.asteriskToken,
      ts.factory.createIdentifier(name),
      briefly(node.typeParameters, declaration.getSourceFile()),
      node.parameters.map((parameter) =>
        ts.isIdentifier(parameter.name)
          ? parameter
          : ts.factory.updateParameterDeclaration(
              parameter,
              parameter.modifiers,
              parameter.dotDotDotToken,
              "options",
              parameter.questionToken,
              parameter.type,
              undefined,
            ),
      ),
      node.type,
      undefined,
    )
    return printer.printNode(ts.EmitHint.Unspecified, named, declaration.getSourceFile()).replace(/;$/, "")
  }

  // What goes inside an export, for `corte docs`: the fields of a Schema or an options object, the
  // tags on `h`, the methods on what a tag makes, each with its own TSDoc. Only what corte declares
  // is listed, not what Effect UI or TypeScript's own types add. Each kind of inside is written
  // once, by key, and shared by every member that holds one.
  const packagesFolder = path.join(root, "packages") + path.sep
  const inCorte = (symbol: ts.Symbol) =>
    (symbol.declarations ?? []).some((node) => {
      const file = node.getSourceFile().fileName
      return file.startsWith(packagesFolder) && !file.includes(`${path.sep}node_modules${path.sep}`)
    })
  const hidden = (name: string) => name.startsWith("~") || name.startsWith("__@") || name === "pipe"
  // An optional never field forbids an option. Preserve a real definition from any union arm.
  const forbidden = (property: ts.Symbol) => {
    const flags = checker.getTypeOfSymbol(property).flags
    return (
      (flags & ts.TypeFlags.Never) !== 0 ||
      ((property.flags & ts.SymbolFlags.Optional) !== 0 && (flags & ts.TypeFlags.Undefined) !== 0)
    )
  }
  /**
   * The members corte declares on these types, by name: of a union's arms or an overload's
   * parameters, each once, as the arm that takes it says, never as one that rules it out (`never`).
   */
  const propertiesOf = (types: ReadonlyArray<ts.Type>): ReadonlyArray<ts.Symbol> => {
    const all = types.flatMap((type) =>
      type.isUnion()
        ? type.types.flatMap((part) => checker.getPropertiesOfType(part))
        : checker.getPropertiesOfType(type),
    )
    const byName = new Map<string, ts.Symbol>()
    for (const property of all) {
      if (!inCorte(property) || hidden(property.name)) continue
      if (!byName.has(property.name) && !forbidden(property)) byName.set(property.name, property)
    }
    return [...byName.values()]
  }
  // A flat list would tell an author a gradient sky accepts a panorama's strength. Find
  // the field whose literal values identify the arms, and label only arm-specific members.
  const variantsOf = (types: ReadonlyArray<ts.Type>) => {
    const arms = types.flatMap((type) => (type.isUnion() ? type.types : [type]))
    const first = arms[0]
    if (!first || arms.length < 2) return undefined
    for (const field of checker.getPropertiesOfType(first)) {
      if (hidden(field.name) || !checker.getTypeOfSymbol(field).isStringLiteral()) continue
      const variants = arms.flatMap((arm) => {
        const tag = checker.getPropertyOfType(arm, field.name)
        if (!tag || tag.flags & ts.SymbolFlags.Optional) return []
        const literal = checker.getTypeOfSymbol(tag)
        return literal.isStringLiteral() ? [{ arm, value: JSON.stringify(literal.value) }] : []
      })
      if (variants.length !== arms.length || new Set(variants.map(({ value }) => value)).size !== arms.length) continue
      return {
        name: field.name,
        values: variants.map(({ value }) => value).join(" | "),
        condition: (name: string) => {
          const allowed = variants.filter(({ arm }) => {
            const member = checker.getPropertyOfType(arm, name)
            return member !== undefined && !forbidden(member)
          })
          return allowed.length === arms.length
            ? undefined
            : `${field.name} = ${allowed.map(({ value }) => value).join(" | ")}`
        },
      }
    }
    return undefined
  }
  const elementOf = (type: ts.Type) => {
    const value = checker.getNonNullableType(type)
    if (isReference(value) && (checker.isArrayType(value) || checker.isTupleType(value))) {
      const [element] = checker.getTypeArguments(value)
      return element === undefined ? value : checker.getNonNullableType(element)
    }
    return value
  }
  /** What goes inside a value: the members of some types, or a call's parameters, each listed. */
  type Subject =
    | { readonly _tag: "Types"; readonly types: ReadonlyArray<ts.Type> }
    | { readonly _tag: "Call"; readonly calls: ReadonlyArray<ts.Signature> }
  const ofTypes = (...types: ReadonlyArray<ts.Type>): Subject => ({ _tag: "Types", types })
  /**
   * What goes inside a value of this type: its own members, or else what a call of it is given. A
   * method of a builder that makes something new, `h.mesh(model)`, has what it makes inside; one
   * that gives the builder back, `.style(…)`, what it's given. A call of one parameter has that
   * parameter's members inside, merged across its overloads; a call of several lists them, each
   * with its own, so a name doesn't change with how many of them have fields.
   */
  const subjectOf = (type: ts.Type, owner?: ts.Type): Subject | undefined => {
    const value = elementOf(type)
    if (propertiesOf([value]).length > 0) return ofTypes(value)
    const calls = value.getCallSignatures()
    if (owner !== undefined) {
      const builder = new Set(propertiesOf([owner]).map((property) => property.name))
      for (const call of calls) {
        const made = call.getReturnType()
        const names = propertiesOf([made]).map((property) => property.name)
        const chained = names.length > 0 && names.every((name) => builder.has(name))
        if (names.length > 0 && !chained && !/\bThis\b/.test(checker.typeToString(made))) return ofTypes(made)
      }
    }
    const parameters = calls.flatMap((call) => call.getParameters())
    const given = parameters.map((parameter) => elementOf(checker.getTypeOfSymbol(parameter)))
    if (propertiesOf(given).length === 0) return undefined
    return calls.some((call) => call.getParameters().length > 1) ? { _tag: "Call", calls } : ofTypes(...given)
  }
  // A type's identity, to write each inside once.
  const typeIds = new Map<ts.Type, number>()
  const identity = (types: ReadonlyArray<ts.Type>) =>
    types
      .map((type) => {
        const known = typeIds.get(type)
        if (known !== undefined) return known
        typeIds.set(type, typeIds.size)
        return typeIds.size - 1
      })
      .join("+")
  const insides = new Map<string, string>()
  const types: Record<string, ReadonlyArray<Docs.Member>> = {}
  const searchTerms = (...symbols: ReadonlyArray<ts.Symbol>) => {
    const also = symbols
      .flatMap((symbol) => symbol.getJsDocTags(checker))
      .filter((tag) => tag.name === "also")
      .flatMap((tag) => ts.displayPartsToString(tag.text).split(","))
      .map((term) => term.trim())
      .filter((term) => term !== "")
    return also.length === 0 ? {} : { also: [...new Set(also)] }
  }
  // Where each member of an inside is declared, for the check that the vocabulary is documented.
  const declaredAt = new Map<string, ReadonlyArray<{ readonly name: string; readonly at: Location }>>()
  const undocumented = new Set<string>()
  const checkedMembers = new Set<string>()
  // Types as the reference writes them: the ones corte exports by their public names, `Moment.Span`.
  // A type too long to read on a line, a tree of every node a scene holds, is written by its alias,
  // as TypeScript shortens it: what goes inside it is listed under it anyway.
  const readable = 300
  const written = (type: ts.Type, at: ts.Node) => {
    const shown = show(type, at, 1)
    if (shown.length <= readable) return shown
    const aliased = checker.typeToString(type, at, ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope)
    return aliased.length <= readable ? aliased : `${aliased.slice(0, readable)}…`
  }
  const memberSignature = (property: ts.Symbol, type: ts.Type, owner: ReadonlyArray<ts.Type>, at: ts.Node) => {
    const value = checker.getNonNullableType(type)
    // A builder's method gives back the builder: its return says nothing a reader needs.
    const builders = owner.map((each) => checker.typeToString(each, at, flags).replace(/<[\s\S]*$/, ""))
    const calls = value.getCallSignatures()
    if (calls.length > 0 && propertiesOf([value]).length === 0) {
      return calls
        .map((call) => {
          const parameters = call.getParameters().map((parameter) => {
            const declaration = parameter.valueDeclaration
            const optional =
              declaration !== undefined && ts.isParameter(declaration) && declaration.questionToken !== undefined
            const rest = declaration !== undefined && ts.isParameter(declaration) && declaration.dotDotDotToken
            return `${rest ? "..." : ""}${parameter.name}${optional ? "?" : ""}: ${written(checker.getTypeOfSymbol(parameter), at)}`
          })
          const made = call.getReturnType()
          const returned = written(made, at)
          const chained =
            builders.some((builder) => checker.typeToString(made, at, flags).startsWith(builder)) ||
            /\bThis\b/.test(checker.typeToString(made, at, flags))
          return `${property.name}(${parameters.join(", ")})${chained ? "" : `: ${returned}`}`
        })
        .join("\n")
    }
    const optional = property.flags & ts.SymbolFlags.Optional ? "?" : ""
    return `${property.name}${optional}: ${written(value, at)}`
  }
  // Insides that aren't a type of their own: a call's parameters, an export's namespace beside its value.
  let synthetic = 0
  const listed = (members: ReadonlyArray<Docs.Member>) => {
    const key = `s${synthetic++}`
    types[key] = members
    return key
  }
  // Follow each named parameter across every overload. A JavaScript source's options
  // include draw, a shader's include sksl, and a lookup of options must reach both.
  const parametersOf = (calls: ReadonlyArray<ts.Signature>, owner: string, at: ts.Node, depth: number) => {
    const parameters = calls.flatMap((call) => call.getParameters())
    const names = new Set(parameters.map((parameter) => parameter.name))
    return listed(
      [...names].map((name) => {
        const variants = parameters.filter((parameter) => parameter.name === name)
        const types = variants.map((parameter) => checker.getTypeOfSymbol(parameter))
        const signatures = new Set(types.map((type) => written(type, at)))
        const docs = variants.map((parameter) =>
          ts.displayPartsToString(parameter.getDocumentationComment(checker)).trim(),
        )
        const inside = insideOf(ofTypes(...types.map(elementOf)), `${owner}.${name}`, at, depth + 1)
        return {
          name,
          ...searchTerms(...variants),
          signature: [...signatures].map((signature) => `${name}: ${signature}`).join("\n"),
          doc: [...new Set(docs.filter((doc) => doc !== ""))].join("\n\n"),
          ...(inside === undefined ? {} : { inside }),
        }
      }),
    )
  }
  const insideOf = (subject: Subject | undefined, owner: string, at: ts.Node, depth: number): string | undefined => {
    if (subject === undefined || depth > 6) return undefined
    if (subject._tag === "Call") return parametersOf(subject.calls, owner, at, depth)
    const id = identity(subject.types)
    const known = insides.get(id)
    if (known !== undefined) return known
    const properties = propertiesOf(subject.types)
    if (properties.length === 0) return undefined
    const key = `${insides.size}`
    insides.set(id, key)
    types[key] = []
    declaredAt.set(
      key,
      properties.map((property) => ({
        name: property.name,
        at: locate(property.valueDeclaration ?? property.declarations?.[0] ?? at),
      })),
    )
    const variants = variantsOf(subject.types)
    types[key] = properties.map((property) => {
      const declaration = property.valueDeclaration ?? property.declarations?.[0] ?? at
      const name = `${owner}.${property.name}`
      const text = ts.displayPartsToString(property.getDocumentationComment(checker)).trim()
      const where = locate(declaration)
      const place = `${where.file}:${where.line}`
      if (text === "") undocumented.add(place)
      // A member's examples are checked once, however many insides it's reached from.
      else if (!checkedMembers.has(place)) {
        checkedMembers.add(place)
        document(text, declaration, name)
      }
      const propertyType = checker.getTypeOfSymbol(property)
      const own = subject.types.length === 1 ? subject.types[0] : undefined
      const inside = insideOf(subjectOf(propertyType, own), name, declaration, depth + 1)
      const when = variants?.condition(property.name)
      return {
        name: property.name,
        ...searchTerms(property),
        ...(when === undefined ? {} : { when }),
        signature:
          variants?.name === property.name
            ? `${property.name}: ${variants.values}`
            : memberSignature(property, propertyType, subject.types, declaration),
        doc: text,
        ...(inside === undefined ? {} : { inside }),
      }
    })
    return key
  }
  /** What goes inside an export: a Schema's values, a type's members, or what a function is given. */
  const insideOfExport = (
    owner: string,
    target: ts.Symbol,
    declaration: ts.Declaration | undefined,
  ): string | undefined => {
    if (declaration === undefined || ts.isClassDeclaration(declaration)) return undefined
    if (
      target.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface) &&
      !(target.flags & ts.SymbolFlags.Value)
    ) {
      return insideOf(subjectOf(checker.getDeclaredTypeOfSymbol(target)), owner, declaration, 0)
    }
    const type = checker.getTypeOfSymbolAtLocation(target, declaration)
    const value = insideOf(subjectOf(valuesOf(type) ?? type), owner, declaration, 0)
    // A value with a namespace of its own, `Speech.Voice` and `Speech.Voice.SayOptions`: both inside.
    const namespace = target.flags & ts.SymbolFlags.Namespace ? checker.getExportsOfModule(target) : []
    if (namespace.length === 0) return value
    const members = namespace.map((member) => {
      const aliased = member.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(member) : member
      const memberDeclaration = aliased.declarations?.[0]
      const inside = insideOfExport(`${owner}.${member.name}`, aliased, memberDeclaration)
      return {
        name: member.name,
        ...searchTerms(aliased),
        signature: kindAndSignature(member.name, aliased, memberDeclaration).signature,
        doc: ts.displayPartsToString(aliased.getDocumentationComment(checker)).trim(),
        ...(inside === undefined ? {} : { inside }),
      }
    })
    return listed([...(value === undefined ? [] : (types[value] ?? [])), ...members])
  }
  // Connect exact public input and result types, without suggesting that all structurally
  // compatible objects, or the different instantiations of a generic, are interchangeable.
  const connections: Record<string, { accepts: Array<string>; returns: Array<string> }> = {}
  const connect = (owner: string, symbol: ts.Symbol) => {
    if (!symbol.valueDeclaration) return
    const accepts = new Set<string>()
    const returns = new Set<string>()
    const add = (to: Set<string>, type: ts.Type) => {
      const entry = known.get(checker.getNonNullableType(type))
      if (entry) to.add(`${entry.module}.${entry.name}`)
    }
    for (const call of checker.getTypeOfSymbol(symbol).getCallSignatures()) {
      for (const parameter of call.getParameters()) add(accepts, checker.getTypeOfSymbol(parameter))
      add(returns, call.getReturnType())
    }
    if (accepts.size || returns.size) connections[owner] = { accepts: [...accepts], returns: [...returns] }
  }
  const cliEntries = new Map<string, Pick<Docs.Entry, "doc" | "also" | "inside">>()

  const describe = (module: string, symbol: ts.Symbol): Described => {
    describing = module
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const name = symbol.getName()
    const owner = `${module}.${name}`
    connect(owner, target)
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
    const inside = insideOfExport(owner, target, declaration)
    cliEntries.set(owner, { doc: text, ...searchTerms(target), ...(inside === undefined ? {} : { inside }) })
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

  const namespaces = entryPoints.flatMap((file) => {
    const source = program.getSourceFile(file)
    const entry = source && checker.getSymbolAtLocation(source)
    if (entry === undefined) {
      report({ file, line: 1 }, "Missing public entry point")
      return []
    }
    return checker.getExportsOfModule(entry).map((symbol) => ({ symbol, kit: file === kitEntry }))
  })
  // Every type corte names, before any is described: a type and the values of a Schema of one name.
  for (const { symbol } of namespaces) {
    if (!(symbol.flags & ts.SymbolFlags.Alias)) continue
    for (const member of checker.getExportsOfModule(checker.getAliasedSymbol(symbol))) {
      const target = member.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(member) : member
      const entry = { module: symbol.getName(), name: member.getName() }
      // Only shapes are named: a Schema of numbers doesn't make `number` its own.
      const name = (type: ts.Type | undefined) => {
        if (type === undefined || known.has(type)) return
        if (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) known.set(type, entry)
        else if (type.isUnion() && type.types.some((part) => part.flags & ts.TypeFlags.Object)) known.set(type, entry)
      }
      if (target.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface)) {
        name(checker.getDeclaredTypeOfSymbol(target))
      }
      if (target.flags & ts.SymbolFlags.Variable) name(valuesOf(checker.getTypeOfSymbol(target)))
    }
  }
  const summaries = new Map<string, string>()
  const modules: Array<Module> = namespaces.flatMap(({ symbol, kit }) => {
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
    summaries.set(name, summary)
    if (summary === "") report(locate(barrel), `${name} has no summary: a TSDoc comment on its export`)
    if (group === undefined) report(locate(barrel), `${name} needs a @category of ${Group.literals.join(" or ")}`)

    if (group !== undefined && (group === "kit") !== kit) {
      report(
        locate(barrel),
        `${name} belongs in ${group === "kit" ? "corte-video/kit" : "corte-video"} according to its @category`,
      )
    }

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
  // What the guides and the skills write, for the check that every API name in them is one `corte docs` finds.
  const beforeBlock = (text: string, start: number) =>
    text
      .slice(0, start)
      .trim()
      .split(/\n\s*\n/)
      .at(-1) ?? ""
  const writings: Array<{ readonly file: string; readonly text: string }> = []
  const guides = path.join(root, "apps/docs/src/content")
  for (const name of (yield* fs.readDirectory(guides)).filter((name) => name.endsWith(".md")).sort()) {
    const file = path.join("apps/docs/src/content", name)
    const text = yield* fs.readFileString(path.join(root, file))
    writings.push({ file, text })
    for (const match of text.matchAll(exampleBlock)) {
      const line = text.slice(0, match.index).split("\n").length
      examples.push({
        code: match[1] ?? "",
        context: beforeBlock(text, match.index),
        at: { file, line },
        owner: `guide ${name}`,
      })
    }
  }

  // So are the skills' corte ships, which agents copy from: a block that no longer compiles teaches
  // an API that's gone.
  const skills = path.join(root, "skills")
  for (const name of (yield* fs.readDirectory(skills, { recursive: true }))
    .filter((name) => name.endsWith(".md"))
    .sort()) {
    const file = path.join("skills", name)
    const text = yield* fs.readFileString(path.join(root, file))
    writings.push({ file, text })
    for (const match of text.matchAll(indentedBlock)) {
      const indent = match[1] ?? ""
      const line = text.slice(0, match.index).split("\n").length
      const code = (match[2] ?? "")
        .split("\n")
        .map((each) => (each.startsWith(indent) ? each.slice(indent.length) : each))
        .join("\n")
      examples.push({ code, context: beforeBlock(text, match.index), at: { file, line }, owner: `skill ${name}` })
    }
  }

  // Each example compiles on its own against the same public entry points a film uses.
  const files = new Map(examples.map((example, index) => [path.join(root, "scripts/examples", `${index}.ts`), example]))
  const host = ts.createCompilerHost(options)
  const checked = ts.createProgram({
    rootNames: [...files.keys(), ...entryPoints, ...films],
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

  // Signatures broken into lines as the repo formats code, narrower than its code is, to fit the
  // page. A function or a const is declared to be formatted, since it has no body; an elided type
  // argument is a name meanwhile.
  // The formatter puts a list that doesn't fit one line one item a line: a function's type
  // parameters, or the arguments of a type with many, run to dozens of lines of single names.
  // Runs of three or more lines that are each a bare name, or each a literal of a union, `| "fade"`,
  // at one indent, fill lines of 80 columns.
  const bare = /^(\s*)(\| )?(?:"[^"]*"|[\w.]+),?$/
  const runOf = (line: string | undefined) => {
    const match = bare.exec(line ?? "")
    return match === null ? undefined : `${match[1] ?? ""}${match[2] ?? ""}`
  }
  const fill = (code: string): string => {
    const lines = code.split("\n")
    const out: Array<string> = []
    let index = 0
    while (index < lines.length) {
      const run = runOf(lines[index])
      const indent = run?.replace(/\| $/, "")
      let end = index
      while (run !== undefined && end < lines.length && runOf(lines[end]) === run) end++
      if (indent === undefined || end - index < 3) {
        out.push(lines[index] ?? "")
        index++
        continue
      }
      let line = ""
      for (const name of lines.slice(index, end).map((each) => each.trim())) {
        if (line !== "" && indent.length + line.length + 1 + name.length > 80) {
          out.push(indent + line)
          line = name
        } else {
          line = line === "" ? name : `${line} ${name}`
        }
      }
      out.push(indent + line)
      index = end
    }
    return out.join("\n")
  }
  const tidy = Effect.fnUntraced(function* (entry: Entry) {
    if (entry.kind !== "function" && entry.kind !== "const") return entry
    const declared = entry.signature.replaceAll("<…>", "<Elided>").replaceAll(/^(function|const) /gm, "declare $1 ")
    const result = yield* Effect.promise(() =>
      format("signature.ts", declared, { printWidth: 80, semi: false, objectWrap: "collapse" }),
    )
    if (result.errors.length > 0) return entry
    const signature = fill(
      result.code
        .trimEnd()
        .replaceAll(/^declare /gm, "")
        .replaceAll("<Elided>", "<…>"),
    )
    return { ...entry, signature }
  })
  const tidied: Array<Module> = yield* Effect.forEach(modules, (module) =>
    Effect.map(
      Effect.forEach(module.categories, (category) =>
        Effect.map(Effect.forEach(category.entries, tidy), (entries) => ({ ...category, entries })),
      ),
      (categories) => ({ ...module, categories }),
    ),
  )

  // Written even when incomplete, so the docs site still builds what there is.
  const output = path.join(root, "apps/docs/src/generated/api.json")
  if (!lookup) {
    yield* fs.makeDirectory(path.dirname(output), { recursive: true })
    yield* fs.writeFileString(output, `${yield* Schema.encodeEffect(ReferenceJson)(tidied)}\n`)
  }
  // The same reference for `corte docs`, with each TSDoc as the Markdown it's written in and what
  // goes inside each export. The package ships it beside the CLI.
  const base = {
    corte: version,
    connections,
    modules: tidied.map((module) => ({
      name: module.name,
      group: module.group,
      summary: summaries.get(module.name) ?? "",
      categories: module.categories.map((category) => ({
        name: category.name,
        entries: category.entries.map((entry) => {
          const cli = cliEntries.get(`${module.name}.${entry.name}`)
          return { name: entry.name, kind: entry.kind, signature: entry.signature, ...(cli ?? { doc: "" }) }
        }),
      })),
    })),
    types,
  }
  const members = new Map<string, string>()
  Docs.everything(base, (name, key, index) => {
    const member = declaredAt.get(key)?.[index]
    if (member === undefined) return
    const id = `${member.at.file}:${member.at.line}:${member.name}`
    // A shared declaration alone cannot tell a box from a group. Discard ambiguous paths.
    members.set(id, members.has(id) ? "" : name)
  })
  const reference: Docs.Reference = {
    ...base,
    examples: exampleGraph(checked, { ...graphOptions, snippets: files, members }),
  }
  const graph = exampleGraph(checked, { ...graphOptions, films, members })
  const docs = { ...reference, examples: [...reference.examples, ...graph] }
  // Every film writes with the views' vocabulary, a module's `H`, `h` in `Video.view` and
  // `Space.view`: each of its tags, and each method on what a tag makes, says what it does, so
  // `corte docs Video.H.rect` answers what a film can write.
  const vocabularyProblems = new Map<string, string>()
  const vocabularies = modules.flatMap((module) =>
    module.categories.some((category) => category.entries.some((entry) => entry.name === "H")) ? [module.name] : [],
  )
  for (const module of vocabularies) {
    const tags = cliEntries.get(`${module}.H`)?.inside
    if (tags === undefined) {
      report({ file: "scripts/api.ts", line: 1 }, `${module}.H has nothing inside: the vocabulary isn't found`)
      continue
    }
    const members = (key: string | undefined) =>
      key === undefined
        ? []
        : (types[key] ?? []).map((member, index) => ({ member, at: declaredAt.get(key)?.[index]?.at }))
    for (const { member: tag, at } of members(tags)) {
      const owner = `${module}.H.${tag.name}`
      if (tag.doc === "" && at !== undefined) {
        vocabularyProblems.set(`${at.file}:${at.line}`, `${owner} has no TSDoc: say what it draws and how it's used`)
      }
      for (const { member: method, at: methodAt } of members(tag.inside)) {
        if (method.doc !== "" || methodAt === undefined) continue
        const place = `${methodAt.file}:${methodAt.line}`
        if (!vocabularyProblems.has(place)) {
          vocabularyProblems.set(place, `${owner}.${method.name} has no TSDoc: say what it sets and what it takes`)
        }
      }
    }
  }
  for (const [place, message] of vocabularyProblems) problems.push(`${place}  ${message}`)

  // Every name of corte's API a skill or a guide writes in backticks, `Space.Material` or
  // `Video.H.label`, is one `corte docs` finds: a page that names what's gone, or never was, teaches it.
  const moduleNames = new Set(docs.modules.map((module) => module.name))
  for (const { file, text } of writings) {
    for (const match of text.matchAll(
      /`(?:(?:bunx )?corte docs )?([A-Z][A-Za-z0-9]*(?:\.[A-Za-z_$][\w$]*)*)(?: --full)?`/g,
    )) {
      const name = match[1] ?? ""
      // A file, `Film.ts`, isn't a name.
      if (!moduleNames.has(name.split(".")[0] ?? "") || /\.(ts|tsx|md|json|sh|png|mp4|wav)$/.test(name)) continue
      const found = Docs.find(docs, name)
      if (Result.isSuccess(found)) continue
      const line = text.slice(0, match.index).split("\n").length
      problems.push(`${file}:${line}  names ${name}, which corte docs doesn't find: ${found.failure.message}`)
    }
  }

  if (!lookup && args.includes("--search-check")) {
    const result = measureSearch(docs)
    yield* Console.log(
      `corte docs: ${result.firstPlace} in first place, ${result.hits}/${result.total} in the first five, ${result.withRetry} with a second search`,
    )
    if (result.firstPlace < 43 || result.hits < 54 || result.withRetry < 59) {
      problems.push(`Search quality fell below the baseline. Missed first searches: ${result.missed.join(", ")}`)
    }
  }
  const docsOutput = path.join(root, "packages/cli/generated", Docs.fileName)
  const docsText = `${yield* Schema.encodeEffect(Docs.ReferenceJson)(docs)}\n`
  if (!lookup) {
    yield* fs.makeDirectory(path.dirname(docsOutput), { recursive: true })
    yield* fs.writeFileString(docsOutput, docsText)
  }
  // Every install ships it: a type written out whole where its name would do once made it 93 MB.
  const mostBytes = 8_000_000
  if (!lookup && docsText.length > mostBytes) {
    problems.push(
      `${path.relative(root, docsOutput)}  is ${docsText.length} bytes, over ${mostBytes}: a member's signature is likely a type written out whole`,
    )
  }
  yield* Console.log(
    `corte docs: ${Object.keys(types).length} kinds of inside, ${undocumented.size} members without TSDoc`,
  )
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
  if (lookup) {
    const saved = yield* Schema.encodeEffect(Docs.SnapshotJson)({ reference, members: Object.fromEntries(members) })
    yield* fs.writeFileString(lookup.snapshot, saved)
    yield* fs.writeFileString(lookup.output, yield* Schema.encodeEffect(Docs.FilmsJson)(graph))
  }
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
