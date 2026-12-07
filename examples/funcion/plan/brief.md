# Builder brief

You build one of the three variants in `plan/scripts.md` as a finished draft, with sound. Read that
file first: its "What every variant must do" is the bar. The person who will judge it loved Cuadro
and Turbina (visual ambition, a trip) and was bored by films that were feature lists in costume, by
flat TTS voices, by long intertitles and by held poses that only hop. Their humor is Deadpool's.
Music has to pull: they diagnosed earlier films as "una cuestión musical".

## Where things are

- Work only in `examples/funcion/<your folder>/` (weasel for A, setback for B, vault for C). Never
  edit `packages/`, `apps/`, `examples/rollo/` or another variant's folder. Import from
  `examples/rollo` read-only when it helps (`look.ts` has the print shader `Print`/`Printed`,
  `Dust`, the palette and fonts; `keys.ts` the traced key poses; `stage.ts` stage, cards, iris,
  shadows; `clac3d.ts` the 3D toon Clac; `sounds.ts` synthesized sounds). Copy and change a file
  into your folder when you need it different.
- Read the corte skill (`skills/corte/SKILL.md` and its references, `corte-api.md` while coding,
  `sound.md` and `score.md` for the score, `review.md` before judging) and look at
  `examples/rollo/reel/Corten.ts` and `examples/rollo/reel/Cast.ts` for how this cast is drawn and
  how a film is laid out here. Run commands from the repo root with `bun run corte <command>`.
- Clac's model sheet is `examples/rollo/assets/ref/clac.png`; the existing key poses are
  `examples/rollo/assets/keys/*.svg` (their source PNGs are not in git). New poses, props,
  backgrounds: generate them freely with `bun run corte generate image "<prompt>" --ref
  examples/rollo/assets/ref/clac.png --size 1024x1024 --takes 2 --json` (see
  `examples/rollo/scripts/poses.sh` for the framing paragraphs that keep the style), look at each
  take with Read before using it, and trace keepers to SVG with
  `/tmp/funcion/venv/bin/python examples/rollo/scripts/trace.py <png> <out dir> 1 1 <name>` (the
  venv has vtracer, Pillow and numpy). Record every generated asset in your folder's
  `assets/CREDITS.md` in the format of `examples/rollo/assets/CREDITS.md`, no absolute paths.
- Music with real instruments: `examples/rollo/scripts/band.ts` writes MIDI and plays it with
  FluidSynth (`/opt/homebrew/bin/fluidsynth`) and the MuseScore General SoundFont at
  `~/.cache/corte/sounds/MuseScore_General.sf2`; copy its MIDI writer into your folder's own
  `scripts/score.ts`. Its 1928 optical filter made the old film's sound muffled and small: choose
  your chain on purpose, a period colour without losing punch.
- New sound effects are part of the job: the old film used clicks, pops and an organ stab. Give
  this one the era's effects men: slide whistle, xylophone runs, temple blocks, ratchet, bulb horn,
  flexatone, musical saw, timpani, cymbal choke, tuba blats, jaw-harp boings, muted-trumpet voices.
  GM instruments through FluidSynth or `Sound.synth`, whichever sounds better.

## How to work

1. Score first: tempo map, then the score rendered to a WAV, then the picture cut to its beats
   (each hit in the script lands on a beat or a bar line). Check it with `corte listen`.
2. Build the peak first as a proof, then the rest in order. After each shot, type-check with
   `bun --bun tsc --noEmit` from the repo root (its config covers examples; ignore errors in other
   variants' folders, which are being built at the same time), `corte check`, and a `corte strip`
   you actually read.
3. Animate, don't hold: rubber-hose bounce on the beat (squash and stretch on whole drawings),
   everything in the world breathing to the band, smears or multiples on fast moves, camera moves,
   irises, wipes. Generate more key poses rather than reuse one that half fits.
4. Look at every picture part by part before saying it looks right: `corte frame --at … --focus
   <View>` crops at full size; check hands (thumb and palm on the right side), where limbs meet
   bodies and shoes, overlaps, text that is cut.
5. Render the whole film to `examples/funcion/<folder>/out/<folder>.mp4`, loudness about −16 LUFS
   integrated and true peak under −1 dBTP (check with `corte listen`).
6. Edit files with the editor tool, not with shell heredocs or sed. Don't commit; don't run git
   commands that change anything.

## Report

When the draft renders, stop and report: the mp4's path, its length, what works, and an honest list
of what is still weak (by timecode), plus anything corte lacked that slowed you down. Don't call it
good without having looked at frames from every shot.
