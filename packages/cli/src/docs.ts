import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as CliError from "effect/cli/CliError"
import { packageName } from "@corte/core/internal/package-name"

// corte's API as `corte docs` reads it: every module, every export with its signature and TSDoc,
// and what goes inside each, the fields of an options object or a Schema, a function's parameters,
// the tags on `h` and the methods on what they make, each with its own TSDoc. `scripts/api.ts`
// writes it from the sources with the docs site's reference, so it says what this copy of corte
// has, in the words its types carry; the package ships it beside the CLI.

/** A field, parameter, method or tag inside an export, or inside one of those: what it takes and what it's for. */
export const Member = Schema.Struct({
  name: Schema.String,
  signature: Schema.String,
  /** Which variants accept the field, for example kind = "panorama". */
  when: Schema.optionalKey(Schema.String),
  /** Its TSDoc, as Markdown. Empty when it has none. */
  doc: Schema.String,
  /** The key in `types` of what goes inside it, when anything documented does. */
  inside: Schema.optionalKey(Schema.String),
})
export type Member = typeof Member.Type

/** An export of a module. */
export const Entry = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["function", "class", "interface", "type", "const", "namespace"]),
  signature: Schema.String,
  doc: Schema.String,
  inside: Schema.optionalKey(Schema.String),
})
export type Entry = typeof Entry.Type

/** A public module, `Space`, or a catalog of `corte-video/kit`, `Foley`, with its exports by `@category`. */
export const Module = Schema.Struct({
  name: Schema.String,
  group: Schema.Literals(["authoring", "kit", "rendering"]),
  summary: Schema.String,
  categories: Schema.Array(Schema.Struct({ name: Schema.String, entries: Schema.Array(Entry) })),
})
export type Module = typeof Module.Type

/**
 * The file `scripts/api.ts` writes, for the version of corte it ships with. Each kind of inside is
 * written once, by a key that holds within the file, and shared.
 */
export const Reference = Schema.Struct({
  /** The version of corte it describes. */
  corte: Schema.String,
  modules: Schema.Array(Module),
  types: Schema.Record(Schema.String, Schema.Array(Member)),
})
export type Reference = typeof Reference.Type
export const ReferenceJson = Schema.fromJsonString(Reference)

/** The file's name, beside the CLI once published. */
export const fileName = "docs.json"

/** Where this copy of corte keeps it: beside the CLI once published, under the CLI's package in a checkout. */
export const load = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const here = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)))
  const candidates = [path.join(here, fileName), path.resolve(here, "..", "generated", fileName)]
  for (const candidate of candidates) {
    if (yield* fs.exists(candidate)) {
      return yield* Schema.decodeEffect(ReferenceJson)(yield* fs.readFileString(candidate))
    }
  }
  return yield* new CliError.UserError({
    userMessage: "This copy of corte has no API reference. In a checkout of corte, `bun scripts/api.ts` writes it.",
    cause: candidates,
  })
})

/** A path into a module that goes nowhere: `Space.Materal`, `Space.Material.cot`. */
export class UnknownName extends Schema.TaggedError<UnknownName>("corte/cli/UnknownName")("UnknownName", {
  /** The name as it was asked for. */
  asked: Schema.String,
  /** Where it stops being a name: `Space.Material`, for `Space.Material.cot`. */
  found: Schema.String,
  /** Names it may have meant, nearest first. */
  suggestions: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const meant = this.suggestions.length > 0 ? ` Did you mean ${this.suggestions.join(", ")}?` : ""
    return `${this.found} has no ${this.asked.slice(this.found.length + 1)}.${meant}`
  }
  get next(): string {
    return `corte docs ${this.suggestions[0] ?? this.found}`
  }
}

/** A member, with the name that shows it whole: its own path, or the export that defines it. */
export interface Listed extends Member {
  readonly path: string
}

/** A name a search found, with its first sentence. */
export interface Match {
  readonly name: string
  readonly summary: string
}

/** What a name led to: the modules, a module, an export or something inside one, or a search. */
export type Found =
  | { readonly _tag: "Modules"; readonly modules: ReadonlyArray<Module> }
  | { readonly _tag: "Module"; readonly module: Module }
  | {
      readonly _tag: "Item"
      /** The full name, `Space.Material.coat`. */
      readonly name: string
      readonly signature: string
      readonly when?: string
      readonly doc: string
      readonly inside: ReadonlyArray<Listed>
    }
  | { readonly _tag: "Search"; readonly asked: string; readonly matches: ReadonlyArray<Match> }

/**
 * Looks a name up: nothing for the modules, `Space`, `Space.Material`, `Space.H.box.material`. Text
 * that doesn't start with a module, `material` or `"area light"`, is a search. A path into a
 * module that goes nowhere fails with the names nearest it.
 */
export const find = (reference: Reference, asked: string | undefined): Result.Result<Found, UnknownName> => {
  const text = asked?.trim() ?? ""
  if (text === "") return Result.succeed({ _tag: "Modules", modules: reference.modules })
  const [head = "", first, ...more] = text.split(".")
  const module = reference.modules.find((each) => each.name === head)
  if (module === undefined || /\s/.test(text)) {
    return Result.succeed({ _tag: "Search", asked: text, matches: search(reference, text) })
  }
  if (first === undefined) return Result.succeed({ _tag: "Module", module })
  const entries = module.categories.flatMap((category) => category.entries)
  const entry = entries.find((each) => each.name === first)
  if (entry === undefined) {
    return Result.fail(
      unknown(
        text,
        module.name,
        entries.map((each) => `${module.name}.${each.name}`),
      ),
    )
  }
  const canonical = definedBy(reference)
  const listedOf = (owner: string, key: string | undefined): ReadonlyArray<Listed> =>
    insideOf(reference, key).map((member) => ({
      ...member,
      path: (member.inside === undefined ? undefined : canonical.get(member.inside)) ?? `${owner}.${member.name}`,
    }))
  let name = `${module.name}.${entry.name}`
  let { signature, doc } = entry
  let when: string | undefined
  let inside = listedOf(name, entry.inside)
  for (const part of more) {
    const member = inside.find((each) => each.name === part)
    if (member === undefined) {
      // A required builder step may be missing, as in world.environment without camera.
      const owner = name
      const next = inside.flatMap((step) =>
        insideOf(reference, step.inside).some((child) => child.name === part) ? [`${owner}.${step.name}.${part}`] : [],
      )
      if (next.length > 0) {
        return Result.fail(new UnknownName({ asked: text, found: owner, suggestions: next.slice(0, 5) }))
      }
      return Result.fail(
        unknown(
          text,
          owner,
          inside.map((each) => `${owner}.${each.name}`),
        ),
      )
    }
    name = `${name}.${member.name}`
    when = member.when
    signature = member.signature
    doc = member.doc
    inside = listedOf(name, member.inside)
  }
  return Result.succeed({ _tag: "Item", name, signature, doc, inside, ...(when === undefined ? {} : { when }) })
}

const insideOf = (reference: Reference, key: string | undefined): ReadonlyArray<Member> =>
  key === undefined ? [] : (reference.types[key] ?? [])

/** The export each shared inside belongs to: `Sound.PlayOptions` for what `Sound.play`'s options hold. */
const definedBy = (reference: Reference) => {
  const owners = new Map<string, string>()
  for (const module of reference.modules) {
    for (const entry of module.categories.flatMap((category) => category.entries)) {
      if (entry.inside === undefined || owners.has(entry.inside)) continue
      owners.set(entry.inside, `${module.name}.${entry.name}`)
    }
  }
  return owners
}

// Keep large catalogs such as GoogleFonts out of the default index.
const catalogSize = 60

/**
 * Every export and everything inside one, each once, by the shortest name that reaches it: the
 * exports first, then what's inside them, so a field shared by many exports is found where it's
 * defined.
 */
const everything = (reference: Reference) => {
  const all: Array<{ readonly name: string; readonly doc: string; readonly depth: number }> = []
  const walked = new Set<string>()
  let level: Array<{ readonly name: string; readonly key: string }> = []
  for (const module of reference.modules) {
    for (const category of module.categories) {
      for (const entry of category.entries) {
        const name = `${module.name}.${entry.name}`
        all.push({ name, doc: entry.doc, depth: 0 })
        if (entry.inside !== undefined) level.push({ name, key: entry.inside })
      }
    }
  }
  for (let depth = 1; level.length > 0 && depth <= 4; depth++) {
    const next: Array<{ readonly name: string; readonly key: string }> = []
    for (const { name, key } of level) {
      if (walked.has(key)) continue
      walked.add(key)
      for (const member of reference.types[key] ?? []) {
        all.push({ name: `${name}.${member.name}`, doc: member.doc, depth })
        if (member.inside !== undefined) next.push({ name: `${name}.${member.name}`, key: member.inside })
      }
    }
    level = next
  }
  return all
}

/**
 * Where text comes up: a name that is the text, in any case, first; then names that hold its words;
 * then TSDoc that uses them most; then names a few letters off, for a misspelling.
 */
export const search = (reference: Reference, text: string): ReadonlyArray<Match> => {
  // Each word by its stem, so `typing` finds `Typewriter` and `beats` finds `beat`.
  const words = text
    .toLowerCase()
    .split(/[\s.]+/)
    .filter((each) => each.length > 1)
    .map((each) => each.replace(/(?:ing|ed|es|s)$/, (ending: string, at: number) => (at >= 3 ? "" : ending)))
  if (words.length === 0) return []
  const whole = text.toLowerCase().replaceAll(/[\s.]+/g, "")
  const items = everything(reference)
  const scored = items.flatMap(({ name, doc, depth }) => {
    const last = (name.split(".").at(-1) ?? name).toLowerCase()
    const lower = doc.toLowerCase()
    if (!words.every((each) => last.includes(each) || lower.includes(each))) return []
    const named = words.filter((each) => last.includes(each)).length
    const uses = words.reduce((sum, each) => sum + lower.split(each).length - 1, 0)
    return [{ name, doc, score: (last === whole ? 1000 : 0) + named * 100 + Math.min(uses, 20) - depth * 5 }]
  })
  // One thing reached by several names, a field every material takes, is listed once, by its first.
  const seen = new Set<string>()
  const found = scored
    .sort((a, b) => b.score - a.score)
    .filter(({ name, doc }) => {
      const key = `${name.split(".").at(-1)}\u0000${doc}`
      if (doc !== "" && seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 12)
  const misspelled =
    found.length >= 3
      ? []
      : nearestOf(
          whole,
          items.filter(({ depth }) => depth === 0),
        ).filter((item) => !found.some((each) => each.name === item.name))
  return [...found, ...misspelled].map(({ name, doc }) => ({ name, summary: firstSentence(doc) }))
}

// Names within a few edits of a word, nearest first.
const nearestOf = <A extends { readonly name: string }>(word: string, candidates: ReadonlyArray<A>) => {
  const last = (each: string) => (each.split(".").at(-1) ?? each).toLowerCase()
  return candidates
    .flatMap((candidate) => {
      const edits = distance(word.toLowerCase(), last(candidate.name))
      return edits <= Math.max(1, Math.floor(last(candidate.name).length / 4)) ? [{ candidate, edits }] : []
    })
    .sort((a, b) => a.edits - b.edits)
    .slice(0, 5)
    .map(({ candidate }) => candidate)
}

/** Edits from one word to the other, as Levenshtein counts them. */
const distance = (a: string, b: string) => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[b.length] ?? 0
}

const unknown = (asked: string, found: string, candidates: ReadonlyArray<string>) =>
  new UnknownName({
    asked,
    found,
    suggestions: nearestOf(
      asked.split(".").at(-1) ?? asked,
      candidates.map((name) => ({ name })),
    ).map(({ name }) => name),
  })

/** How a module is imported: by path for a module, from `corte-video/kit` for a catalog. */
const importOf = (module: Pick<Module, "name" | "group">) =>
  module.group === "kit"
    ? `import { ${module.name} } from "${packageName}/kit"`
    : `import { ${module.name} } from "${packageName}"`

/** A doc's first paragraph, on one line: what a list of members shows of each. */
const firstParagraph = (doc: string) => {
  const paragraph = doc.split(/\n\s*\n/)[0] ?? ""
  return paragraph.startsWith("```") ? "" : paragraph.replaceAll(/\s*\n\s*/g, " ").trim()
}

/** A doc's first sentence: what a list of exports shows of each. */
const firstSentence = (doc: string) => {
  const paragraph = firstParagraph(doc)
  const end = /[.!?:](?=\s+[A-Z`*(]|$)/.exec(paragraph)
  return end === null ? paragraph : paragraph.slice(0, end.index + 1).replace(/:$/, ".")
}

const groups = [
  { group: "authoring", title: "Writing a film" },
  { group: "kit", title: "Catalogs, from corte-video/kit" },
  { group: "rendering", title: "Rendering and files" },
] as const

/** Both output formats show the requested item whole. Only its index expands with --full. */
export const answer = (found: Found, full: boolean) => {
  switch (found._tag) {
    case "Modules":
      return {
        kind: "modules" as const,
        modules: found.modules.map((module) => ({
          name: module.name,
          group: module.group,
          import: importOf(module),
          summary: full ? module.summary : firstSentence(module.summary),
          vocabulary: module.categories.some((category) => category.entries.some((entry) => entry.name === "H")),
        })),
      }
    case "Module":
      return {
        kind: "module" as const,
        module: found.module.name,
        import: importOf(found.module),
        summary: full ? found.module.summary : firstSentence(found.module.summary),
        categories: found.module.categories.map(({ name, entries }) => {
          if (!full && entries.length > catalogSize) return { name, count: entries.length }
          return {
            name,
            exports: entries.map((entry) => ({
              name: entry.name,
              kind: entry.kind,
              ...(full ? { summary: firstSentence(entry.doc) } : {}),
            })),
          }
        }),
      }
    case "Item": {
      const item = {
        kind: "item" as const,
        name: found.name,
        signature: found.signature,
        doc: found.doc,
        when: found.when,
      }
      return full
        ? {
            ...item,
            full: true as const,
            inside: found.inside.map(({ name, signature, doc, path, inside, when }) => ({
              name,
              when,
              signature,
              doc,
              path,
              hasInside: inside !== undefined,
            })),
          }
        : { ...item, full: false as const, inside: found.inside.map(({ name, when }) => ({ name, when })) }
    }
    case "Search":
      return { kind: "search" as const, asked: found.asked, matches: found.matches }
  }
}

const label = (item: { readonly name: string; readonly when?: string | undefined }) =>
  item.when === undefined ? item.name : `${item.name} (\`${item.when}\`)`
const names = (items: ReadonlyArray<{ readonly name: string; readonly when?: string | undefined }>) =>
  items.map(label).join(", ")

/** What was found, as Markdown to read. */
export const markdown = (result: ReturnType<typeof answer>, corte: string): string => {
  switch (result.kind) {
    case "modules": {
      const vocabularies = result.modules.filter((module) => module.vocabulary).map((module) => `\`${module.name}.H\``)
      const lines = [
        `# ${packageName} ${corte}`,
        "",
        "`corte docs <Module>` lists exports. Add `--full` for descriptions.",
        "`corte docs <Module>.<export>` shows one. Other text searches the API.",
        `The vocabulary a view writes with, \`h\`: ${vocabularies.join(", ")}.`,
      ]
      for (const { group, title } of groups) {
        const modules = result.modules.filter((module) => module.group === group)
        if (modules.length === 0) continue
        lines.push("", `## ${title}`, "")
        for (const module of modules) lines.push(`- **${module.name}**: ${module.summary}`)
      }
      return lines.join("\n")
    }
    case "module": {
      const lines = [`# ${result.module}`, "", "```ts", result.import, "```", "", result.summary]
      for (const category of result.categories) {
        lines.push("", `## ${category.name}`, "")
        if (category.exports === undefined) {
          lines.push(
            `${category.count} names. Search by name or list them with \`corte docs ${result.module} --full\`.`,
          )
        } else if (category.exports.some((entry) => entry.summary !== undefined)) {
          for (const entry of category.exports) {
            lines.push(`- **${entry.name}**${entry.summary ? `: ${entry.summary}` : ""}`)
          }
        } else {
          lines.push(names(category.exports))
        }
      }
      lines.push("", `\`corte docs ${result.module}.<export>\` shows one. Add \`--full\` to expand an index.`)
      return lines.join("\n")
    }
    case "item": {
      const lines = [`# ${label(result)}`, "", "```ts", result.signature, "```"]
      if (result.doc !== "") lines.push("", result.doc)
      const first = result.inside[0]
      if (first === undefined) return lines.join("\n")
      lines.push("", "## Inside", "")
      if (!result.full) {
        lines.push(
          names(result.inside),
          "",
          `\`corte docs ${result.name}.${first.name}\` shows one. \`corte docs ${result.name} --full\` expands this index.`,
        )
      } else {
        for (const member of result.inside) {
          lines.push(`### ${label(member)}`, "", "```ts", member.signature, "```")
          const paragraph = firstParagraph(member.doc)
          if (paragraph !== "") lines.push("", paragraph)
          if (paragraph !== member.doc.replaceAll(/\s*\n\s*/g, " ").trim() || member.hasInside) {
            lines.push("", `More: \`corte docs ${member.path}\``)
          }
          lines.push("")
        }
      }
      return lines.join("\n").trimEnd()
    }
    case "search": {
      if (result.matches.length === 0) {
        return `# Search: ${result.asked}\n\nNothing in corte is named or documented with it. \`corte docs\` lists the modules.`
      }
      const lines = [`# Search: ${result.asked}`, ""]
      for (const match of result.matches) {
        lines.push(`- **${match.name}**${match.summary === "" ? "" : `: ${match.summary}`}`)
      }
      lines.push("", "`corte docs <name>` shows one.")
      return lines.join("\n")
    }
  }
}
