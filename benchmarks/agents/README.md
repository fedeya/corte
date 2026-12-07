# Agent pilot

A benchmark of how well a coding agent makes a film, and then revises it, with corte and with other
video tools: Stage 1 of #61. Each brief asks for a film whose cuts, sounds and shapes have exact
times, so a checker can grade it without anyone watching. The times come from the lengths of the
sounds the brief supplies, which an agent has to read rather than be told.

| File | What it does |
|---|---|
| [`briefs/`](briefs) | What to make (`dialogue`, `beat`, `footage`, `captions`), and the change each revision asks for |
| [`spec.ts`](spec.ts) | The briefs' numbers: the sounds each supplies, and the shots, squares and sounds a film must have |
| [`check.ts`](check.ts) | Grades a film against its spec: format, the colour of each frame, all of it, the square and its size, which of `demo.mp4`'s frames each of its stretches shows, the tones in the mix, and silence everywhere else |
| [`fixtures.ts`](fixtures.ts) | Writes a brief's sounds and `footage`'s `demo.mp4`, and a reference film made with ffmpeg alone |
| [`setup.sh`](setup.sh) | Makes a fresh project for one run of one arm: the tool, its official docs, the brief, `./render` |
| [`revise.sh`](revise.sh) | Turns a delivered film into the start of its revision: new takes, `REVISION.md` |
| [`replay.sh`](replay.sh) | Rebuilds an audited delivery in a new directory and checks it; for dialogue, `retake` swaps only the WAV |
| [`calibrate.py`](calibrate.py) | Runs the common Codex cohorts in preinstalled projects and checks the first delivery before permitting a revision |
| [`prompt.md`](prompt.md) | The task text every session gets, the same for every arm |
| [`score.ts`](score.ts) | Scores a directory of runs: the checker, renders, usage, what the revision changed |
| [`bench` branch](https://github.com/fedeya/corte/tree/bench) | Each run's data and what it found, one folder a run, kept apart from the code |

`tests/agent-pilot.test.ts` holds the checker to the reference films: it passes them, and fails
ones with a cut three frames late, a square too big, shots coloured only round the edge, a hum
under the lines, a hit that rings on or is cut short, shots darker than the brief's colours, or footage
whose sound is three frames late or whose picture is taken a tenth of a second ahead of it.

## Running a pilot

From the repository's root, for each arm, brief and session, with `RUNS` a directory outside the
repository. Before starting, save the full list of planned run names in `planned.json`, for example
`["corte-dialogue-1", "fframes-dialogue-1", "hyperframes-dialogue-1"]`.

```sh
RUNS=$(mktemp -d)/pilot-runs
benchmarks/agents/setup.sh corte dialogue "$RUNS/corte-dialogue-1"
# a fresh agent session, given the initial prompt in prompt.md
benchmarks/agents/revise.sh dialogue "$RUNS/corte-dialogue-1"
# another fresh session, given the revision prompt
bun benchmarks/agents/score.ts "$RUNS" usage.json planned.json > results.json
bash benchmarks/agents/replay.sh dialogue revision "$RUNS/corte-dialogue-1" "$RUNS/rebuilt-corte"
```

The arms are `corte`, `fframes`, `hyperframes`, `remotion`, `revideo` and `general`.
`general` has the same local general-purpose tools but no video composition framework or
video-authoring skill. It does not stand in for the free-choice arm in #61.

Start timing the agent after setup. For `fframes`, setup builds the generated Rust scaffold in
release mode; its later `./render` calls include any rebuild needed for changes to the film.
For `hyperframes`, setup installs the pinned CLI and gets its browser ready. Keep the generated
dependency locks with the run so the initial setup can be identified.
On macOS, use `FFRAMES_BACKEND=cpu` at setup if the agent's sandbox cannot open a Metal context,
and report that choice with the results. Before replay, inspect the delivery script and source;
replay runs the recorded script with the installed tools but no earlier outputs.

Name runs `<arm>-<brief>-<session>`: `score.ts` reads the arm and the brief from the name. It follows
the planned list, including a failing row for each project that is missing. For older runs without
a plan it can still discover the projects on disk. Usage is what the harness that ran the sessions
reports, as JSON keyed by `<run>:initial` and `<run>:revision`, each with `tokens`, `toolUses` and
`ms`. Use `{}` when usage is unavailable.

Runs sit outside the repository, a worktree's included: inside it, an agent finds the repository's
own skills by walking up from its project, as opencode found `.claude/skills/corte`. To keep a run,
open a pull request against the [`bench` branch](https://github.com/fedeya/corte/tree/bench) with a
folder named for its day and what it measured: its `README.md`, `results.json`, usage, and what each
session wrote as patches, as the runs there do.

For the common Codex calibration, install the five projects named `<arm>-<brief>-<session>` inside
`$RUNS/projects` first. Then run `python3 benchmarks/agents/calibrate.py "$RUNS" beat --iteration 1`.
Once the delivery scripts are reviewed, replay valid sessions into
`$RUNS/replay/<arm>-<brief>-<session>-<phase>` with `replay.sh`.
`python3 benchmarks/agents/calibrate.py "$RUNS" beat --collect --iteration 1` prints the planned
phases with delivery, checker and replay statuses, diagnostic failures, and usage when reported.

What's held fixed: the model, the prompt, the brief and its sounds, and each framework at a pinned
version with its supplied docs (see `setup.sh`). What's measured: whether the film passes, renders,
tokens, tool uses and time, and for a revision, the lines it changed, the lines with a number in
them, and anything that passed before and fails after.

## Source-trim repair

[`diagnose.py`](diagnose.py) copies five installed baseline projects and builds the same footage
edit on each. Use a prepared `benchmarks/comparison/setup.sh … footage` workspace for corte,
HyperFrames and Remotion, and separate `FFRAMES_BACKEND=cpu setup.sh fframes footage …` and
`setup.sh general footage …` projects in the same baseline folder. The harness supplies the
editable fixtures, validates the clean output, then shifts the source trim in either direction
by one second while keeping the clip duration and picture/audio relationship. It verifies that
each broken starter fails before timing agents. Each direction is a separately launched session.

```sh
python3 benchmarks/agents/diagnose.py "$BASELINE" "$RUNS" --attempts 2
# Inspect the changes before running the saved delivery scripts.
mkdir -p "$RUNS/replay"
for project in "$RUNS"/projects/*-diagnosis-*; do
  bash benchmarks/agents/replay.sh footage repair "$project" "$RUNS/replay/$(basename "$project")"
done
python3 benchmarks/agents/diagnose.py "$BASELINE" "$RUNS" --attempts 2 --collect
```

The automated diagnosis score requires the correct before/after source-in numbers and a written
cause. The checker separately grades the repaired audio and picture, verifies the supplied
asset checksum, and records whether a clean rebuild passed.

## Captions and mix revision

Set up projects as for the common calibration, using `captions` as the brief. Compile the macOS
Vision text grader before running or replaying trials:

```sh
swiftc -O benchmarks/agents/caption-ocr.swift -o "$RUNS/caption-ocr"
export CAPTION_OCR="$RUNS/caption-ocr"
python3 benchmarks/agents/calibrate.py "$RUNS" captions
# Inspect the changes before running the saved delivery scripts.
mkdir -p "$RUNS/replay"
for project in "$RUNS"/projects/*-captions-1; do
  for phase in initial revision; do
    bash benchmarks/agents/replay.sh captions "$phase" "$project" "$RUNS/replay/$(basename "$project")-$phase"
  done
done
python3 benchmarks/agents/calibrate.py "$RUNS" captions --collect
```

The three supplied takes use distinct test tones. The revision reorders cards and provides a
longer take. The grader uses Vision to read one mid-cue frame for each burned-in caption, checks
caption presence and bounds on every frame, and measures voice tones and bed level at three
points within each cue and the tail. The general-purpose delivery used FFmpeg with a Swift
helper to draw its title cards.
Use `caption_mix.py reference` followed by `caption_mix.py check` to smoke-test both phases
against an independent reference. This tests fidelity to the specified edit, not subjective
caption styling or dialogue quality.
