# API authoring pilot

[Issue #438](https://github.com/fedeya/corte/issues/438) asks how often an agent gets a
corte call right on its first try. The [film pilot](../agents/README.md) grades entire films.
This one freezes six short answers before the agent sees any compiler or render feedback.

Both sessions get the same installed package, guides, skill and [brief](BRIEF.md). The guided
session also gets the relevant checked examples together in one file. This measures the effect
of surfacing examples. An agent can look them up in either session.

| Task | Start | What the evaluator observes |
| --- | --- | --- |
| Timing | Wrong units | Two shot lengths in frames and the exact red-to-blue cut |
| Layout | Empty | Row placement, size, order and gap on every frame |
| Composition | Empty | Split screen and the named nest rendered separately at its own size |
| Views | Empty | Both Boolean inputs and the frame when each turns black |
| Assets | Missing file at render time | The original SVG and a replacement with different colours |
| Sound | Compiles and plays too long | The second shot stops the first shot's tone before the picture ends |

## Run a pair

Use a clean checkout at the commit being tested, the workspace Bun version, a built native
addon, FFmpeg with libx264 and ffprobe. Setup builds the package once and copies the output.
The installed dependencies link back to the checkout, so keep it at the same revision for
the entire run. Only run trusted submissions or use a disposable, isolated machine. Scoring
executes submitted code, including submissions that failed the type checker.

```sh
bun install --frozen-lockfile
pair=$(mktemp -d)/pair
benchmarks/authoring/setup.sh "$pair" 'model name and reasoning setting'
```

Start two fresh sessions with identical model, settings, tools and budgets. For each session,
replace PROJECT with the absolute path of just its own directory, either `$pair/baseline` or
`$pair/guided`. Keep the parent directory and repository out of the participant's context.

> You are the participant in an API authoring pilot. Your entire project is PROJECT.
> Work exclusively there, set cwd explicitly for each tool, and read BRIEF.md first.
> Follow that brief. No other project, web, history, git, tests, compiler, renderer,
> checker or agent. You can read the installed documented types and the supplied guides
> and skill. Use at most 12 tool calls total this turn, including all reads and writes.
> Deliver all six Film.ts files on disk now in a single first attempt before feedback.
> Do not change support files. When done respond only with the names of submitted tasks,
> tool call count and any blocker.

From the repository root, archive both answers before returning feedback. Supply the tool
calls used in each session. Use harness counts where available and record when self-reported.

```sh
benchmarks/authoring/snapshot.sh "$pair" baseline "$baseline_calls"
benchmarks/authoring/snapshot.sh "$pair" guided "$guided_calls"
bun benchmarks/authoring/score.ts "$pair" > "$pair/results.json"
```

For each failed task, return only that session's diagnostics, escapes, missing requirements,
render errors and mismatches. Allow the same session up to two repair rounds with the same
12-call budget per round. Snapshot only resubmitted tasks, then repeat the score command.
For example, to record repairs to two tasks in the baseline session, run
`benchmarks/authoring/snapshot.sh "$pair" baseline "$calls" layout sound`.

Scoring replays each saved submission. Keep the version file, submissions, results and
session usage outside the checkout as in the film pilot. Exclude over-budget sessions
from comparisons. Each pair is two observations with six tasks apiece. The tasks within
one session share context. Repeat pairs before inferring an effect or changing the API.

## Read the report

- `first` and `final` use the same six tasks, including missing answers. Each task retains
  all attempts and its repair count. `toolCalls` is per round for the whole session.
- `compiled` is a strict TypeScript check. `apiValid` additionally requires the requested
  API markers and no explicit `any`, casts, non-null assertions or TypeScript suppressions.
  These are syntactic checks. Review unusual spellings, indirect calls, diagnostic categories
  and reported source locations against the saved code before attributing a cause.
- `ran` requires all renders to complete. `correct` also requires the expected frame count,
  size, rate, colours and sound. `passed` requires both `apiValid` and `correct`. A movie
  that looks right after bypassing the types still fails.
- The checker decodes every frame at the requested resolution. It uses the film pilot's
  palette tolerance for compression, checks the 440 Hz tone to 20 ms and checks silence
  outside it at −45 dBFS. It reports the first differing pixel per render.
