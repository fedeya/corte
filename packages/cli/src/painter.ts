import { Worker } from "node:worker_threads"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import type * as Scope from "effect/Scope"
import * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"

// Who writes a live region to the terminal. A render blocks its thread for a moment at a time,
// encoding a layer or building a scene, and a region drawn on that thread would freeze with it.
// So a worker thread writes it, a dozen times a second on its own clock: the lines it was last
// given, with what moves with time filled in as it writes them, the spinner, the REC light, the
// seconds gone and left. The render's thread hands it new lines whenever it's free.

/** A region on the terminal, written by a painter. */
export interface Canvas {
  /** The region's lines from now on, `columns` wide at most. */
  readonly show: (lines: ReadonlyArray<string>, columns: number) => Effect.Effect<void>
  /** A line to print above the region, once, as the console would. */
  readonly say: (text: string) => void
}

/** Opens a canvas for as long as its scope, and leaves the terminal as it found it. */
export interface Painter {
  readonly open: Effect.Effect<Canvas, never, Scope.Scope | Stdio.Stdio>
}

/** The lines a painter was last given. */
interface Shown {
  readonly lines: ReadonlyArray<string>
  readonly columns: number
}

/**
 * What a painter does, as one function that refers to nothing outside it, so a worker can run it
 * from its source: it keeps the lines it's given, fills in the parts that move with time, and
 * writes only the lines that changed since it last wrote.
 */
export const core = (write: (text: string) => void, now: () => number) => {
  const CSI = "\u001b["
  const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
  // As `Screen.clock` writes it.
  const clock = (milliseconds: number) => {
    if (!Number.isFinite(milliseconds)) return "–"
    const s = Math.max(0, milliseconds) / 1000
    if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)}s`
    const minutes = Math.floor(s / 60)
    return `${minutes}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`
  }
  // A part that moves with time is `ESC _ corte;kind;argument;length ESC \` and then `length`
  // characters of what it showed when it was drawn, which it shows still if nothing fills it.
  const opening = "\u001b_corte;"
  const fill = (line: string, at: number) => {
    let out = ""
    let from = 0
    for (let start = line.indexOf(opening); start >= 0; start = line.indexOf(opening, from)) {
      const end = line.indexOf("\u001b\\", start)
      if (end < 0) break
      const [kind = "", argument = "", size = "0"] = line.slice(start + opening.length, end).split(";")
      const length = Number(size)
      const shown = line.slice(end + 2, end + 2 + length)
      const value = Number(argument)
      const filled =
        kind === "spin"
          ? (spinner[Math.floor(at / 80) % spinner.length] ?? shown)
          : kind === "blink"
            ? Math.floor(at / 530) % 2 === 0
              ? argument
              : " ".repeat(length)
            : kind === "since"
              ? clock(at - value)
              : kind === "until"
                ? clock(Math.max(0, value - at))
                : shown
      out += line.slice(from, start) + filled.padEnd(length).slice(0, Math.max(length, 1))
      from = end + 2 + length
    }
    return out + line.slice(from)
  }
  let latest: Shown = { lines: [], columns: 0 }
  let shown: ReadonlyArray<string> = []
  let shownColumns = 0
  let opened = false
  const pending: Array<string> = []
  // Lines end in "\r\n", not "\n", which a terminal left without output processing doesn't bring
  // back to the margin; and in a reset, so no colour is left to fill what a line erases.
  const paint = () => {
    const at = now()
    const lines = latest.lines.map((line) => fill(line, at))
    const columns = latest.columns
    const messages = pending.splice(0)
    const whole = messages.length > 0 || lines.length !== shown.length || columns !== shownColumns
    if (!whole && lines.every((line, index) => line === shown[index])) return
    const move = shown.length <= 1 ? "\r" : `\r${CSI}${shown.length - 1}A`
    const body = whole
      ? `${CSI}0m${CSI}J${messages.map((message) => `${message}${CSI}0m\r\n`).join("")}${lines.join(`${CSI}0m\r\n`)}`
      : lines.map((line, index) => (line === shown[index] ? "" : `${CSI}0m${CSI}2K${line}`)).join(`${CSI}0m\r\n`)
    const start = opened ? "" : `${CSI}?25l${CSI}?7l`
    opened = true
    shown = lines
    shownColumns = columns
    write(`${start}${CSI}?2026h${move}${body}${CSI}?2026l`)
  }
  return {
    show: (lines: ReadonlyArray<string>, columns: number) => {
      latest = { lines, columns }
    },
    say: (text: string) => {
      pending.push(text)
    },
    paint,
    /** Erases the region, prints what's left to say, and gives the cursor back. */
    close: () => {
      latest = { lines: [], columns: 0 }
      paint()
      if (opened) write(`${CSI}0m${CSI}?25h${CSI}?7h`)
    },
  }
}

const interval = 80

// The worker: `core` from its own source, painting on a timer while a region is open, told what
// to show by messages. One for the process, started once and left to end with it. It writes to
// stderr's descriptor itself: a worker's \`process.stderr\` goes through the main thread, and
// would wait for it.
const source = `
const { parentPort } = require("node:worker_threads")
const { writeSync } = require("node:fs")
const write = (text) => {
  const bytes = Buffer.from(text)
  for (let at = 0; at < bytes.length; ) {
    try {
      at += writeSync(2, bytes, at)
    } catch (error) {
      if (error.code !== "EAGAIN") return
    }
  }
}
const make = ${core.toString()}
let painter
let timer
parentPort.on("message", (message) => {
  if (message.tag === "open") {
    painter = make(write, () => Date.now())
    timer = setInterval(painter.paint, ${interval})
  } else if (message.tag === "show") painter?.show(message.lines, message.columns)
  else if (message.tag === "say") painter?.say(message.text)
  else if (message.tag === "close") {
    clearInterval(timer)
    painter?.close()
    painter = undefined
    parentPort.postMessage("closed")
  }
})
parentPort.postMessage("ready")
`

// The process's painting thread, once it has said it's ready. Starting a worker takes the main
// thread's turn, so a region waits for it before the render can keep that thread busy.
let started: Worker | undefined
const worker = Effect.callback<Worker>((resume) => {
  if (started !== undefined) return resume(Effect.succeed(started))
  const created = new Worker(source, { eval: true })
  created.unref()
  created.once("message", () => {
    started = created
    resume(Effect.succeed(created))
  })
})

const reply = (on: Worker) =>
  Effect.callback<void>((resume) => {
    on.once("message", () => resume(Effect.void))
  })

/**
 * Paints from a worker thread, so the region keeps moving while the render's thread is busy; on
 * the render's own thread if a worker won't start.
 */
export const threaded: Painter = {
  open: Effect.gen(function* () {
    const painting = yield* worker.pipe(Effect.timeoutOption("2 seconds"))
    if (Option.isNone(painting)) return yield* inline.open
    const on = painting.value
    yield* Effect.acquireRelease(
      Effect.sync(() => on.postMessage({ tag: "open" })),
      () =>
        Effect.sync(() => on.postMessage({ tag: "close" })).pipe(
          Effect.andThen(reply(on)),
          Effect.timeout("1 second"),
          Effect.ignore,
        ),
    )
    const canvas: Canvas = {
      show: (lines, columns) => Effect.sync(() => on.postMessage({ tag: "show", lines, columns })),
      say: (text) => on.postMessage({ tag: "say", text }),
    }
    return canvas
  }),
}

/** Paints on the render's own thread, through `Stdio`: for tests, which read what it writes. */
export const inline: Painter = {
  open: Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio
    const written: Array<string> = []
    const painter = core(
      (text) => written.push(text),
      () => Date.now(),
    )
    const flush = Effect.suspend(() => {
      const text = written.splice(0).join("")
      return text === "" ? Effect.void : Stream.run(Stream.make(text), stdio.stderr()).pipe(Effect.ignore)
    })
    const paint = Effect.sync(painter.paint).pipe(Effect.andThen(flush))
    yield* Effect.forkScoped(Effect.repeat(paint, Schedule.spaced(`${interval} millis`)))
    yield* Effect.addFinalizer(() => Effect.sync(painter.close).pipe(Effect.andThen(flush)))
    return {
      show: (lines, columns) => Effect.sync(() => painter.show(lines, columns)).pipe(Effect.andThen(paint)),
      say: painter.say,
    }
  }),
}

/** The painter a live region uses: a worker thread, unless something provides another. */
export const Painter = Context.Reference<Painter>("corte/cli/Painter", { defaultValue: () => threaded })
