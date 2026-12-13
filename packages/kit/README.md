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
| [Typography](src/typography.ts) | Animated titles, timed words and transitions between text and shapes | `Video`, `Text.layout`, `Moment`, `Animation`, `Path`, `Points` |

Import the catalogs you use from the shared Kit entry point in the same installation.

```ts
import { Film, Sound, Video } from "corte-video"
import { Foley, Futz, Look, Typography } from "corte-video/kit"
```

Move existing recipe imports from the package root or individual catalog paths to this entry point.
Keep the calls themselves unchanged.

When adapting a recipe in a film, replace `@corte/core/` and `@corte/geometry/` with `corte-video/`.
Use one `corte-video/Path` import for both packages’ path operations.

## Titles and lyrics

Render five short films with their own soundtracks. Each uses fonts in the checkout.

```sh
bun run corte render examples/kit/Amanecer.ts --output out/Amanecer.mp4
bun run corte render examples/kit/Pulso.ts --output out/Pulso.mp4
bun run corte render examples/kit/Orbita.ts --output out/Orbita.mp4
bun run corte render examples/kit/Anagrama.ts --output out/Anagrama.mp4
bun run corte render examples/kit/Luna.ts --output out/Luna.mp4
```

- Narrow the title in [Amanecer](../../examples/kit/Amanecer.ts). Each new line rises in turn.
- Change the beat in [Pulso](../../examples/kit/Pulso.ts). The lyric and the band follow it together.
- Edit the message in [Orbita](../../examples/kit/Orbita.ts). Each click and keystroke share one mark.
- Swap the words in [Anagrama](../../examples/kit/Anagrama.ts). Shared letters trade places.
- Change the crescent in [Luna](../../examples/kit/Luna.ts). The dots gather into the new shape.

## Where a new piece goes

See the [package map](../../PACKAGES.md) for the full list of modules and their dependencies.

- Core owns time, layout, rendering and playback. Kit uses the modules a film can import.
  If a recipe needs a private function, find the general capability a film also needs.
- A discipline can serve many recipes. Rigging solves for poses. A particular character's
  walk belongs in Kit. Google Fonts describes font inputs. A choice of faces for a title
  could be a recipe.
- Director chooses what to use. Inspection and Studio tools can read the resulting film.
  Neither Core nor Kit depends on those tools.

## Adding a recipe

1. Write an ordinary function in the relevant catalog. Take options and return the same
   value a film could make. Read time from the film and take a seed for variation.
2. Add a TSDoc example importing from `corte-video`. For a new catalog follow
   [the module conventions](../../AGENTS.md) and use `@category kit` in [the index](src/index.ts).
3. Demonstrate it in a film. Test the result in `packages/kit/test`, including a revision
   and, for motion, a seek back to the same frame. Run `bun run test --project kit`,
   `bun run test tests/kit.test.ts tests/package-boundaries.test.ts` and `bun run check`.
