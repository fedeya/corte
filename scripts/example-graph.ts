import ts from "typescript"
import type * as Docs from "../packages/cli/src/docs.ts"

// Resolve the public names in the same program as the snippets. A namespace can be renamed,
// and kit recipes import from the owning package rather than the public barrel.
interface Snippet {
  readonly owner: string
  readonly context: string
  readonly at: { readonly file: string; readonly line: number }
}

type Inputs = {
  readonly entryPoints: ReadonlyArray<string>
  readonly kitEntry: string
  readonly relative: (file: string) => string
  readonly members: ReadonlyMap<string, string>
} & ({ readonly films: ReadonlyArray<string> } | { readonly snippets: ReadonlyMap<string, Snippet> })

export const exampleGraph = (program: ts.Program, inputs: Inputs) => {
  const { entryPoints, relative, members } = inputs
  const checker = program.getTypeChecker()
  const resolve = (symbol: ts.Symbol) =>
    symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const names = new Map<ts.Symbol, string>()
  const recipes = new Map<ts.Declaration, { name: string; doc: string }>()
  for (const file of entryPoints) {
    const source = program.getSourceFile(file)
    const entry = source && checker.getSymbolAtLocation(source)
    if (entry === undefined) continue
    for (const module of checker.getExportsOfModule(entry)) {
      for (const member of checker.getExportsOfModule(resolve(module))) {
        if (member.name.endsWith("_base")) continue
        const symbol = resolve(member)
        const name = `${module.name}.${member.name}`
        names.set(symbol, name)
        if ("snippets" in inputs && file === inputs.kitEntry && symbol.valueDeclaration) {
          recipes.set(symbol.valueDeclaration, {
            name,
            doc: ts.displayPartsToString(symbol.getDocumentationComment(checker)),
          })
        }
      }
    }
  }

  const memberName = (symbol: ts.Symbol) => {
    const node = symbol.valueDeclaration ?? symbol.declarations?.[0]
    if (node === undefined) return undefined
    const file = node.getSourceFile()
    const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1
    return members.get(`${relative(file.fileName)}:${line}:${symbol.name}`)
  }
  const graph: Array<Docs.Example> = []
  const record = (node: ts.Node, source: string, title: string, context: string) => {
    const uses = new Set<string>()
    const visit = (child: ts.Node) => {
      if (ts.isImportDeclaration(child) || ts.isTypeNode(child) || ts.isExportDeclaration(child)) return
      if (ts.isIdentifier(child)) {
        const symbol = checker.getSymbolAtLocation(child)
        const name =
          symbol &&
          (names.get(resolve(symbol)) ??
            (ts.isPropertyAccessExpression(child.parent) && child.parent.name === child
              ? memberName(symbol)
              : undefined))
        if (name && name !== source) uses.add(name)
      }
      ts.forEachChild(child, visit)
    }
    visit(node)
    if (uses.size > 0) graph.push({ source, title, context, uses: [...uses] })
  }
  if ("films" in inputs) {
    for (const file of inputs.films) {
      const node = program.getSourceFile(file)
      if (node === undefined) continue
      const source = relative(file).replaceAll("\\", "/")
      const title = source.split("/").at(-1)?.replace(/\.ts$/, "") ?? source
      // The introductory comment normally follows the imports. Avoid indexing arbitrary strings
      // (dialogue, asset paths, shader programs) as descriptions of what a shot demonstrates.
      const first = node.statements.find((statement) => !ts.isImportDeclaration(statement))
      const context = [...new Set([node.statements[0], first])]
        .flatMap((statement) =>
          statement === undefined ? [] : [node.text.slice(statement.getFullStart(), statement.getStart()).trim()],
        )
        .join(" ")
        .trim()
      record(node, source, title, context)
    }
  }
  if ("snippets" in inputs) {
    for (const [file, example] of inputs.snippets) {
      const node = program.getSourceFile(file)
      if (node === undefined) continue
      const { owner, context, at } = example
      const location = owner.startsWith("guide ") || owner.startsWith("skill ")
      record(node, location ? `${at.file.replaceAll("\\", "/")}:${at.line}` : owner, location ? "" : owner, context)
    }
  }
  for (const [node, { name, doc }] of recipes) {
    record(node, name, name, doc.split("```")[0] ?? "")
  }
  return graph
}
