# Live broadcast (experiment for #733)

Can corte keep a 3D scene and a 2D overlay running in a native window at 1280×720, 30 fps,
while events arrive at unpredictable times, with no length known up front? This is a small
football broadcast for a coding agent: a pitch, a ball, players, two cameras and a scoreboard.

- `TestsStarted` starts an attack. `TestsPassed` shoots and awards a provisional goal.
- `TestDeleted` calls VAR: the last few seconds replay at half speed from behind the goal,
  then the goal is disallowed. The live match goes on underneath, so a goal scored during the
  replay counts, once. The next `TestsStarted` confirms the goals not under review.
- The clock and the camera keep moving while the agent is idle.

## Run it

SDL3 opens the window (`brew install sdl3`; set `SDL3_LIBRARY` if it isn't where Homebrew puts it).
In a fresh checkout, build the native addon first: `bun run build:native`.

```sh
# Interactive: type JSON lines, {"type":"TestsPassed"}, or press 1, 2, 3 in the window. Esc closes.
bun examples/live/main.ts

# The repeatable fixture, at the times it gives, recorded to an MP4 as the window shows it
bun examples/live/main.ts --fixture examples/live/fixture.jsonl --no-stdin --seconds 40 --record out/live.mp4

# The fixture sent on stdin in real time, as an agent's hook would, and 60 s measured after warmup
bun examples/live/send.ts --loop | bun examples/live/main.ts --seconds 65 --warmup 5 --report out/live.json

# As a web page: everyone with the printed link watches one match and presses its buttons.
# Frames go out as MJPEG (960×540 at 20 fps is about 24 KB a frame). To share it beyond
# this machine: tailscale funnel --bg --https=8443 http://127.0.0.1:8733
bun examples/live/web.ts --scale 0.75

# Stills of the fixture's key moments, without a window
bun examples/live/stills.ts
```

`tests/live-match.test.ts` checks the score and the ball at chosen times, a goal scored during
the replay, the replay's clock and camera, and that the log folds to the same match every time
and event by event as the host folds it.

## How it works

| File | What it does |
| --- | --- |
| [match.ts](match.ts) | The match as a fold over timestamped events: `apply` one event, `advance` the clock through timed transitions (a restart, a review's decision), `at` the state at any time from the log. The ball is a pure function of the play and the time. |
| [Broadcast.ts](Broadcast.ts) | The views: a `Space` world (pitch, goals, stands, players, ball, the gantry and behind-the-goal cameras) under a 2D scoreboard, banners and a ticker. Props are the match now and the match the picture shows. |
| [stage.ts](stage.ts) | Loads the fonts, prepares a Skia canvas, mounts `Broadcast` once with `VideoUI.mount`, and draws a frame from props to RGBA. |
| [window.ts](window.ts) | SDL3 through `bun:ffi`: a window, a renderer and a streaming texture as scoped resources; `present` copies RGBA into the texture; `poll` reads keys and the close button. |
| [main.ts](main.ts) | The host: the monotonic clock, input from stdin, keys and a fixture, the frame loop, the recording and the report. |

The replay uses the same fold as live play: the picture shows `Match.at(log, replayTime)` from
the second camera while the scoreboard shows the live state, so replaying never applies an
event twice. One frame is in flight at a time (capture, draw, present). Frame `n` is due at
`n / 30` s from the start; when drawing falls behind, the loop draws the latest due frame and
counts the skipped deadlines, and every event that arrived is still folded in, in order.

## Results

Apple M5 Max, macOS 27.0.1, Bun 1.4.3, native addon built in release (`bun run build:native`),
Skia on Metal, SDL3 3.4.18's Metal renderer, TypeScript run from source. 60 s after a 5 s warmup,
events sent on stdin in real time by `send.ts --loop` (20 events, 6 goals, 2 of them disallowed):

| | p50 | p95 | max |
| --- | --- | --- | --- |
| Frame, start to present (ms) | 7.3 | 9.4 | 15.8 |
| Capture: props to scene (ms) | 1.7 | 2.5 | 9.7 |
| Raster: Skia + Space to RGBA (ms) | 4.3 | 5.4 | 13.8 |
| Copy into the SDL texture (ms) | 0.9 | 1.2 | 1.6 |
| Present (ms) | 0.1 | 0.2 | 0.3 |
| Interval between presents (ms) | 33.4 | 36.9 | 42.3 |
| Event received to its frame presented (ms) | 21 | 37 | 41 |

- 30.0 fps presented: 1800 of 1800 deadlines, none skipped, 2 presented after the next
  deadline (timer wake-ups, not drawing: no frame took more than 16 ms).
- The budget is 33.3 ms; a frame uses about a quarter of it. Raster is the largest cost.
- Latency is mostly waiting for the next frame: an event is folded in when the next frame starts.
- Resident memory 773 MB after warmup and 772 MB at the end: nothing grows per frame.
- Closing with `--seconds` or Ctrl-C closes the scope: the texture, renderer and window are
  destroyed, SDL shuts down, then the canvas and the mounted tree are released, and the process
  exits. Esc and the window's close button end the same loop; they weren't tried in an automated run.

## What corte could reuse, and what a live host still needs

Reused as is: `VideoUI.mount` (the tree mounted once, each capture commits new props),
`Assets.load` and the Skia `Rasterizer` (assets loaded once across frames), Space's GPU renderer,
the layout and text of the overlay, and `Canvas.rgba`.

What the host had to work around:

1. **Mounting can't bind a view's resources to the loaded assets.** A film's preparation
   provides its views a private binding, so the sources they name (Space's renderer, its
   meshes, a picture a view reads from a file) are loaded into the canvas's assets. `VideoUI.mount`
   has none: drawing its scene fails with `Source of pixels "corte/Space" is missing`, and the
   error's advice, to pass the source to `Assets.load`, can't be followed because Space's source
   isn't public. `stage.ts` imports the private binding. A live host needs a public way to mount
   against loaded assets, such as mount taking the `Loaded` it draws with.
2. **No clock without a length.** `Video.Now` needs a length and a frame rate, which a session
   that runs until the window closes doesn't have. The views take seconds as props instead; a
   live clock (a moment with no end) would let views read `Video.Time` and use `Animation.progress`.
3. **No presentation path.** `Canvas.rgba` reads every frame back to the CPU (about 1 ms for the
   copy into SDL, plus Skia's readback inside raster). That's cheap at 720p30; at 1080p60 the next
   experiment is drawing into a surface the window presents, without the copy.
4. **Measuring time** needs the monotonic clock (`Clock.monotonicTimeNanos`); `Clock.currentTimeNanos`
   follows the wall clock.

Left for later, as the issue says: commentary, live audio, an OpenCode integration, streaming and
MP4 highlights.
