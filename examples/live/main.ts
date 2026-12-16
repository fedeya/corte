import { BunRuntime, BunServices } from "@effect/platform-bun"
import { type Cause, Console, Effect, Fiber, FileSystem, Option, Queue, Stdio, Stream } from "effect"
import { Command, Flag } from "effect/cli"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { FetchHttpClient } from "effect/http"
import { Skia } from "corte-video"
import { height, width } from "./Broadcast.ts"
import * as Match from "./match.ts"
import { parse, readFixture } from "./source.ts"
import * as Stage from "./stage.ts"
import * as Window from "./window.ts"

// The live broadcast in a native window. The match clock starts when the window opens and runs
// until it closes. Events arrive on stdin as JSON lines, from the window's keys, or from a fixture
// at the times it gives; each is stamped on the monotonic clock as it arrives, folded into the
// match in order at the start of the next frame, and drawn on it.
//
// One frame is in flight at a time: capture, draw, present. A frame is due every 1/30 s from the
// start; when drawing falls behind, the loop draws the latest due frame and skips the stale ones,
// counting each skipped deadline, while every event is still folded in, in order.

const fps = 30
const budget = 1000 / fps
const keys = new Map<string, Match.Kind>([
  ["1", "TestsStarted"],
  ["2", "TestsPassed"],
  ["3", "TestDeleted"],
])

/** An event as it arrived: its kind, its time in a fixture, and when the host received it. */
interface Arrival {
  readonly kind: Match.Kind
  readonly at: number | undefined
  readonly received: number
  readonly from: "stdin" | "key" | "fixture"
}

interface FrameSample {
  readonly due: number
  readonly capture: number
  readonly raster: number
  readonly upload: number
  readonly present: number
  /** From the frame's start to its present returning. */
  readonly total: number
  readonly presentedAt: number
}

const percentile = (values: ReadonlyArray<number>, p: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] ?? Number.NaN
}
const round = (value: number) => Math.round(value * 100) / 100
const summary = (values: ReadonlyArray<number>) => ({
  p50: round(percentile(values, 50)),
  p95: round(percentile(values, 95)),
  max: round(Math.max(...values)),
})

// Writes what the window showed to an MP4, a frame per deadline, so it plays in real time.
const recorder = Effect.fn("Live.recorder")(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const frames = yield* Queue.bounded<Uint8Array, Cause.Done>(fps)
  const process = yield* spawner.spawn(
    ChildProcess.make(
      "ffmpeg",
      // Raw RGBA in, at the size and rate the window shows, H.264 out.
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        `${width}x${height}`,
        "-r",
        String(fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        file,
      ],
      { stdout: "ignore", stderr: "inherit", forceKillAfter: "2 seconds" },
    ),
  )
  const writing = yield* Stream.fromQueue(frames).pipe(Stream.run(process.stdin), Effect.forkScoped)
  return {
    write: (rgba: Uint8Array, times: number) =>
      Effect.forEach(Array.from({ length: times }), () => Queue.offer(frames, rgba), { discard: true }),
    finish: Effect.gen(function* () {
      yield* Queue.end(frames)
      yield* Fiber.join(writing)
      yield* process.exitCode
    }),
  }
})

const live = Effect.fn("Live.run")(function* (options: {
  readonly fixture: Option.Option<string>
  readonly seconds: Option.Option<number>
  readonly warmup: number
  readonly record: Option.Option<string>
  readonly report: Option.Option<string>
  readonly stdin: boolean
}) {
  const fs = yield* FileSystem.FileSystem
  const stdio = yield* Stdio.Stdio
  yield* Effect.addFinalizer(() => Console.error("canvas and mounted broadcast released"))
  const stage = yield* Stage.open
  const window = yield* Window.open({ title: "corte live · AGT v BUG", width, height })
  const recording = yield* Effect.forEach(Option.toArray(options.record), recorder)
  yield* Console.error(
    `window open on ${window.renderer}; keys 1 TestsStarted, 2 TestsPassed, 3 TestDeleted, Esc closes`,
  )

  const arrivals = yield* Queue.unbounded<Arrival>()
  const start = yield* Stage.millis
  const matchTime = (ms: number) => (ms - start) / 1000

  // stdin: a line per event, as an agent's hook writes them or a person types them.
  if (options.stdin) {
    yield* stdio.stdin.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line.trim() !== ""),
      Stream.runForEach((line) =>
        parse(line).pipe(
          Effect.flatMap(({ type, at }) =>
            Effect.flatMap(Stage.millis, (received) =>
              Queue.offer(arrivals, { kind: type, at, received, from: "stdin" }),
            ),
          ),
          Effect.catch((error) => Console.error(`ignored a line: ${error.message}`)),
        ),
      ),
      Effect.catch((error) => Console.error(`stdin closed: ${error.message}`)),
      Effect.forkScoped,
    )
  }
  // A fixture: each event delivered at its time on the match clock.
  if (Option.isSome(options.fixture)) {
    const events = yield* readFixture(options.fixture.value)
    yield* Effect.forEach(
      events,
      (event) =>
        Effect.gen(function* () {
          const wait = start + event.at * 1000 - (yield* Stage.millis)
          if (wait > 0) yield* Effect.sleep(`${wait} millis`)
          yield* Queue.offer(arrivals, {
            kind: event.kind,
            at: event.at,
            received: yield* Stage.millis,
            from: "fixture",
          })
        }),
      { discard: true },
    ).pipe(Effect.forkScoped)
  }

  const log: Array<Match.Event> = []
  const waiting: Array<{ readonly seq: number; readonly received: number; readonly from: Arrival["from"] }> = []
  const latencies: Array<{ readonly kind: Match.Kind; readonly from: Arrival["from"]; readonly ms: number }> = []
  const samples: Array<FrameSample> = []
  // Resident memory, to see whether frames leak: after warmup and at the end, in megabytes.
  const rss = Effect.sync(() => Math.round(process.memoryUsage().rss / 1e6))
  let rssAfterWarmup: number | undefined
  let state = Match.kickoff
  let drawn = -1
  let late = 0
  let closed = false

  while (!closed) {
    const frameStart = yield* Stage.millis
    for (const input of yield* window.poll) {
      if (input._tag === "Close" || input.key === "Escape" || input.key === "q") closed = true
      else {
        const kind = keys.get(input.key)
        if (kind !== undefined) yield* Queue.offer(arrivals, { kind, at: undefined, received: frameStart, from: "key" })
      }
    }
    if (Option.isSome(options.seconds) && matchTime(frameStart) >= options.seconds.value) closed = true
    if (closed) break

    // The frame due now; any between the last drawn and this one are skipped. A timer that fired
    // early waits out the rest of the frame.
    const due = Math.floor(((frameStart - start) / 1000) * fps)
    if (due <= drawn) {
      yield* Effect.sleep(`${Math.max(0, start + ((drawn + 1) / fps) * 1000 - frameStart)} millis`)
      continue
    }
    const time = due / fps

    // Every event that arrived, in arrival order, stamped on the match clock.
    for (const arrival of yield* Queue.clear(arrivals)) {
      const event: Match.Event = { kind: arrival.kind, at: arrival.at ?? matchTime(arrival.received), seq: log.length }
      log.push(event)
      waiting.push({ seq: event.seq, received: arrival.received, from: arrival.from })
      // In order, the fold goes on from where it is; an event stamped before it refolds the log.
      state = event.at >= state.time ? Match.apply(state, event) : Match.at(log, Math.max(state.time, event.at))
    }
    state = Match.advance(state, Math.max(state.time, time))

    const { rgba, timing } = yield* stage.draw(Stage.propsAt(log, state))
    const shown = yield* window.present(rgba)
    const presentedAt = yield* Stage.millis
    for (const record of recording) yield* record.write(rgba, drawn < 0 ? 1 : Math.max(1, due - drawn))
    drawn = due
    if (presentedAt > start + ((due + 1) / fps) * 1000) late++

    const seen = state.last?.seq ?? -1
    while (waiting.length > 0 && (waiting[0]?.seq ?? Infinity) <= seen) {
      const shownEvent = waiting.shift()
      const event = shownEvent === undefined ? undefined : log[shownEvent.seq]
      if (shownEvent !== undefined && event !== undefined) {
        latencies.push({ kind: event.kind, from: shownEvent.from, ms: presentedAt - shownEvent.received })
      }
    }
    samples.push({ due, ...timing, ...shown, total: presentedAt - frameStart, presentedAt })
    if (rssAfterWarmup === undefined && time >= options.warmup) rssAfterWarmup = yield* rss

    // Sleep until the next frame is due.
    const next = start + ((due + 1) / fps) * 1000 - (yield* Stage.millis)
    if (next > 0) yield* Effect.sleep(`${next} millis`)
  }

  for (const record of recording) yield* record.finish

  // ─── Report ───────────────────────────────────────────────────────────────────────────────
  const measured = samples.filter((sample) => sample.due / fps >= options.warmup)
  const first = measured[0]
  const last = measured.at(-1)
  const seconds = first === undefined || last === undefined ? 0 : (last.presentedAt - first.presentedAt) / 1000
  const intervals = measured.slice(1).map((sample, i) => sample.presentedAt - (measured[i]?.presentedAt ?? 0))
  const firstDue = first?.due ?? 0
  const lastDue = last?.due ?? 0
  const report = {
    window: { width, height, fps, renderer: window.renderer },
    measured: { afterWarmupSeconds: options.warmup, seconds: round(seconds), frames: measured.length },
    presentedFps: round(seconds > 0 ? (measured.length - 1) / seconds : 0),
    deadlines: {
      due: lastDue - firstDue + 1,
      presented: measured.length,
      skipped: lastDue - firstDue + 1 - measured.length,
      presentedLate: late,
    },
    frameMs: {
      total: summary(measured.map((sample) => sample.total)),
      capture: summary(measured.map((sample) => sample.capture)),
      raster: summary(measured.map((sample) => sample.raster)),
      upload: summary(measured.map((sample) => sample.upload)),
      present: summary(measured.map((sample) => sample.present)),
      interval: summary(intervals),
    },
    budgetMs: round(budget),
    eventToDisplayMs: {
      count: latencies.length,
      ...(latencies.length > 0 ? summary(latencies.map((latency) => latency.ms)) : {}),
      each: latencies.map((latency) => ({ ...latency, ms: round(latency.ms) })),
    },
    memoryMb: { afterWarmup: rssAfterWarmup, end: yield* rss },
    match: { score: Match.score(state), goals: state.goals, events: log.length },
  }
  const text = JSON.stringify(report, null, 2)
  yield* Console.log(text)
  if (Option.isSome(options.report)) yield* fs.writeFileString(options.report.value, `${text}\n`)
})

const command = Command.make(
  "live",
  {
    fixture: Flag.String("fixture").pipe(
      Flag.withDescription("Play a fixture's events at the times it gives, as JSON lines"),
      Flag.optional,
    ),
    seconds: Flag.Finite("seconds").pipe(
      Flag.withDescription("Close the window after this many seconds"),
      Flag.optional,
    ),
    warmup: Flag.Finite("warmup").pipe(
      Flag.withDescription("Seconds left out of the measurements"),
      Flag.withDefault(5),
    ),
    record: Flag.String("record").pipe(
      Flag.withDescription("Also write what the window shows to this MP4"),
      Flag.optional,
    ),
    report: Flag.String("report").pipe(Flag.withDescription("Write the measurements to this JSON file"), Flag.optional),
    stdin: Flag.Boolean("no-stdin").pipe(
      Flag.withDescription("Don't read events from standard input"),
      Flag.withDefault(false),
      Flag.map((off) => !off),
    ),
  },
  (options) => live(options).pipe(Effect.scoped),
)

BunRuntime.runMain(
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(Skia.layerGpu),
    Effect.provide([BunServices.layer, FetchHttpClient.layer]),
  ),
)
