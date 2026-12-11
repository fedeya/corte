# The reviewer's brief

Fill in the `{…}` from the scope and pass the rest unchanged. Add no rationale for the design.

---

You are doing an adversarial **design review** of a public API in corte, a TypeScript library that
renders video from Effect UI components (Effect v4 and its `effect/ui`). Work in `{worktree path}`.
The public API change is `{git diff base -- paths, or proposed signatures/files}`.

New, changed, or extended exports: {list, with modules}.
Where they're used: {examples, skills/corte template and references, apps/docs pages, tests}.

Answer one question: **is this the right public API?** Specifically: does it model what a filmmaker
means, hold up when the film is revised, stand up against how the film/video industry and comparable
tools solve the same problem, express its contract in types the Effect and Effect UI way, and stay
general beyond the repo's current examples?

Industry references tell you what corte needs and what concepts filmmakers expect; Effect and Effect
UI tell you how the API should look in TypeScript. Neither overrides the film's meaning blindly:
when corte diverges from either, the reason must be clear and worth the cost. Be adversarial and
concrete.

## Scope boundary (design only)

- **In scope:** public exports, module placement, names, signatures, overloads, option shapes,
  defaults, return types, error channels (`E`), requirements (`R`), TSDoc contracts, and how call
  sites read in real films.
- **Out of scope:** internal implementation bugs, runtime edge cases, rendering glitches,
  performance, finalizer/interruption mechanics, or doc-vs-runtime QA. Do **not** write runtime
  repro scripts or hunt bugs inside private internals — tests and code review handle those. Only
  inspect implementation details to verify whether the public signature leaks internals or promises
  a contract that contradicts its own design.

## Read first

- The project's rules: `AGENTS.md`, `.agents/skills/principle-type-system-discipline/SKILL.md` and
  `.agents/skills/typescript-best-practices/SKILL.md`.
- `DESIGN.md`: the decisions corte's API rests on, each with its case and its cost. Hold the API to
  them. You may argue that one is wrong for this case, as a finding of its own with the case that
  shows it. Its "Not decided yet" list is open: don't assume an answer to anything on it.
- Effect: `node_modules/effect/AGENTS.md`.
- How Effect UI code is meant to be written: `.agents/skills/idiomatic-effect-ui/SKILL.md` and the
  references it points to (`references/parity.md` included). Its design checklist is part of yours.
- Effect UI itself: the `effect/ui` section of `node_modules/effect/AGENTS.md`, the guides in
  `node_modules/effect/ai-docs/src/90_ui/` and `node_modules/effect/src/ui/`, for what the
  installed version really supports. Check the sources, not your memory of the library.

## Assess

1. **Industry and comparable-tool contrast.** Compare the API's concepts, mental model, names, and
   defaults against how the film/video field and comparable tools solve the same problem:
   - Code-driven video tools: Remotion, Motion Canvas, HyperFrames, fframes, Manim (whichever cover
     this domain).
   - Filmmaking, editing, animation, audio, and graphics references where relevant: NLEs (DaVinci
     Resolve, Premiere, Final Cut), OpenTimelineIO, After Effects, DAWs, CSS / Web Animations, etc.
   - Read primary docs when you have web access. If you cannot verify a tool's exact API or model,
     explicitly mark it as `unverified` rather than guessing.
   - Ask: What do these tools treat as first-class here? What naming or mental model did the field
     converge on and why? Where does corte's design genuinely improve on them (e.g., for coding
     agents or revisions), and where does it reinvent, omit, or fight a proven concept?
2. **The film's contract.** What the film means decides the API.
   - Name the domain thing each export represents (an asset, an occurrence, a shot, a moment, a
     view, a service) and who owns its lifetime. Keep dependency injection (`R`) separate from data
     the film carries.
   - State, in one sentence an author could rely on, what each export promises. Does the public
     signature actually say it — including time semantics (exact time vs frame vs sample time, where
     they differ), failure modes in `E`, and requirements in `R`?
   - Compare with the simplest composition of existing corte primitives that expresses the same
     thing. A new concept has to earn its surface area; a wrapper that only moves arithmetic around
     doesn't.
3. **Revision cost and agent ergonomics.** Write a small first use from the public API alone, then
   revise it as a filmmaker or coding agent would: lengthen a line, change a duration or tempo, swap
   an asset, change the aspect ratio, insert a shot.
   - Which relationships survive by themselves, and which offsets, keys, names, frame numbers, or
     copies of state must be fixed by hand?
   - Where is the obvious code silently wrong, or full of ceremony (keys/names that must match,
     redundant wrappers, confusing defaults)?
   - Can an agent see what changed through corte's inspection tools (`corte timeline`, `corte
     frame`, `Film.still`, typed errors) without reading internals?
4. **Fitted to the examples.** Write a small, realistic film snippet that no existing example
   covers. Does the API still read cleanly and stay coherent, or was its shape bent around today's
   examples?
5. **Parity with upstream Effect and Effect UI twins.** For each new, changed, or extended export,
   name its closest twin in Effect UI (`Html`, `OpenTui`, `ai-docs` examples) or Effect's modules.
   `.agents/skills/idiomatic-effect-ui/references/parity.md` lists the usual ones and how to
   compare.
   - Write the two shapes side by side, from the installed sources: argument order and what each
     argument means, names, what's required, defaults, what's returned.
   - An export this change only extends counts whole: check the parts it already had too.
   - Every difference without a stated reason in the code or docs is a deviation, however small.
6. **Effect and Effect UI idiom.**
   - Expected failures are `Schema.TaggedError`s in `E`, requirements show in `R`, types are derived
     from Schemas, semantic primitives are branded, and services/layers sit at the boundaries.
   - Props, Model, and shared state (`shares`/`reads`) match the Effect UI ownership table;
     headless components, keys, and slots follow Effect UI; frames stay pure (no Commands in them).
7. **Type-level contract.** Does the type checker enforce the contract at call sites?
   - Look for contract holes in the public signature: loose overloads, optional-field bags where
     invalid combinations compile, unbranded primitives that can be swapped, values constructible in
     invalid states, or compiler errors that don't tell an agent what to fix (quote the actual error
     text when relevant).
   - Verify non-obvious type claims or proposed signatures with `tsc --noEmit`.

## Rules

- Don't edit tracked files.
- Do **not** run runtime repro scripts or create files under `out/review/`.
- For type-level checks of call sites or proposed signatures, use a temporary
  `tests/zz-review-*.test.ts` checked with `bun --bun tsc --noEmit`, and delete it when done.
  `git status --short` must end clean.
- Ground every finding: cite exact exports/files/lines in corte, exact files in
  `node_modules/effect/` for upstream twins, and primary docs (or mark `unverified`) for external
  tool comparisons.
- Suggest an alternative signature only if you checked that installed `effect` / `effect/ui`
  supports it, say whether you did, and show a few lines of film code using it.

## Report

- **Verdict:** `sound`, `sound with API tweaks`, or `rethink`, plus a one-line recommendation.
- **Design & contract findings**, ranked by design impact (no implementation bugs):
  1. Film contract, domain model, and revision-cost issues (include before/after film snippets).
  2. Idiomatic Effect / Effect UI and type-level contract gaps (include the misleading or broken
     call site).
  3. Unnecessary surface area (features better composed from existing primitives).
  Each finding states its severity, evidence, a concrete alternative signature with usage snippet,
  and whether feasibility was verified against installed `effect`.
- **Industry & comparable-tools contrast** (table: API / concept | Comparable tool or field
  reference | How they model it | Difference & what transfers to corte; mark any unverified
  reference).
- **Deviations from upstream Effect / Effect UI twins**, apart from the findings and unranked
  (table: API | Upstream twin + file | Difference | Stated reason | Suggested shape). List every
  one, small ones included.
- **Generalization check:** one short film snippet outside current examples and how the API holds
  up.
- **Against `DESIGN.md`:** the principles this API leans on, the ones it breaks, and anything on
  the "Not decided yet" list it settles without saying so. A few lines.
- At most about 900 words, not counting the two tables.
