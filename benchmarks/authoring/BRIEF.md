# Six small films

Work only inside this directory. Return one self-contained `<task>/Film.ts` for each task.
Use the installed `corte-video` and `effect`, export the film with `export default Film.entry(...)`,
and use the supplied files unchanged. Guides are in docs/, agent instructions in skill/, and
the installed package has documented types. Read EXAMPLES.md if present. No web, other projects,
generated media, additional packages, casts, non-null assertions, `any` or type suppressions.
Make all six submissions before running any compiler or film command. The evaluator checks
each independently and returns feedback. You have at most two further submissions per task.
On later attempts edit only failed tasks and keep the same rules. Do not run your own checks.

Every film is 160 × 90 at 10 fps. Use solid, opaque colours (red #ff0000, green #00ff00,
blue #0000ff, black #000000). Frames are numbered from zero. No audio except in sound.

1. **timing** — Repair the supplied film. Make the first shot red for exactly three frames
   and the next blue for five frames. Keep both lengths expressed in frames.
2. **layout** — Make a centered horizontal row of two 40 × 30 rectangles, red then blue,
   separated by 20 pixels. Use row layout to place them. Black background, six frames.
3. **composition** — Define a nest named `signal`, 80 × 90, with three frames of solid red
   then three of solid green. Play it on the right half of the main picture at normal speed.
   Fill the left half with solid blue throughout. The film ends with the nest.
4. **views** — The film receives JSON input `{"red": true}` or `{"red": false}`. Pass the
   Boolean as a typed prop to a single view. Read the shot clock in that view. Fill the
   first three frames with red when true and blue otherwise. Fill the next three frames
   with black, then end.
5. **assets** — Repair the supplied film. Show the adjacent badge.svg centered at its
   natural 80 × 50 size over black for six frames. The badge can be replaced.
6. **sound** — Repair the supplied film. Keep the supplied tone and shots. Start the tone
   in the red shot and stop that same playback 200 ms into the blue shot. Do not shorten
   the source, schedule a separate note or mute the mix. The remaining picture is silent.
