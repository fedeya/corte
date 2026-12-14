import * as Effect from "effect/Effect"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Docs from "../docs.ts"
import { answering, say } from "../terminal/report.ts"

export const docs = Command.make(
  "docs",
  {
    full: Flag.Boolean("full").pipe(
      Flag.withDescription("Expand the index with export summaries or member signatures and descriptions"),
      Flag.withDefault(false),
    ),
    name: Argument.String("name").pipe(
      Argument.withDescription(
        'A module, `Space`, an export, `Space.Material`, or something inside one, `Space.Material.coat` or `Video.H.label.style`; other text, `material` or `"area light"`, searches',
      ),
      Argument.optional,
    ),
  },
  Effect.fn("CLI.docs")(function* ({ name, full }) {
    const reference = yield* Docs.load
    const found = yield* Effect.fromResult(Docs.find(reference, name._tag === "Some" ? name.value : undefined))
    const answer = Docs.answer(found, full)
    yield* say({ corte: reference.corte, ...answer }, [Docs.markdown(answer, reference.corte)])
  }, answering),
).pipe(
  Command.withDescription(
    "Read corte's API from this copy's TSDoc: the modules, a module's exports, one export with what goes inside it, or where text comes up",
  ),
)
