# Footage: a recording with its own sound, then a new trim, speed and shot

For #92: whether an agent plays a video with its sound, in sync, by the common path, and keeps it in
sync through a revision that changes the trim, the speed and what comes before it. The `footage`
brief gives `demo.mp4`, 8 seconds whose frames each carry their own index as a code and whose sound
is a 220 Hz bed and a 1 kHz beep a second. The film is a red second, the recording from its second 2
to 6 with its sound, and a blue second. The revision plays it from 1.25 to 5.75 at 1.5 times its
speed, its sound sped up with it, after a yellow second inserted before it.

The checker reads each frame's code and fails a film where any frame of the recording shows a frame
of it more than one away from where its time falls; it times the bed to where the recording shows,
and each beep, to 20 ms, at its own pitch or at the pitch the speed gives it. It passes ffmpeg
references of both versions, one sped up as a tape, and fails one whose sound is three frames late
or whose picture is a tenth of a second ahead of its sound (`tests/agent-pilot.test.ts`).

Every session ran with the opencode CLI (`opencode run -m openai/gpt-6.2-sol#high --auto`), with the
prompts of [`prompt.md`](https://github.com/fedeya/corte/blob/main/benchmarks/agents/prompt.md). corte was built from `main` at `bb8a6bb` (#130 merged:
`Footage.play` returns a `Footage.Clip`, drawn with `h.video.clip`), Remotion at 4.0.548 with its
skills as in the earlier pilots. The two sessions of an arm ran at once, corte's first.

## What came out

All 8 films pass every check, with no regressions after the revisions: every frame of the recording
shows the source frame its time gives, in both versions, and its sound starts and ends with its
picture.

| Arm | Phase | Tokens, last step | Tokens, all steps | Time | Tool uses | Renders |
|---|---|---:|---:|---:|---:|---:|
| corte | initial | 47,608 | 653,228 | 92 s | 36.5 | 1 |
| Remotion | initial | 32,142 | 264,890 | 95 s | 30.0 | 1 |
| corte | revision | 41,706 | 418,282 | 69 s | 28.0 | 1 |
| Remotion | revision | 36,820 | 386,230 | 90 s | 35.0 | 1 |

Means over the two runs of each arm, as in the [previous opencode run](../2026-12-05-opencode/README.md).
Per run: [`results.json`](results.json), [`usage.json`](usage.json) and
[`usage-cumulative.json`](usage-cumulative.json). What each session wrote: [`initial/`](initial)
and [`revisions/`](revisions).

The revisions, in the sources:

| Run | Lines | What it took |
|---|---:|---|
| corte-footage-1 | +11 −1 | a `Yellow` view and its shot; `Footage.play(Demo, { from: "1.25 seconds", to: "5.75 seconds", rate: 1.5 })` |
| corte-footage-2 | +11 −1 | the same |
| Remotion-footage-1 | +13 −8 | `trimAfter` and `playbackRate` on `<OffthreadVideo>`, and the stretch's length worked out by hand: `(sourceOut - sourceIn) / recordingSpeed` frames, the film's length summed from it |
| Remotion-footage-2 | +14 −6 | the same, and the blue shot's start summed from the yellow's and the stretch's |

## What it says

- **Both corte sessions wrote the common path first time:** `Footage.play(Demo, { from, to })` in
  the shot, `yield* Film.until(clip.end)`, the clip returned, and `h.video.clip(clip, h.reads.time)`
  in the view, filling the frame. Neither drew the recording any other way, overrode its time, or
  forgot to draw it; `corte check` passed both. Neither had to work out the shot's length.
- **corte's revisions changed the three facts the brief changed, and nothing else:** the trim and
  the rate as options of `Footage.play`, and the yellow shot. The shot's end and the blue shot moved
  with `clip.end`. Remotion's sessions had to work out the stretch's length in frames from the trim
  and the rate, and the film's length and the blue shot's start from it; both did it right.
- **Picture and sound held together through the revision in every film:** the checker found no
  frame more than one off its source time, and no beep more than 20 ms off, in any of the eight.
- **corte's first delivery read more:** 2.5 times Remotion's tokens over all steps, in the same
  time. One of the two corte sessions loaded the corte skill (18 k characters) on top of
  `compositions.md` (22 k), the footage types and three more guides; Remotion's read its two short
  skill files and `OffthreadVideo`'s source. The revisions cost about the same.
- **A hard cut on a sound clicks, in both tools alike.** The brief's trims fall where the bed
  crosses zero, so none of the eight clicks. Rendered again from a source whose bed is a cosine, cut
  at its peak, both revisions click at the cuts: −47 dB above 4 kHz in a 5 ms window for corte,
  −49 to −52 dB for Remotion. Neither fades a clip's edges; that's a follow-up, not a fault of the
  sync.

## Limits

Two sessions per arm, one model, one brief, and a film of flat shots and a coded recording. The runs
sat inside the repository, so opencode found the repository's `.claude/skills/corte`, the skill
`corte install skill` ships: one corte session loaded it in each phase, and no Remotion session had
a skill other than its `docs/`. Stopping a clip early, muting it, and drawing it a second time are
covered by `tests/footage.test.ts` and `corte check`'s warnings (#130), not by this brief.

## Checked again with a sharper source

The sessions ran with a `demo.mp4` whose beeps were alike every second, so a film that took its
sound from another second than its picture would have passed (#142's review). `demo.mp4` now beeps
at its own place and for its own length each second, and a reference with its sound a second early
fails every beep. The eight films, rendered again from the sources each session wrote with the new
`demo.mp4`, all still pass: their sound comes from the same stretch as their picture.
