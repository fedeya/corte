# Agent pilot

A benchmark of how well a coding agent makes a film, and then revises it, with corte and with other
video tools: Stage 1 of #61. Each brief asks for a film whose cuts, sounds and shapes have exact
times, so a checker can grade it without anyone watching. The times come from the lengths of the
sounds the brief supplies, which an agent has to read rather than be told.

| File | What it does |
|---|---|
| [`briefs/`](briefs) | What to make (`dialogue`, `beat`, `footage`), and the change each revision asks for |
| [`spec.ts`](spec.ts) | The briefs' numbers: the sounds each supplies, and the shots, squares and sounds a film must have |
| [`check.ts`](check.ts) | Grades a film against its spec: format, the colour of each frame, all of it, the square and its size, which of `demo.mp4`'s frames each of its stretches shows, the tones in the mix, and silence everywhere else |
| [`fixtures.ts`](fixtures.ts) | Writes a brief's sounds and `footage`'s `demo.mp4`, and a reference film made with ffmpeg alone |
| [`setup.sh`](setup.sh) | Makes a fresh project for one run of one arm: the tool, its official docs, the brief, `./render` |
| [`revise.sh`](revise.sh) | Turns a delivered film into the start of its revision: new takes, `REVISION.md` |
| [`prompt.md`](prompt.md) | The task text every session gets, the same for every arm |
| [`score.ts`](score.ts) | Scores a directory of runs: the checker, renders, usage, what the revision changed |
| [`bench` branch](https://github.com/fedeya/corte/tree/bench) | Each run's data and what it found, one folder a run, kept apart from the code |

`tests/agent-pilot.test.ts` holds the checker to the reference films: it passes them, and fails
ones with a cut three frames late, a square too big, shots coloured only round the edge, a hum
under the lines, a hit that rings on or is cut short, shots darker than the brief's colours, or footage
whose sound is three frames late or whose picture is taken a tenth of a second ahead of it.

## Running a pilot

From the repository's root, for each arm, brief and session, with `RUNS` a directory outside the
repository:

```sh
RUNS=$(mktemp -d)/pilot-runs
benchmarks/agents/setup.sh corte dialogue "$RUNS/corte-dialogue-1"
# a fresh agent session, given the initial prompt in prompt.md
benchmarks/agents/revise.sh dialogue "$RUNS/corte-dialogue-1"
# another fresh session, given the revision prompt
bun benchmarks/agents/score.ts "$RUNS" usage.json > results.json
```

The arms are `corte`, `remotion` and `revideo`. Name runs `<arm>-<brief>-<session>`: `score.ts`
reads the arm and the brief from the name. Usage is what the harness that ran the sessions
reports, as JSON keyed by `<run>:initial` and `<run>:revision`, each with `tokens`, `toolUses` and
`ms`.

Runs sit outside the repository, a worktree's included: inside it, an agent finds the repository's
own skills by walking up from its project, as opencode found `.claude/skills/corte`. To keep a run,
open a pull request against the [`bench` branch](https://github.com/fedeya/corte/tree/bench) with a
folder named for its day and what it measured: its `README.md`, `results.json`, usage, and what each
session wrote as patches, as the runs there do.

What's held fixed: the model, the prompt, the brief and its sounds, and each tool at a pinned
version with its docs at a pinned commit (see `setup.sh`). What's measured: whether the film passes,
renders, tokens, tool uses and time, and for a revision, the lines it changed, the lines with a
number in them, and anything that passed before and fails after.

## Comparing two versions of the corte skill

Pack each build from `packages/corte/dist`. Install the tarballs and their skills in fresh
projects with neutral names. Keep the same renderer, assets, model, tool permissions and prompt
on both sides. Include both a shot that needs a specialist guide and one that can skip it.
Save the first type check, final render checks and which references the agent actually opened.

Count usage across the whole session, through verification. Tool replies, including documentation
and rendered frames, enter the model as input on subsequent requests. Count each model response
once by ID even if the transcript splits it into several records. For providers with separate
counters for uncached input, cache writes, cache reads and output, sum those four for `tokens`.
If the input counter already includes cached tokens, count them only once. Keep the breakdown
beside the score so repeated reads can be distinguished from new input. Report missing usage as
unknown. File size and the number of lookups alone cannot measure the cost of a session.
