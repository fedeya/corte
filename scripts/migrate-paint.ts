import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path } from "effect"
import ts from "typescript"

// Moves views written with `.paint({ ... })` to the vocabulary that splits what draws into its
// geometry and its style: `h.rect.paint({ x, y, width, height, fill })` becomes
// `h.rect.geometry({ x, y, width, height }).style({ fill })`, an image's `asset` its `.source(...)`,
// and a pixel source's `Rings.paint(params, box)` its `Rings.with(params)`.
//
//   bun scripts/migrate-paint.ts                 every TypeScript file of the workspace, and the docs
//   bun scripts/migrate-paint.ts examples/cumple a folder or files of your own
//
// It reads the types of spreads, so run it on code that compiled before. What it can't split
// (a spread or a variable that holds both geometry and style) it splits anyway, by key, and
// lists, to read over by hand.

type Method = "source" | "time" | "name" | "geometry" | "style"

const order: ReadonlyArray<Method> = ["source", "time", "name", "geometry", "style"]

const keys = (methods: Partial<Record<Method, ReadonlyArray<string>>>) =>
  new Map(order.flatMap((method) => (methods[method] ?? []).map((name) => [name, method] as const)))

const box = ["x", "y", "width", "height"]
const shape = ["fill", "fillOpacity", "stroke", "opacity"]
const glyphs = [
  "fontSize",
  "fill",
  "opacity",
  "family",
  "anchor",
  "letterSpacing",
  "stroke",
  "lineHeight",
  "maxWidth",
  "baseline",
  "box",
]

/** Each tag's paint keys, by the method that sets them now. */
const tags: ReadonlyMap<string, ReadonlyMap<string, Method>> = new Map([
  ["rect", keys({ geometry: [...box, "radius", "radiusY"], style: shape })],
  ["ellipse", keys({ geometry: ["cx", "cy", "rx", "ry"], style: shape })],
  ["path", keys({ geometry: ["d"], style: [...shape, "fillRule"] })],
  ["label", keys({ geometry: ["x", "y", "path"], style: glyphs })],
  ["span", keys({ style: ["fill", "family", "opacity", "fontSize", "box"] })],
  ["image", keys({ source: ["asset"], geometry: box, style: ["fit", "sampling", "opacity"] })],
  ["video", keys({ source: ["asset"], time: ["time"], geometry: box, style: ["fit", "sampling", "opacity"] })],
  ["pixels", keys({ geometry: box, style: ["resolution", "sampling", "opacity"] })],
  ["texture", keys({ name: ["name"], geometry: ["width", "height"] })],
])

/** Methods that take one value rather than an object of fields. */
const single: ReadonlySet<Method> = new Set(["source", "time", "name"])

interface Edit {
  readonly start: number
  readonly end: number
  readonly text: string
}

/** The tag a chain such as `h.rect.key("a")` starts from: `rect`. */
const tagOf = (expression: ts.Expression): string | undefined => {
  let current = expression
  for (;;) {
    if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
      current = current.expression.expression
    } else if (ts.isPropertyAccessExpression(current) && !ts.isIdentifier(current.expression)) {
      current = current.expression
    } else break
  }
  return ts.isPropertyAccessExpression(current) && ts.isIdentifier(current.expression) && tags.has(current.name.text)
    ? current.name.text
    : undefined
}

/** A property's text with the comments before it, which a split keeps. */
const textOf = (node: ts.Node, source: ts.SourceFile) => {
  const full = node.getFullText(source)
  const comments = ts.getLeadingCommentRanges(full, 0) ?? []
  const before = comments.map(({ pos, end }) => full.slice(pos, end)).join("\n")
  return { text: node.getText(source), comment: before }
}

const indentAt = (source: ts.SourceFile, position: number) => {
  const { line } = source.getLineAndCharacterOfPosition(position)
  const start = source.getPositionOfLineAndCharacter(line, 0)
  return /^[ \t]*/.exec(source.text.slice(start))?.[0] ?? ""
}

const columnOf = (source: ts.SourceFile, position: number) => source.getLineAndCharacterOfPosition(position).character

/** An object of `parts`, on one line when it fits, else one part per line under `indent`. */
const objectOf = (
  parts: ReadonlyArray<{ readonly text: string; readonly comment: string }>,
  indent: string,
  room: number,
) => {
  const inline = `{ ${parts.map(({ text }) => text).join(", ")} }`
  const multiline = parts.some(({ text, comment }) => comment !== "" || text.includes("\n"))
  if (!multiline && inline.length <= room) return inline
  const inner = `${indent}  `
  const lines = parts.map(
    ({ text, comment }) =>
      `${
        comment === ""
          ? ""
          : `${comment
              .split("\n")
              .map((line) => `${inner}${line.trim()}`)
              .join("\n")}\n`
      }${inner}${text.replaceAll("\n", `\n  `)},`,
  )
  return `{\n${lines.join("\n")}\n${indent}}`
}

const migrate = (
  source: ts.SourceFile,
  checker: ts.TypeChecker | undefined,
  report: (line: number, problem: string) => void,
) => {
  const edits: Array<Edit> = []
  const keysOfType = (expression: ts.Expression): ReadonlyArray<string> | undefined => {
    if (checker === undefined) return undefined
    const type = checker.getTypeAtLocation(expression)
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return undefined
    const names = new Set<string>()
    for (const member of type.isUnion() ? type.types : [type]) {
      if (member.flags & ts.TypeFlags.Object) {
        for (const property of checker.getPropertiesOfType(member)) names.add(property.getName())
      }
    }
    return [...names]
  }
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

  // Splits a paint, an object literal or any expression, into the calls that set it now.
  type Call = (indent: string, column: number) => string
  const split = (tag: string, paint: ts.Expression): ReadonlyArray<Call> => {
    const methods = tags.get(tag)
    if (methods === undefined) return []
    const parts = new Map<Method, Array<{ readonly text: string; readonly comment: string }>>()
    const add = (method: Method, part: { readonly text: string; readonly comment: string }) => {
      parts.set(method, [...(parts.get(method) ?? []), part])
    }
    const spread = (expression: ts.Expression, part: { readonly text: string; readonly comment: string }) => {
      const names = keysOfType(expression)
      const touched = [
        ...new Set((names ?? []).map((name) => methods.get(name)).filter((method) => method !== undefined)),
      ]
      if (names === undefined || touched.length === 0) {
        report(lineOf(expression), `can't tell what \`${expression.getText(source)}\` holds; it went to geometry`)
        add("geometry", part)
      } else {
        if (touched.length > 1) {
          report(
            lineOf(expression),
            `\`${expression.getText(source)}\` holds ${touched.join(" and ")}; it went to each`,
          )
        }
        for (const method of touched) {
          if (single.has(method)) {
            report(
              lineOf(expression),
              `\`${expression.getText(source)}\` holds the ${method}; set it with .${method}(...)`,
            )
          } else add(method, part)
        }
      }
    }
    if (ts.isObjectLiteralExpression(paint)) {
      for (const property of paint.properties) {
        const part = textOf(property, source)
        if (ts.isSpreadAssignment(property)) {
          spread(property.expression, part)
          continue
        }
        const key =
          property.name !== undefined && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
            ? property.name.text
            : undefined
        const method = key === undefined ? undefined : methods.get(key)
        if (method === undefined) {
          report(lineOf(property), `\`${key ?? property.getText(source)}\` isn't a ${tag}'s; it went to style`)
          add("style", part)
        } else if (single.has(method)) {
          const value = ts.isShorthandPropertyAssignment(property)
            ? property.name.text
            : ts.isPropertyAssignment(property)
              ? property.initializer.getText(source)
              : property.getText(source)
          add(method, { text: value, comment: part.comment })
        } else add(method, part)
      }
    } else spread(paint, { text: `...${paint.getText(source)}`, comment: "" })

    return order.flatMap((method): ReadonlyArray<Call> => {
      const given = parts.get(method)
      if (given === undefined) return []
      if (single.has(method)) return [() => `.${method}(${given.map(({ text }) => text).join(", ")})`]
      // A whole expression that went to one method is passed as it is: `.geometry(box)`.
      const [only] = given
      const whole = given.length === 1 && only !== undefined && only.text.startsWith("...") && only.comment === ""
      return [
        (indent, column) =>
          `.${method}(${whole ? only.text.slice(3) : objectOf(given, indent, Math.max(110, 140 - column - method.length - 2))})`,
      ]
    })
  }

  // `Rings.paint(params, placement)`, a pixel source's paint: its params and where it goes.
  const sourcePaint = (node: ts.Node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined
    const [params, placement, ...rest] = node.arguments
    if (node.expression.name.text !== "paint" || params === undefined || placement === undefined || rest.length > 0) {
      return undefined
    }
    if (tagOf(node.expression.expression) !== undefined) return undefined
    return { owner: node.expression.expression.getText(source), params, placement }
  }

  // The calls on the line of `.paint`, or the first there and the rest one under another.
  const chain = (node: ts.CallExpression, name: ts.MemberName, calls: ReadonlyArray<Call>): Edit => {
    const start = name.getStart(source) - 1
    const indent = indentAt(source, node.getStart(source))
    const column = columnOf(source, start)
    const inline = calls.map((call) => call(indent, column)).join("")
    const fits = column + inline.length <= 140 && !inline.includes("\n")
    const [first, ...rest] = calls
    if (fits || first === undefined || rest.length === 0) return { start, end: node.getEnd(), text: inline }
    const under = `${indent}  `
    const text = [first(indent, column), ...rest.map((call) => `\n${under}${call(under, under.length)}`)].join("")
    return { start, end: node.getEnd(), text }
  }

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "paint"
    ) {
      const tag = tagOf(node.expression.expression)
      const [paint] = node.arguments
      if (tag !== undefined && paint !== undefined && node.arguments.length === 1) {
        // Edits don't nest: what's inside the paint is kept as written, and listed if it paints too.
        const shown = tag === "pixels" ? sourcePaint(paint) : undefined
        const inner =
          shown === undefined ? paint.getText(source) : shown.params.getText(source) + shown.placement.getText(source)
        if (/\.paint\(/.test(inner)) report(lineOf(paint), "a paint inside a paint: read it over")
        ts.forEachChild(node.expression.expression, visit)
        if (shown !== undefined) {
          const source_ = `.source(${shown.owner}.with(${shown.params.getText(source)}))`
          edits.push(chain(node, node.expression.name, [() => source_, ...split("pixels", shown.placement)]))
        } else if (tag === "pixels" && !ts.isObjectLiteralExpression(paint)) {
          report(
            lineOf(node),
            `\`h.pixels.paint(${paint.getText(source)})\`: give it .source(Source.with(params)).geometry(box) by hand`,
          )
        } else edits.push(chain(node, node.expression.name, split(tag, paint)))
        return
      }
    }
    const shown = sourcePaint(node)
    if (shown !== undefined) {
      const { owner, params, placement } = shown
      const rest = ts.isObjectLiteralExpression(placement)
        ? placement.properties.map((property) => property.getText(source)).join(", ")
        : `...${placement.getText(source)}`
      edits.push({
        start: node.getStart(source),
        end: node.getEnd(),
        text: `{ ...${owner}.with(${params.getText(source)}), ${rest} }`,
      })
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return edits
}

/** The source with its edits made, innermost first, so outer ones still find their text. */
const apply = (text: string, edits: ReadonlyArray<Edit>) => {
  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let out = text
  for (const { start, end, text: replacement } of sorted) out = out.slice(0, start) + replacement + out.slice(end)
  return out
}

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const given = process.argv.slice(2).map((file) => path.resolve(file))

  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )
  const self = path.join(root, "scripts/migrate-paint.ts")
  const inside = (file: string) =>
    given.length === 0 || given.some((target) => file === target || file.startsWith(`${target}${path.sep}`))
  const files = (config?.fileNames ?? [])
    .map((file) => path.resolve(file))
    .filter((file) => file !== self && inside(file))
  const extra =
    given.length === 0
      ? []
      : yield* Effect.forEach(given, (target) =>
          Effect.map(fs.stat(target), (info) => (info.type === "Directory" ? [] : [target])),
        )
  const typescript = [...new Set([...files, ...extra.flat().filter((file) => file.endsWith(".ts"))])]
  const program = ts.createProgram(typescript, config?.options ?? {})
  const checker = program.getTypeChecker()

  const problems: Array<string> = []
  let changed = 0
  for (const file of typescript) {
    const source = program.getSourceFile(file)
    if (source === undefined) continue
    const edits = migrate(source, checker, (line, problem) =>
      problems.push(`${path.relative(root, file)}:${line} ${problem}`),
    )
    if (edits.length === 0) continue
    yield* fs.writeFileString(file, apply(source.text, edits))
    changed++
  }

  // Code blocks in the docs, the skill and the README, without types: a spread there is listed.
  const markdown =
    given.length > 0
      ? given.filter((file) => file.endsWith(".md"))
      : [
          path.join(root, "README.md"),
          ...(yield* fs.readDirectory(path.join(root, "apps/docs/src/content"), { recursive: true })).map((file) =>
            path.join(root, "apps/docs/src/content", file),
          ),
          path.join(root, "skills/corte/SKILL.md"),
          ...(yield* fs.readDirectory(path.join(root, "skills/corte/references"))).map((file) =>
            path.join(root, "skills/corte/references", file),
          ),
        ].filter((file) => file.endsWith(".md"))
  for (const file of markdown) {
    const text = yield* fs.readFileString(file)
    let edited = false
    const out = text.replaceAll(
      /(```(?:ts|typescript)\n)([\s\S]*?)(```)/g,
      (_, open: string, code: string, close: string) => {
        const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
        const edits = migrate(source, undefined, (line, problem) =>
          problems.push(`${path.relative(root, file)} (a code block, line ${line}) ${problem}`),
        )
        if (edits.length > 0) edited = true
        return `${open}${apply(code, edits)}${close}`
      },
    )
    if (!edited) continue
    yield* fs.writeFileString(file, out)
    changed++
  }

  yield* Console.log(`${changed} files moved to .geometry(...) and .style(...)`)
  if (problems.length > 0) yield* Console.log(`Read these over:\n${problems.join("\n")}`)
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
