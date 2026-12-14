import * as Effect from "effect/Effect"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Docs from "../docs.ts"
import { answering, say } from "../terminal/report.ts"

export const docs = Command.make(
  "docs",
  {
    name: Argument.String("name").pipe(
      Argument.withDescription(
        'A module, `Space`, an export, `Space.Material`, or something inside one, `Space.Material.coat` or `Video.H.label.style`; other text, `material` or `"area light"`, searches',
      ),
      Argument.optional,
    ),
  },
  Effect.fn("CLI.docs")(function* ({ name }) {
    const reference = yield* Docs.load
    const found = yield* Effect.fromResult(Docs.find(reference, name._tag === "Some" ? name.value : undefined))
    const text = Docs.markdown(found, reference.corte)
    yield* say({ corte: reference.corte, ...json(found), markdown: text }, [text])
  }, answering),
).pipe(
  Command.withDescription(
    "Read corte's API from this copy's TSDoc: the modules, a module's exports, one export with what goes inside it, or where text comes up",
  ),
)

/** The answer under --json, by `kind`: what was found, whole, beside the Markdown a person reads. */
const json = (found: Docs.Found) => {
  switch (found._tag) {
    case "Modules":
      return {
        kind: "modules" as const,
        modules: found.modules.map((module) => ({
          name: module.name,
          group: module.group,
          import: Docs.importOf(module),
          summary: module.summary,
        })),
      }
    case "Module":
      return {
        kind: "module" as const,
        module: found.module.name,
        import: Docs.importOf(found.module),
        summary: found.module.summary,
        categories: found.module.categories.map((category) => ({
          name: category.name,
          exports: category.entries.map((entry) => ({
            name: entry.name,
            kind: entry.kind,
            summary: Docs.firstSentence(entry.doc),
          })),
        })),
      }
    case "Item":
      return {
        kind: "item" as const,
        name: found.name,
        signature: found.signature,
        doc: found.doc,
        inside: found.inside.map((member) => ({
          name: member.name,
          signature: member.signature,
          doc: member.doc,
          path: member.path,
          hasInside: member.inside !== undefined,
        })),
      }
    case "Search":
      return { kind: "search" as const, asked: found.asked, matches: found.matches }
  }
}
