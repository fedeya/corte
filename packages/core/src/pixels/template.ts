// Both shader languages link the same graph. Only the spelling of a read and the
// language's rules for declarations belong to the individual compiler.
interface Block {
  readonly strings: ReadonlyArray<string>
  readonly holes: ReadonlyArray<unknown>
}
interface Declaration {
  readonly code: Block
  readonly name: string
  readonly issue: string | undefined
}

export const cooked = (strings: TemplateStringsArray) => strings.map((text, i) => text ?? strings.raw[i] ?? "")
export const linkedName = (index: number, name: string) => `film_own_${index}_${name}`

export const linkBlocks = <I extends { readonly name: string }, D extends Declaration, R extends { readonly input: I }>(
  program: string,
  blocks: Readonly<Record<string, Block | undefined>>,
  language: {
    readonly module: "Space" | "Pixels"
    readonly tag: "wgsl" | "sksl"
    readonly isCode: (value: unknown) => value is Block
    readonly isRead: (value: unknown) => value is R
    readonly isDeclaration: (value: unknown) => value is D
    readonly describe: (value: I) => string
    readonly write: (read: R, fail: (issue: string) => string) => string
  },
) => {
  const { module, tag, describe, isRead, isCode, isDeclaration } = language
  const order: Array<{ readonly declaration: D; readonly source: string }> = []
  const index = new Map<D, number>()
  const inputs = new Map<string, I>()
  let issue: string | undefined
  const fail = (message: string) => {
    issue ??= `${program}: ${message}`
    return ""
  }
  const visiting = new Set<D>()
  const holeText = (hole: unknown, next: string): string => {
    if (hole === false || hole === null || hole === undefined) return ""
    if (typeof hole === "string") return hole
    if (Array.isArray(hole)) return hole.map((item: unknown) => holeText(item, "")).join("\n")
    if (isRead(hole)) {
      const { input } = hole
      const known = inputs.get(input.name)
      if (known === undefined) inputs.set(input.name, input)
      else if (known !== input) {
        return fail(
          `two inputs are named ${input.name}: ${describe(known)} and ${describe(input)}. Give each its own name, or interpolate the same ${module}.input`,
        )
      }
      return language.write(hole, fail)
    }
    if (isDeclaration(hole)) {
      if (hole.issue !== undefined) return fail(hole.issue)
      const known = index.get(hole)
      if (known !== undefined) return linkedName(known, hole.name)
      if (visiting.has(hole)) return fail(`${hole.name} reaches itself: ${tag.toUpperCase()} functions can't recurse`)
      visiting.add(hole)
      const source = text(hole.code)
      visiting.delete(hole)
      const at = order.length
      index.set(hole, at)
      order.push({ declaration: hole, source })
      return linkedName(at, hole.name)
    }
    if (isCode(hole)) {
      if (/^\s*\(/.test(next)) return fail(`a block isn't a function: declare what you call with ${module}.declare`)
      return text(hole)
    }
    return fail(
      `interpolate an input's read, ${module}.${tag} code, a ${module}.declare declaration or ${tag.toUpperCase()} text`,
    )
  }
  const text = (code: Block) => {
    let out = code.strings[0] ?? ""
    code.holes.forEach((hole, i) => {
      const after = code.strings[i + 1] ?? ""
      out += holeText(hole, after) + after
    })
    return out
  }
  const written: Record<string, string> = {}
  for (const [stage, code] of Object.entries(blocks)) {
    if (code === undefined) continue
    if (isDeclaration(code)) {
      fail(
        `${stage} takes a block's statements, and ${code.name || "this"} is a declaration: call it from a ${module}.${tag} block`,
      )
    } else if (!isCode(code)) fail(`write ${stage} with ${module}.${tag}\`...\`, so the inputs it reads are checked`)
    else written[stage] = text(code)
  }
  return { order, inputs: [...inputs.values()], written, issue }
}
