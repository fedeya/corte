import ts from "typescript"
import type { Task } from "./tasks.ts"

// Compiler errors point at symptoms. Keep the location and message for manual root-cause review.
export const category = (code: number, message: string) => {
  if (message.includes("this view's requirements are unknown")) return "view inference"
  if (code === 2339 && message.includes("Property 'reads'")) return "dependency"
  if ([2339, 2551, 2305, 2724].includes(code)) return "unknown member"
  if ([2353, 2561].includes(code)) return "unknown option"
  if (code === 2307 || /required.*(service|provider)|TimeProvider|SizeProvider/i.test(message)) return "dependency"
  // The text builder is Span<Msg, R> (Span$1<Msg, R> in bundled declarations).
  if (/Duration|Span(?!(?:\$\d+)?<)|FrameCount|ShotLength/.test(message)) return "unit"
  if ([2314, 2344, 2558].includes(code)) return "generic"
  return "other"
}

// A named import counts at its use site. The binding distinguishes an alias from a
// parameter of the same name and a shorthand property's value from its key.
const importedMember = (node: ts.Identifier, checker: ts.TypeChecker) => {
  if (ts.isImportSpecifier(node.parent)) return
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node)
  const specifier = symbol?.declarations?.find(ts.isImportSpecifier)
  if (!specifier || ts.isTypeOnlyImportOrExportDeclaration(specifier) || ts.findAncestor(node, ts.isTypeNode)) return
  const source = specifier.parent.parent.parent.moduleSpecifier
  if (ts.isStringLiteral(source) && (source.text === "corte-video" || source.text.startsWith("corte-video/"))) {
    return (specifier.propertyName ?? specifier.name).text
  }
  return undefined
}

export const inspectSource = (task: Task, file: ts.SourceFile, checker: ts.TypeChecker) => {
  const escapes: Array<{ kind: string; line: number }> = []
  const members = new Set<string>()
  const units = new Set<string>()
  const flag = (kind: string, pos: number) => {
    escapes.push({ kind, line: file.getLineAndCharacterOfPosition(pos).line + 1 })
  }
  const visit = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) flag("any", node.getStart(file))
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) flag("cast", node.getStart(file))
    if (ts.isNonNullExpression(node)) flag("non-null", node.getStart(file))
    if (ts.isIdentifier(node)) {
      const member = importedMember(node, checker)
      if (member !== undefined) members.add(member)
    }
    if (ts.isPropertyAccessExpression(node)) members.add(node.name.text)
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      members.add((node.propertyName ?? node.name).getText(file))
    }
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      members.add(node.argumentExpression.text)
    }
    if (ts.isStringLiteralLike(node)) units.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  // A directive only counts in a comment, never in quoted text.
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, file.text)
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia && token !== ts.SyntaxKind.MultiLineCommentTrivia) continue
    const directive = scanner.getTokenText().match(/@ts-(?:nocheck|ignore|expect-error)\b/)
    if (directive) flag(directive[0], scanner.getTokenPos())
  }
  // A matching image alone cannot show whether the requested API was used.
  const required = {
    timing: [],
    layout: ["row"],
    composition: ["nest", "clip"],
    views: ["props", "Time"],
    assets: ["image"],
    sound: ["play", "stop"],
  }
  const missing = ["entry", ...required[task]].filter((member) => !members.has(member))
  if (task === "timing" && (!units.has("3 frames") || !units.has("5 frames"))) missing.push("frame lengths")
  return { escapes: escapes.sort((a, b) => a.line - b.line), missing }
}

/** Check one file against the installed declarations, independently of every other submission. */
export const compile = (task: Task, filename: string) => {
  const program = ts.createProgram([filename], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    verbatimModuleSyntax: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  })
  const file = program.getSourceFile(filename)
  if (!file) throw new Error(`Cannot read submission at ${filename}`)
  const diagnostics = ts.getPreEmitDiagnostics(program).map((d) => {
    const message = ts.flattenDiagnosticMessageText(d.messageText, "\n")
    const site = d.start === undefined ? undefined : d.file?.getLineAndCharacterOfPosition(d.start)
    return {
      code: d.code,
      category: category(d.code, message),
      message,
      file: d.file === file ? "Film.ts" : d.file?.fileName,
      line: site && site.line + 1,
      column: site && site.character + 1,
    }
  })
  return { diagnostics, ...inspectSource(task, file, program.getTypeChecker()) }
}
