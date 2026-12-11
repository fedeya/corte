# The screening room

Where the person sees every candidate the studio made, plays them with sound, compares them, and
leaves notes the agent can act on: pilots, story reels, rough and fine cuts, revisions, the final
film. Nobody should have to find scattered files or open one preview per candidate.

## Contents

- Building it
- screening.json
- Blind, then informed
- Comparing
- Notes and decisions
- Without a browser
- History

## Building it

The room is built from `studio/screening.json` by this skill's `scripts/screening.ts` (in a
project, `.agents/skills/corte-director/scripts/screening.ts`):

```sh
bun .agents/skills/corte-director/scripts/screening.ts studio            # writes studio/screening.html and studio/screening.md
bun .agents/skills/corte-director/scripts/screening.ts studio --serve    # also serves it on http://127.0.0.1:3211, saving notes
```

Start it served, in the background, and give the user the address: served, every note and decision
is written to `studio/notes.jsonl` as it's made, and a reel added to `screening.json` shows when the
page is reloaded. Opened as a file, the page still plays everything, keeps notes in the browser, and
copies them as Markdown for the user to paste. Each reel gets its duration from `ffprobe` and a poster
drawn with `ffmpeg` into `studio/posters/`. The page only serves itself, its posters and the reels
the manifest lists, on this machine only.

## screening.json

```json
{
  "film": "La vaca y el cubo",
  "screenings": [
    {
      "id": "pilots-1",
      "title": "Pilots, round 1",
      "blind": true,
      "question": "Which of these would you rather watch for two minutes?",
      "reels": [
        {
          "label": "A",
          "file": "A/out/pilot-v1.mp4",
          "title": "Textura faltante",
          "intent": "A nature documentary that turns into a trip when a cow eats a missing texture",
          "director": "the subject's world",
          "version": 1,
          "took": "3 render passes",
          "note": "the background is a placeholder",
          "poster": 6.5
        },
        { "label": "B", "file": "B/out/pilot-v1.mp4", "title": "…", "intent": "…" },
        { "label": "C", "file": "C/out/pilot-v1.mp4", "status": "failed: Space needs a GPU this machine lacks" }
      ]
    }
  ]
}
```

| Field | Holds |
|---|---|
| `film` | The film's working title |
| `screenings[].id` | A short name (`pilots-1`, `reel-2`, `rough-v1-vs-v2`): notes refer to it |
| `screenings[].title`, `question` | What the screening is, and the one question it asks the viewer |
| `screenings[].blind` | Show only labels until the viewer reveals: no titles, intents, directors or recommendation |
| `reels[].label` | A, B, C… in a screening of directions; `v1`, `v2` for versions of one film |
| `reels[].file` | The video, from the studio folder (`../out/rough-v2.mp4` for the film's own `out/`) |
| `title`, `intent`, `director`, `note` | Shown once revealed: what it is, what it's for, whose angle, what's placeholder |
| `version`, `status`, `took` | Its version, `rendered` or what went wrong, and what it cost, counted in render passes |
| `poster` | The second its poster is drawn from (default: 40 percent in) |

Shuffle the order of directions before labeling them, so A isn't always the one you'd pick.

## Blind, then informed

Pitches frame what people see: a well-written treatment makes its pilot look better, and a
recommendation makes it look best. So the first screening of directions is blind:

1. **Blind**: the viewer plays the pilots knowing only their labels and the screening's question,
   leaves notes and a first preference.
2. **Informed**: they reveal what each one is, read the treatments, and hear your recommendation
   and the first viewers' notes. Then they decide.

Both are kept: a note left blind is marked so. When blind and informed preferences disagree, say so
when you report the screening: it's worth knowing whether the description or the picture decided.

Screenings of one film's versions (a rough cut against its revision) needn't be blind; screenings
in the director benchmark always are.

## Comparing

The page shows every reel of a screening side by side with a poster, a duration and its notes, and
offers:

- **Play in turn, full size**: one after another, each heard whole: the fairest comparison for
  sound and for anything longer than a few seconds.
- **Play together**: all at once, muted but the one clicked, for picture against picture (a look,
  a motion, a cut at the same moment).

Put things in the same screening only when they answer the same question at the same fidelity:
pilots against pilots, a revision against the version before it. Don't screen a study beside an
audition (`directors.md`, Fidelity).

## Notes and decisions

Under each reel the viewer types a note and presses Enter: it is stamped with the second the video
is at. Under each screening they decide: **prefer** one, **reject all**, **another round**, or
**combine**, each with a reason (only a preference may go without one). Served, these go to
`studio/notes.jsonl`, one JSON object a line:

```json
{"screening":"pilots-1","label":"A","version":1,"at":4.2,"text":"the cow's turn is the best moment","kind":"note","blind":true,"time":"…"}
{"screening":"pilots-1","label":"B","kind":"decision","decision":"pick","text":"it moves; A only looks good","blind":false,"time":"…"}
```

Read the notes after every screening. Copy them into `studio/decisions.md` with what you did about
each, and the choices into the taste file's verdict log (`taste.md`). Notes carry over sessions in
the file; a later session reads them before anything else.

When the user answers in chat instead, write their notes into `notes.jsonl` yourself, with the
screening, the label and the second they named, so every note lives in one place.

## Without a browser

`studio/screening.md` is the same room as text: every screening, every reel with its file, length,
poster, status, cost and intent, and every note and decision so far. It's rebuilt with the page.
Give it to a user without a browser, or to an agent reviewing the studio's state.

## History

Add a screening for every round and keep the old ones: pilots, then the chosen film's reels and
cuts, each version against the one before. The page then reads top to bottom as the film's history,
and the final film can be screened beside the pilot it came from.
