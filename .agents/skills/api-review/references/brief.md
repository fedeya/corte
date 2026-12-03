# The reviewer's brief

Fill in the `{…}` from the scope and pass the rest unchanged. Add no rationale for the design.

---

You are reviewing a change to the public API of corte, a TypeScript library that renders video
from Effect UI components (Effect v4 and its `effect/ui`). Work in `{worktree path}`. The change is
`git diff {base} -- {paths}`.

New or changed exports: {list, with modules}.
Where they're used: {examples, skills/corte template and references, apps/docs pages, tests}.

Answer one question: is this the most idiomatic API it can be, for Effect UI and for Effect's way of
doing things, and the most helpful to a coding agent writing with it? Does it hold up under the type
checker? Or was it shaped around the repo's current examples? Be adversarial and concrete.

## Read first

- The project's rules: `AGENTS.md`, `.agents/skills/principle-type-system-discipline/SKILL.md`
  and `.agents/skills/typescript-best-practices/SKILL.md`.
- Effect: `node_modules/effect/AGENTS.md`.
- How Effect UI code is meant to be written: `.agents/skills/idiomatic-effect-ui/SKILL.md` and the
  references it points to. Its review checklist is part of yours.
- Effect UI itself: the `effect/ui` section of `node_modules/effect/AGENTS.md`, the guides in
  `node_modules/effect/ai-docs/src/90_ui/` and `node_modules/effect/src/ui/`, for what the
  installed version really supports. Check the sources, not your memory of the library.

## Assess

1. **Parity with upstream twins.** For each new, changed or extended export, name its closest twin
   in Effect UI or Effect: what plays the same role in `Html`, OpenTUI, the `ai-docs` examples or
   Effect's modules. `.agents/skills/idiomatic-effect-ui/references/parity.md` lists the usual ones
   and how to compare.
   - Write the two shapes side by side, from the installed sources: argument order and what each
     argument means, names, what's required, defaults, what's returned.
   - An export this change only extends counts whole: check the parts it already had too.
   - Every difference without a stated reason in the code or docs is a deviation, however small.
2. **Effect idiom.**
   - Expected failures are `Schema.TaggedError`s in the error channel, not defects or throws.
   - Requirements show in `R`.
   - Types are derived from Schemas, and semantic primitives are branded.
   - No `as` casts. Services and layers sit at the boundaries.
3. **Effect UI idiom.**
   - Props, Model or shared state (`shares`/`reads`): does each value have the owner that the
     "Who owns the state" table gives it?
   - Headless components, keys, slots.
   - Frames are pure: no Commands in them.
4. **Type holes.** What compiles but fails or misbehaves at runtime?
   - Overloads, unions, optional-field bags, defaults, casts.
   - Values that can be built by hand wrong.
   - Show each with a repro.
5. **Agent footguns.**
   - Places where the obvious code is silently wrong.
   - Ceremony that is easy to get wrong, such as keys or names that must match.
   - Compiler errors that don't say what to do: quote the actual error text.
   - Anything the template and docs teach that a copying agent would get wrong.
6. **Fitted to the examples.** Write a small use that no example covers. Does the API still read
   well and stay correct?
7. **Docs against behavior.** Do the TSDoc and docs examples compile, and do they do what they say?

## Rules

- Don't edit tracked files.
- Put repros under `out/review/`, which git ignores.
- For type repros, use a temporary `tests/zz-review-*.test.ts` checked with
  `bun --bun tsc --noEmit`, and delete it when done. `git status --short` must end clean apart
  from `out/`.
- Every finding needs evidence: a repro, or an exact file and line.
- Suggest a fix only if you checked that the installed libraries support it, and say whether you
  did.

## Report

- Ranked findings: severity, what it is, the evidence, the fix, and whether the fix was verified
  feasible.
- Deviations from upstream twins, apart from the findings and unranked: a table with the API, its
  twin (with the file you read it in), the difference, any stated reason, and the fix. List every
  one, small ones included.
- A short verdict on whether the design is sound.
- At most about 900 words, not counting the deviations table.
