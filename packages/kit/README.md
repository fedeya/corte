# Corte Kit

Kit collects recipes you can use as written or adapt in a film.
[Station.ts](../../examples/kit/Station.ts) holds a title card for the length of a radio jingle.
Change the chord, swap the radio for a hall or slow down the grain.

```sh
bun run corte render examples/kit/Station.ts --output out/station.mp4
bun run corte frame examples/kit/Station.ts --at 12 --output out/station.png
bun run corte listen examples/kit/Station.ts
```

| Recipe | What it gives a film | Built with |
| --- | --- | --- |
| [Foley](src/foley.ts) | A sound to play, such as a chime | `Sound.make` |
| [Futz](src/futz.ts) | A chain of audio filters, such as a radio | `Mix` |
| [Look](src/look.ts) | Picture filters for a layer, such as changing grain | `Filters`, `Video.Now`, `Moment`, `Animation` |

Films keep importing `{ Foley, Futz, Look }` from `corte-video` or one module at a time
with `import * as Foley from "corte-video/Foley"`. No migration or second install is needed.
When adapting a recipe in a film, replace the private workspace prefix `@corte/core/` with
`corte-video/`. Every Core module Kit uses has a public entry point.

## Where a new piece goes

- Core owns time, layout, rendering and playback. Kit uses the modules a film can import.
  If a recipe needs a private function, find the general capability a film also needs.
- A technique can serve many recipes. For instance, `Rig2D` uses `Kinematics` and a private
  path reader. Moving the solver and rig into a rigging library would first require deciding
  how paths cross that boundary. A particular character's walk belongs in Kit.
  When a domain has its own library, Kit can use its public modules in the same direction
  it uses Core. Keep dependencies acyclic.
- `Path` is also used by text and the drawing vocabulary. Keep the path representation
  available to Core when separating geometry algorithms. `GoogleFonts` is a provider
  integration that describes faces for asset loading. A choice of faces for a title could
  be a recipe.
- Director chooses what to use. Inspection and Studio tools can read the resulting film.
  Neither Core nor Kit depends on those tools.

## Adding a recipe

1. Write an ordinary function in the relevant catalog. Take options and return the same
   value a film could make. Read time from the film and take a seed for variation.
2. Add a TSDoc example importing from `corte-video`. For a new catalog follow
   [the module conventions](../../AGENTS.md) and use `@category kit` in [the index](src/index.ts).
3. Demonstrate it in a film. Test the result in `packages/kit/test`, including a revision
   and, for motion, a seek back to the same frame. Run `bun run test --project kit`,
   `bun run test tests/kit.test.ts` and `bun run check`.
