# Interactive pilots brief

The user wants corte's home to become something you play: crazy, full of easter eggs that lead you
deeper into madness, with interactions, dark, strange and interesting, passing through different
games the way Inscryption does (a card game in a cabin that turns out to be an escape room, then an
8-bit RPG, then found footage, then files the game deletes). Their words: "quiero que sea loco… tiene
que tener mucho easter egg pero que te lleve por locura, tiene que tener interacciones". And: "armá
pilotos de ideas hasta que alguna me convenza".

So you build a PILOT: a small playable piece, two to five minutes of play, rough where it doesn't
matter and sharp where it does (the first ten seconds, each turn into a new game, the sound). It
must make the person want to keep clicking. It is judged by playing it, on a laptop and on a phone.

Read `examples/funcion/plan/descent.md` for the full thinking behind the descent, the cast and the
one rule (what Clac cuts is gone). Clac, a rubber-hose 1930 clapperboard, is the only character
that must stay; it is friendly on the surface and dark behind the smile (its dark face shows for a
few frames at a time, never as a long jump scare). The person's humor is Deadpool's: fourth wall
broken, every sweet beat undercut. Every interaction is also a way to feel what corte does (it makes
films from TypeScript and gives an agent eyes and ears on them: `corte frame` says what a frame
shows, `corte listen` how a mix sounds), never a feature list. The real install is `bun add corte`;
the real site is corte.fedeya.sh. On-screen text in English.

## Where and how

- Build a standalone static page in `apps/docs/public/funcion/<your folder>/index.html` with its
  own JS and CSS files beside it (vanilla JS modules, canvas or DOM, Web Audio; no build step, no
  imports from the site's code). It will be served as-is from a Vercel preview, so use relative
  paths only, and keep the folder under 25 MB.
- Don't touch anything else under `apps/`, `packages/` or `examples/` except your own folder. Other
  agents build other pilots and films in the same worktree at the same time.
- Assets you can copy into your folder: Clac's traced key poses `examples/rollo/assets/keys/*.svg`
  (idle, jump, clap, dark, sweet2, bend, wave, show, back, sing, sign, lunge, scheme, plus beret,
  curtain, typewriter), gloves `examples/rollo/assets/gloves/*.svg`, the site's brand art
  `apps/docs/public/brand/`, the cartoon's stills and loops in `apps/docs/public/rollo/` (frames,
  hero, lost, the band mp3s), the foley in `examples/rollo/assets/foley/*.flac` (convert to mp3 or
  ogg with ffmpeg). New pictures: `bun run corte generate image "<prompt>" --ref
  examples/rollo/assets/ref/clac.png --size 1024x1024 --json` (look at each take with Read; the
  framing paragraphs in `examples/rollo/scripts/poses.sh` keep the style; trace with
  `/tmp/funcion/venv/bin/python examples/rollo/scripts/trace.py <png> <out dir> 1 1 <name>` when you
  want SVG). New short films or loops: make them with corte (`bun run corte render …`, read
  `skills/corte/SKILL.md`), in `examples/funcion/<your folder>/`. New sounds: Web Audio synthesis,
  or FluidSynth with `~/.cache/corte/sounds/MuseScore_General.sf2` as `examples/rollo/scripts/band.ts`
  does. Record generated assets in your folder's `CREDITS.md`.
- Sound matters: browsers start audio only after a gesture, so make the first click part of the
  fiction (a ticket torn, a coin, a candle lit).
- Test it yourself: serve the folder (`python3 -m http.server` on a free port), drive it with
  Playwright (`require('playwright')` may need `npx playwright` from your folder; on this Mac a
  cached chromium lives under `~/Library/Caches/ms-playwright`), take screenshots at 1440×900 and at
  a phone size (390×844), read them, and play the whole path through at least once by script. Fix
  what's broken before reporting.
- Edit files with the editor tool, not with shell heredocs or sed. Don't commit, don't run git
  commands that change anything.

## Report

When it plays end to end, stop and report: the folder, how to play it (and the secret path, if
any), what works, what's weak, and screenshots' paths of each game it passes through.
