# Local video renderer comparison

This is the companion to the [comparison page](https://corte.fedeya.sh/features/comparison).
Each renderer makes the film from editable source. Source-level calibration and agent delivery
are separate experiments.

| Case | Output | What the checker sees |
| --- | --- | --- |
| `graphics` | 360 frames, 1920×1080, 30 fps, silent H.264 | Frame count and color at ten cues: the entrance, chart, hard cuts, wipe, end card and changed accent |
| `footage` | 180 frames, 640×360, 30 fps, H.264/AAC | Second 2 through second 6 of the same synthetic clip, surrounded by one-second plates; reads frame numbers encoded in the footage and independently times the audio |
| `orbit` | 150 frames, 1280×720, 30 fps, silent H.264 | Two editable cuboids, one light and a camera orbit; verifies the foreground piece crosses and covers the body in three sampled poses |
| `hybrid` | 180 frames, 640×360, 30 fps, H.264/AAC | Same trim and source audio, plus transparent 3D compositing and two timed captions; checks the embedded source frame, audio, captions and moving foreground |

The footage clip's magenta field and black-and-white cells make it a machine-readable frame ruler.
The orbit and hybrid allow differences in shading, antialiasing and encoding. Neither exercises
complex glTF, HDR, instancing or shadows cast onto footage.

## Reproduce

From the checkout root on Apple Silicon macOS, with this workspace's dependencies, FFmpeg,
Rust/Cargo, Node/npm and `gh` installed. Setup installs each arm and provisions Chrome as needed.
The 3D setup links the workspace's native renderer into the locally packed corte install.

```sh
WORK=$(mktemp -d)
for case in graphics footage orbit hybrid; do
  bash benchmarks/comparison/setup.sh "$WORK/$case" "$case"
  python3 benchmarks/comparison/run.py "$WORK/$case" "$WORK/$case-exports" --case "$case"
done
python3 benchmarks/comparison/run.py "$WORK/graphics" "$WORK/graphics-stills" --phases still still-edit
```

Keep the generated lockfiles to identify the resolved dependencies if you repeat the experiment.
The four arm versions were corte at `2bc5f84d`, fframes 1.4.2, HyperFrames 0.10.15, and
Remotion 4.0.548. The renderer machine was an M5 Max (18 CPU cores, 36 GB RAM), macOS 27.0.1,
with FFmpeg 9.0.2 on `PATH` for validation. Each tool's own output and log records its effective
encode path; no common FFmpeg binary was substituted.

## Clocks and evidence

- There is an unscored preflight before each series. Six blocks then run serially, in seeded,
  shuffled tool order. Leave the machine idle for comparisons; the calibration did not sample
  system load or temperature. It retains the observed range, including slow runs.
- `prepared` starts a new process with packages and caches prepared. fframes can reuse the
  project binary; Remotion enters through its source and may reuse webpack's cached work.
  A persistent browser or pre-served bundle is a separate experiment. corte used resvg for
  the graphics case; incremental export was off. fframes used Skia/Metal for 2D, and its
  wgpu renderer for the orbit, composited by the Skia backend. HyperFrames and Remotion capture
  through Chrome; the orbit uses Three.js in both and the Remotion integration is `@remotion/three`.
- `source-edit` changes one source literal between two contrasting accent colors, then
  exports. `still` and `still-edit` run the tool's terminal still command at frame 180.
  They do not measure a live preview, and setup/preflight is not an install-to-first-frame clock.
- Validation is outside the clock; command time ends when the process exits. Check failures and
  missing outputs still get rows. MP4s are decoded and checked per case; passing does not establish
  equal bitrates, exact pixels, visually equal encoding quality, or statistical equivalence.
- corte and Remotion request x264 veryfast, CRF 18; the fframes scaffold uses x264 medium,
  CRF 20, tune animation. HyperFrames uses CRF 18 and its own encoder policy. For the orbit its
  source lint also flags `Math.random()` internal to the bundled Three.js; the scene uses a
  deterministic camera path, and exports are still checked independently.

`trials.jsonl` is written beside the movies and logs. The included [results](results) retain
the measured wall times, observed checks, and commands with machine-local paths removed.
The docs’ labeled thumbnails are decoded from measured MP4s. Graphics uses frame 180, source-edit
block 6; footage frame 80 and orbit frame 74, both from prepared block 1; hybrid uses frame 95
from prepared block 1. Each tool's thumbnail is decoded from its own output and resized to 480×270.

## Iterating

Use a disposable graphics workspace for these tests:

```sh
python3 benchmarks/comparison/workflows.py "$WORK/graphics" "$WORK/incremental" incremental
python3 benchmarks/comparison/workflows.py "$WORK/graphics" "$WORK/variants" variants --blocks 3
```

The incremental test changes only the last accent while validating that earlier accents stay
original. Seed a fresh cache per block, then compare a normal export with a second incremental
export in randomized order. Cache creation is timed separately.

Variants export five accent values with no source changes. fframes keeps its release binary
and passes the color as a runtime argument. Remotion reuses a bundle and launches a new browser
per CLI render. corte takes JSON props; HyperFrames takes `--variables-file`. Preparation and
each variant's validation are outside the export sum.

For interactive preview, run `preview.mjs` beside an install of `playwright-core`, with a graphics
workspace, a new evidence path and the Chrome executable. If copied outside this directory, set
`BENCHMARK_FIXTURES` to its path. The script clocks launch to the first visibly correct frame in
an already running browser, then save to a new correct frame with the tab open. For corte it runs
the same Bun watcher that the CLI starts, directly, to keep shutdown inside the process group.
It tests three browser editors; fframes's native preview needs different instrumentation.

## Agent dialogue calibration

One session per arm and phase; each phase had an eight-minute limit. The five arms ran concurrently
on the same Mac using Codex CLI 0.172.0, GPT‑6.2 Sol, medium effort, fresh sessions and the same
brief. Installed dependencies, the per-arm local docs, the fixtures, and the generated launchers
came from [`../agents/setup.sh`](../agents/setup.sh). fframes used its CPU scaffold in the agent
sandbox with the Cargo registry available offline. Browser jobs could use loopback; the prompt
requested no internet, but the sandbox did not enforce that restriction.

The prompt directed each agent to read only project files and local docs, to keep editable source
and a `delivery.sh` that calls `./render`, and to render and inspect `out/film.mp4` before finishing.
The revision started from each agent's own initial source and the new brief and WAV. The original
delivery was moved aside before that session. All ten MP4s passed the shared checker.

[`replay.sh`](../agents/replay.sh) rebuilt the recorded source and launcher in new projects, using
installed dependencies but no preceding MP4. It then repeated the revised build with a 2.4-second
WAV in place of the 1.8-second WAV and no other source changes. Agent session durations include
thinking, editing, checking, and setup work inside the session. They do not estimate repeatable
success rates, isolated render speed, or creative preference.

The rhythm and footage runs used [`calibrate.py`](../agents/calibrate.py) with the same model and
limit, with two fresh starts per workflow and brief. An invalid initial delivery blocks its revision. The
[`results/beat-footage-agents.jsonl`](results/beat-footage-agents.jsonl) file retains both phases of
all planned attempts. [Blind creative judging](../agents/creative) is a separate study.
