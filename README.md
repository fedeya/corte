# corte's benchmark runs

This branch holds what corte's benchmarks found, one folder a run, apart from the code: `main` holds
the harness that makes them, in [`benchmarks/agents`](https://github.com/fedeya/corte/tree/main/benchmarks/agents),
and this branch shares no history with it.

Each folder is named for the day it ran and what it measured, and holds:

- `README.md`: what ran, against which build of corte and which other tools, what came out and what
  it says, and its limits.
- `results.json`: what `score.ts` made of every run, film by film.
- `usage.json`, and `usage-cumulative.json` where there is one: what each session cost.
- `initial/` and `revisions/`: what each session wrote, as a patch.

| Run | What it measured |
|---|---|
| [`2026-12-04`](2026-12-04) | The first pilot: corte, Remotion and Revideo on the `dialogue` and `beat` briefs, sessions as Claude subagents |
| [`2026-12-04-fontless`](2026-12-04-fontless) | corte again after #106, a film without text needing no font |
| [`2026-12-04-fonts`](2026-12-04-fonts) | corte again after #109, fonts as values |
| [`2026-12-05-opencode`](2026-12-05-opencode) | corte and Remotion through the opencode CLI, on #114 |
| [`2026-12-05-footage`](2026-12-05-footage) | The `footage` brief, for #92: a recording's picture and sound kept together through a new trim, speed and shot |

A run is added by a pull request against this branch, its folder made by the harness on `main`.
Figures from different runs compare only where their README says so: the model, the harness that ran
the sessions and the build of corte differ between them.
