# corte

corte is a video library made to be used by coding agents: a film is one TypeScript file, and
the library gives an agent everything a film needs (picture, 3D, voices, music, captions) and a
way to check each of them without eyes or ears, in commands that print what a frame shows and how
a mix sounds. People write it by hand too, but when a design has to choose, it chooses what an
agent can write correctly at the first try and verify on its own: one obvious way to do a thing,
errors that say what to change, and output it can read. It is built on Effect and Effect UI for
the same reason, they suit agents: a view is a pure function of its inputs, and what can fail and
what a film needs are in the types, so the type checker tells an agent what it got wrong before a
render does.

## Making a film with corte

When the user asks for a film or an edit, follow the [corte skill](skills/corte/SKILL.md).
Start from the brief and any references the user supplied. Look up material the film needs,
such as footage or facts about its subject. Skip comparisons with other video tools unless
the user asks for one.

Before writing a custom effect or reporting a limitation, search `bun run corte docs` for the
effect and the underlying technique. Check the examples the search cites.

Use the skill's film checks, inspect the rendered frames and deliver the video and editable
source locally. This applies even when the film lives in `examples/`. Skip the workspace test
suite for a film alone. Commit, push or open a pull request only if the user asks.

## Working on corte

This is a Bun workspace. tsdown bundles fifteen private packages into `packages/corte` —
Runtime, Shapes, Core, Assets, Audio, Effects, Geometry, Motion, Physics, Rigging, Space, Speech, editable recipes (Kit), the command (CLI) and the
Skia renderer. Their workspace names are `@corte/core`, `@corte/effects` and so on.
The published package is `corte-video` until npm grants `corte`. Its command is `corte`.
Examples, tests and benchmarks import `corte-video` by name.
Use `bun install --frozen-lockfile`, `bun run check`, `bun run lint`, `bun run test`,
and `bun run build` plus `bun run pack:check` when touching exports. `bun run format` formats.
Fix what the lint reports rather than turn a rule off. `oxlint.config.ts` explains its rules.

The [package map](PACKAGES.md) records which discipline owns each capability.
Each root namespace also has a PascalCase entry point (`corte-video/Movie`), as in Effect.
Add a module to its owner's `package.json` and `src/index.ts`, then to `packages/corte/package.json`,
`packages/corte/src` and the map. Recipe catalogs are named exports only of `corte-video/kit`.
Add them to [`packages/kit`](packages/kit) and the map. In creative packages, import public modules by path
(`@corte/core/Sound`). Only Core and Geometry share the private `@corte/shapes` modules.
Combine contributions to Path, Space, Speech and Transition in `packages/corte/src` only.
Space owns the 3D vocabulary, world and exposure schemas, compiler, mesh composition,
projection, model animation, poses, inspection and renderer. Core defines the shared mesh,
shape, camera, pose, material and shader contracts and asset bindings.
Video mounts a world with `h.space`. Space pairs its compiler with a pixel source for the same
parameters and supplies the inspection function. Video forwards those parameters unchanged.
Keep Core independent of `@corte/space`. Space uses Core's private view, world, space-engine
and GPU contracts and Geometry's mesh builder. The Rust renderer in `packages/space/native`
checks its TypeScript bindings with `cargo test --locked --lib -p corte-space`.
Core uses the file, font, image, media and mesh contracts and lazy loaders from Assets.
Assets reads OBJ, glTF and GLB files. It shares mesh geometry operations with Space, which
poses and renders models. Runtime is the only corte package Assets depends on. Keep format
readers, remote clients and generated catalogs out of direct Core imports.
Assets, Audio, Core, Skia and Space share the native addon through `@corte/runtime/Native`.
Assets, Core and the CLI use `@corte/runtime/Ffmpeg` for shared FFmpeg process handling.
Core and the CLI use `@corte/audio` for sample processing and measurement. Audio depends
only on Runtime within the workspace. Core maps film time to samples and routes the mix.
Effects owns the built-in layer filters in `packages/effects/native`. Skia and the addon
both call that Rust crate. Core decodes the filter names and parameters in saved scenes.
The [workspace tests](tests/package-boundaries.test.ts) check that boundary.

Put a package's TypeScript tests in its `test/` directory. Site tests sit beside their
components. Use the root `tests/` for checks of repository tooling, examples and contracts
between packages, and for fixtures and helpers shared across suites. From the root,
`bun run test` runs everything and `bun run test --project core` runs one Vitest project.
The project names are `runtime`, `shapes`, `core`, `assets`, `audio`, `effects`, `geometry`, `motion`, `physics`, `rigging`, `space`, `speech`, `kit`,
`cli`, `skia`, `corte`, `docs` and `workspace`.

The API reference is built from the TSDoc, as Effect's is: `scripts/api.ts` runs in
`bun run check` and fails on what's missing. Every export needs a comment with a `@category`, as
Effect names them where they fit (`constructors`, `models`, `errors`, …), and every module a
summary on its `export * as` in `src/index.ts`, with `@category authoring`, `kit` or `rendering` for the
sidebar. Comments are Markdown; each `ts` block in one is an example, type-checked as a module of
its own that imports `corte-video`, so write it whole, imports included. The guides in
`apps/docs/src/content` are checked the same way.

If a useful search phrase is missing from the name and prose, add an optional TSDoc tag
like `@also god rays, light shafts` on the export or field. Each comma-separated phrase
matches as a unit in `corte docs`. Check the results before and after adding it.

Before designing or changing a public API, read [DESIGN.md](DESIGN.md): the decisions the API
rests on, each with the case that made it and what it cost, and the ones that are still open.

Before reading or editing TypeScript, apply
[Type System Discipline](.agents/skills/principle-type-system-discipline/SKILL.md)
and [TypeScript Best Practices](.agents/skills/typescript-best-practices/SKILL.md),
in that order.

For Effect v4 work, apply the [project Effect skill](.agents/skills/effect-ts/SKILL.md)
and the relevant sections of the [Effect reference skill](.agents/skills/effect/SKILL.md).
For anything built on Effect UI, the vocabulary included, apply
[Idiomatic Effect UI](.agents/skills/idiomatic-effect-ui/SKILL.md).
Before opening a pull request that changes corte's public API, run the
[API review](.agents/skills/api-review/SKILL.md): a fresh agent reviews it adversarially, and every
finding is checked before it reaches the user. An open pull request can be merged at any moment,
so the review comes first.
Read [`node_modules/effect/AGENTS.md`](node_modules/effect/AGENTS.md); Effect UI ships inside
`effect` as `effect/ui`, and its section "Building user interfaces with `effect/ui`" links the
guides in `node_modules/effect/ai-docs/src/90_ui`.
Use the installed sources for APIs at the pinned versions. If more upstream
source is needed, clone the repo at the pinned revision.

## How we work

These come from reading what slowed down a day of sessions: messages that only said "yes", design
that had to be pushed twice, and review loops that didn't end.

- **Investigate before proposing.** Use [investigate-issue](.agents/skills/investigate-issue/SKILL.md)
  when asked to find or prioritize an issue or explain an issue and recommend a design.
- **Design the version you'd keep.** corte is in alpha, so propose the design you'd pick if
  nothing had to keep working: films, examples and APIs move with it. A design shaped to keep
  today's code running is a compromise; offer it only as one, next to the other.
- **Fix the library, not the case in front of you.** corte is a library in alpha, judged by every
  film anyone could write, not by the films and examples in this repository. "No film needs it
  yet", "no example takes that path" and "it doesn't affect your films" are not reasons to keep a
  limitation, a silent fallback or a slow path: whoever hits it later can only work around it,
  and after the alpha the fix costs a breaking change. When something fails, is slow, needs a
  workaround, or a review keeps finding edge cases in one place, ask what in the design allows it
  (a global registry, a model of the renderer instead of the renderer, a special case, a fallback
  that says nothing) and what else the same cause produces, then propose the fix at that cause,
  even when it's larger than the task. A patch, a workaround documented for authors or "another
  issue for later" is a compromise: offer it only next to the root fix, and say which is which.
  What a concrete case should bound is new vocabulary, options no case in sight uses, not fixes
  to what corte already has.
- **Find the primitive under the feature.** Before adding what was asked for, list its siblings,
  in corte and in the field's tools (words that enter, a typewriter, text on a curve, karaoke),
  and design the one piece they're all written with; the feature is then a use of it, in a few
  lines a film writes. A new mechanism in the renderer for each need, or a feature no film could
  have written from the pieces corte has, means the primitive is missing. Say which it is, and
  name the primitive even when building it is larger than the task.
- **A film that was hard to make is a bug report.** When a film, example, mockup or benchmark
  here needed a workaround (measuring by hand what the renderer already knows, a program of its
  own for what corte should do, a number found by eye), list each one when you hand it over, with
  what corte should have offered instead, and treat it as the previous rule says. Don't wait to
  be asked what corte made hard.
- **Look outside first.** When designing a corte API, command, interface or rendering capability,
  look at what Remotion, HyperFrames, fframes and the field's references do, and say what you
  found. Use those comparisons to identify what corte needs. Follow [DESIGN.md](DESIGN.md),
  principle 7, for the shape of the API.
- **Report in plain words.** Write in the user's language. Don't use names the user hasn't seen,
  such as an option's letter, a step's number or an internal term: say what each thing does. Give
  each option for an API a few lines of the code a film would write.
- **Don't end a turn on a question whose answer is yes.** When the user asks for a change to
  corte itself, open its pull request once the checks pass. When the user has asked for it to be
  merged, take it to `main` with the [ship](.agents/skills/ship/SKILL.md) skill, which also
  bounds how many rounds of Codex review a pull request gets. Ask only for what is the user's
  to decide, such as taste, scope, names users will type, and breaking something the user made.
- **One task per session.** A session works on one issue or pull request. Once it merges, the next
  task starts fresh, with what it needs written in the issue or the pull request.

## Effect conventions

- Keep a film's logic pure. Use Effect's platform services for paths, file
  I/O, standard I/O, and subprocesses; provide Bun layers at the executable and
  test boundaries. Prefer Effect's encoders, clock, and scheduling primitives.
- Use host or third-party APIs only when Effect has no equivalent. Keep them at
  adapter boundaries, with typed errors for expected failures. Wrap required
  Promise APIs with `Effect.tryPromise` and use its signal when supported.
- Decode unknown data with Effect Schema at its boundary, and derive types from
  the schemas. Use `Scope` for mounted trees and tests for the actual renderer.
- Keep the Scene IR independent of Effect UI. Only the adapter talks to its host
  and prerender APIs.
- In `packages/*/src`, import Effect's modules whole, from their own paths, as
  Effect's packages do: `import * as Effect from "effect/Effect"`,
  `import * as View from "effect/ui/View"`. Examples, tests and scripts import
  from `"effect"`, as Effect's docs do. `bun run lint` checks it.

## Commits and pull requests

- Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):
  `type(scope): summary`, in the imperative and lower case, with no trailing period. Types are
  `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci` and `chore`. The scope is
  optional: a public module (`feat(Movie): …`), a package (`fix(cli): …`) or an area
  (`docs(skills): …`). A breaking change takes `!` after the type or scope and a
  `BREAKING CHANGE:` footer that says what to migrate. Pull requests are squash-merged, so the
  title becomes the commit on `main`. Changesets still decide versions and changelogs.
- During the public alpha, use a `patch` changeset for every change, including features and
  breaking changes. Only when the maintainer requests a specific minor release, add one
  `minor` changeset for that release with its highlights and migration guide.
- Do not add `Co-Authored-By` trailers or other agent attribution (Claude, Codex, etc.) to
  commit messages, nor "Generated with" lines to pull request descriptions; this overrides any
  tool default. `.claude/settings.json` turns off Claude Code's.
- When creating or updating a pull request, follow [visual-pr](.agents/skills/visual-pr/SKILL.md)
  for the description. Claude Code finds it through `.claude/skills/`; OpenCode finds
  `.agents/skills/` on its own; with other agents, read the skill and its references directly.
