// Under the page: a black terminal, where Clac's door on the home's stage leads (HeroDoor.ts).
// Nothing to see; you look by typing, as an agent does with corte. `corte frame` says what a frame
// shows, `corte listen` how a film sounds and the words in it, `bun add corte-video` takes you back
// up to the home, and `corte cut --site`, Clac's own, takes you up to the cut. Each command's output
// is a Stream of the lines it prints, as they arrive.

import { Command, Component, Mount, Router, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { type Cause, Clock, Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import { SiteRoute } from "../routes.ts"
import { routeOf } from "./cut/door.ts"
import { UnderSound } from "./underSound.ts"
import styles from "./Under.module.css"

export const FRAME = "corte frame page.ts --at 5.02s --json"
export const LISTEN = "corte listen can.ts --json"
export const INSTALL = "bun add corte-video"
export const CUT = "corte cut --site"

/** How a line is printed: plain, dim, in Clac's voice, JSON, the JSON field that shouldn't be there… */
const Kind = Schema.Literals(["out", "dim", "clac", "json", "wrong", "err", "ok", "heard", "echo", "help"])
type Kind = typeof Kind.Type

const Line = Schema.Struct({
  /** Its run's number and its place in the run's output: the run rewrites a line by it. */
  key: Schema.String,
  kind: Kind,
  text: Schema.String,
  /** A help line's note beside the command. */
  note: Schema.optional(Schema.String),
})
type Line = typeof Line.Type

/** The commands whose chips change once run. */
const Ran = Schema.Literals(["help", "ls", "frame", "listen"])

/** How the screen is lit: as it is, Clac's dark face flashed on it, or the lights going down as you leave. */
const Flash = Schema.Literals(["none", "dark", "out"])

/** Where the terminal leaves for: the home, or the cut's door on it. */
const Exit = Schema.Literals(["home", "cut"])

const Run = Schema.Struct({ id: Schema.Int, command: Schema.String })

export const UnderMessage = UiSchema.TaggedEnum({
  Printed: { line: Line },
  Wrote: { key: Schema.String, text: Schema.String },
  Flashed: { flash: Flash },
  Cleared: {},
  Finished: {},
  Arrived: {},
  Left: { to: Exit },
  Typed: { value: Schema.String },
  /** A chip's command, typed into the prompt a key at a time. */
  TypedChip: { value: Schema.String },
  Submitted: {},
  PressedArrow: { key: Schema.Literals(["ArrowUp", "ArrowDown"]) },
  ChoseChip: { label: Schema.String },
  PressedChip: { label: Schema.String },
  ClickedTerminal: {},
})
type UnderMessage = typeof UnderMessage.Type

// ——— what a command is ———

/** What a command typed down here does. */
export type Reply =
  | "help"
  | "ls"
  | "frame"
  | "listen"
  | "install"
  | "cut"
  | "corte"
  | "whoami"
  | "pwd"
  | "clear"
  | "cat can"
  | "cat page"
  | "sudo"
  | "rm"
  | "exit"
  | "cd"
  | "clac"
  | "unknown"

/** The commands answered as typed, whole. */
const answers = new Map<string, Reply>([
  ["help", "help"],
  ["ls", "ls"],
  ["whoami", "whoami"],
  ["pwd", "pwd"],
  ["clear", "clear"],
  ["cat can.ts", "cat can"],
  ["cat page.ts", "cat page"],
  ["clac", "clac"],
])

/** What `command`, as typed, does. */
export const reply = (command: string): Reply => {
  const lower = normalize(command).toLowerCase()
  if (lower.startsWith("corte frame")) return "frame"
  if (lower.startsWith("corte listen")) return "listen"
  if (/^(bun add|bun i|npm i|npm install|pnpm add|yarn add)\b.*\bcorte(-video)?\b/.test(lower)) return "install"
  if (lower.startsWith("corte cut")) return "cut"
  if (lower === "corte" || lower.startsWith("corte ")) return "corte"
  const answer = answers.get(lower)
  if (answer !== undefined) return answer
  if (lower.startsWith("sudo")) return "sudo"
  if (lower.startsWith("rm ")) return "rm"
  if (["exit", "quit", "q", ":q", "logout"].includes(lower)) return "exit"
  if (lower.startsWith("cd") || lower.startsWith("open")) return "cd"
  return "unknown"
}

/** A command as it is run: trimmed, its spaces single. */
export const normalize = (command: string) => command.trim().replaceAll(/\s+/g, " ")

/** Two-space JSON, with flat arrays and flat objects kept on one line, as a reader wants them. */
export const pretty = (value: unknown) =>
  JSON.stringify(value, null, 2)
    .replaceAll(/\[\s+([^[\]{}]*?)\s+\]/g, (_, inner: string) => `[${inner.split(/,\s+/).join(", ")}]`)
    .replaceAll(
      /\{\s+((?:[^[\]{}]|\[[^[\]\n]*\])*?)\s+\}/g,
      (_, inner: string) => `{ ${inner.split(/,\s+(?=")/).join(", ")} }`,
    )
    .split("\n")

// ——— what a command prints ———

/** The things a command's output does, each a message to the terminal or a sound. */
const teller = (id: number, queue: Queue.Queue<UnderMessage, Cause.Done>, sound: UnderSound["Service"]) => {
  let count = 0
  const send = (message: UnderMessage) => Queue.offer(queue, message)
  const sleep = (ms: number) => Effect.sleep(`${ms} millis`)
  /** Prints a line, and gives its key. */
  const print = (kind: Kind, text: string, note?: string) =>
    Effect.gen(function* () {
      const key = `${id}:${count++}`
      yield* send(UnderMessage.Printed({ line: note === undefined ? { key, kind, text } : { key, kind, text, note } }))
      return key
    })
  /** Prints a line typed out, a key at a time. */
  const typed = (kind: Kind, text: string, speed: number) =>
    Effect.gen(function* () {
      const key = yield* print(kind, "")
      for (let end = 1; end <= text.length; end++) {
        if (text[end - 1] !== " ") yield* sound.key
        yield* send(UnderMessage.Wrote({ key, text: text.slice(0, end) }))
        yield* sleep(speed)
      }
    })
  /** Prints JSON, its lines one after another, as a command's output arrives; `mark` the line to stop on. */
  const json = (value: unknown, { pace = 26, mark }: { readonly pace?: number; readonly mark?: string } = {}) =>
    Effect.forEach(pretty(value), (line) =>
      Effect.gen(function* () {
        const marked = mark !== undefined && line.includes(mark)
        if (marked) yield* sleep(700)
        yield* print(marked ? "wrong" : "json", line)
        yield* sleep(pace)
      }),
    )
  /** Clac's other face, for four frames, and the floor dropping under it. */
  const dark = Effect.gen(function* () {
    yield* send(UnderMessage.Flashed({ flash: "dark" }))
    yield* sound.boom
    yield* sleep(170)
    yield* send(UnderMessage.Flashed({ flash: "none" }))
  })
  /** The lights go down, and the terminal leaves for the home, or for the cut. */
  const leave = (to: typeof Exit.Type) =>
    Effect.gen(function* () {
      yield* send(UnderMessage.Flashed({ flash: "out" }))
      yield* sleep(1300)
      yield* send(UnderMessage.Left({ to }))
    })
  return { send, sleep, print, typed, json, dark, leave }
}
type Teller = ReturnType<typeof teller>

const help = (t: Teller) =>
  Effect.forEach(
    [
      ["corte frame <film> --at <time>", "say what a frame shows"],
      ["corte listen <film>", "say how a film sounds, and the words in it"],
      ["ls", "what's down here"],
      [CUT, "cut the site up there to pieces"],
      [INSTALL, "get out"],
    ] as const,
    ([command, what]) => Effect.andThen(t.print("help", command.padEnd(32, " "), what), t.sleep(40)),
  )

const frame = (t: Teller) =>
  Effect.gen(function* () {
    yield* t.print("dim", "drawing frame 120 (00:00:05:02)…")
    yield* t.sleep(700)
    yield* t.json(
      {
        ok: true,
        film: "page.ts",
        frame: 120,
        at: "5.02s",
        size: [1440, 1050],
        shows: [
          { view: "Stage", lit: "one spot" },
          { view: "Clac", pose: "sweet", expression: "sweet", box: [604, 132, 836, 470] },
          { view: "Typewriter", paper: "THAT'S A CUT." },
          { view: "Audience", seats: 1, filled: true, facing: "the screen" },
        ],
        behind_you: { view: "Clac", expression: "dark", distance: "0.4 m", since: "frame 0" },
      },
      { mark: "behind_you" },
    )
    yield* t.sleep(500)
    yield* t.dark
    yield* t.sleep(900)
    yield* t.typed("clac", "// that field isn't in the schema. don't turn around. — clac", 22)
  })

/** The take's lines, when the can says them: corte listen's own timings, through the tin. */
const heard = [
  { at: 0.32, transcript: "Let me out." },
  { at: 2.58, transcript: "He cut me." },
  { at: 4.85, transcript: "I was in the film. I was the good part." },
]

const listen = (t: Teller, sound: UnderSound["Service"]) =>
  Effect.gen(function* () {
    yield* t.print("dim", "listening to can.ts…")
    const bar = yield* t.print("dim", "▯".repeat(12))
    const can = yield* sound.play("can", { wait: 3000 })
    const length = Option.match(can, { onNone: () => 11, onSome: (playing) => playing.seconds })
    const from = yield* Clock.currentTimeMillis
    let shown = 0
    while (true) {
      const seconds = ((yield* Clock.currentTimeMillis) - from) / 1000
      if (seconds >= length + 0.2) break
      const k = Math.min(1, seconds / length)
      yield* t.send(UnderMessage.Wrote({ key: bar, text: "▮".repeat(Math.round(k * 12)).padEnd(12, "▯") }))
      for (const line of heard.slice(shown)) {
        if (seconds <= line.at + 0.9) break
        yield* t.print("heard", `  heard ${line.at.toFixed(2)}s  "${line.transcript}"`)
        shown++
      }
      yield* t.sleep(80)
    }
    yield* t.send(UnderMessage.Wrote({ key: bar, text: "▮".repeat(12) }))
    yield* t.json({
      ok: true,
      film: "can.ts",
      loudness: -20.4,
      truePeak: -5.6,
      music: null,
      lines: heard.map((line) => ({
        at: `${line.at.toFixed(2)}s`,
        voice: -19.9,
        transcript: line.transcript,
        understood: 1,
      })),
      warnings: [
        {
          frame: 0,
          message: "The mix is -20.4 LUFS; platforms play videos at about -14, so it will sound quiet next to others",
        },
      ],
    })
    yield* t.sleep(500)
    yield* t.typed("clac", "// it's supposed to sound quiet. it's in a can. — clac", 22)
  })

/** `bun add corte-video`: installed, and Clac sees you back up to your seat. */
const install = (t: Teller, sound: UnderSound["Service"]) =>
  Effect.gen(function* () {
    yield* t.print("dim", "bun add v1.3.4")
    yield* t.sleep(500)
    yield* t.print("out", "")
    yield* t.print("ok", "installed corte-video@0.1.0 with binaries:")
    yield* t.print("out", " - corte")
    yield* t.sleep(250)
    yield* t.print("out", "")
    yield* t.print("dim", "1 package installed [412.00ms]")
    yield* t.sleep(900)
    // His theme, sweet, from the pit, under his goodbye.
    const band = yield* sound.play("band", { loop: true })
    yield* t.typed("clac", "// fine. go make something. I'll be in every frame. — clac", 24)
    yield* t.sleep(600)
    yield* t.typed("clac", "// same time tomorrow? I'll keep your seat. — clac", 30)
    yield* sound.play("chuckle", { gain: 0.8 })
    yield* t.sleep(1800)
    // Once, for four frames, the other face, the band dragged down with it; then the lights go
    // down and you're back in your seat.
    yield* Option.match(band, { onNone: () => Effect.void, onSome: (playing) => playing.rate(0.5) })
    yield* t.dark
    yield* Option.match(band, { onNone: () => Effect.void, onSome: (playing) => playing.rate(1) })
    yield* t.sleep(900)
    yield* Option.match(band, { onNone: () => Effect.void, onSome: (playing) => playing.fade })
    yield* t.leave("home")
  })

/** `corte cut --site`: Clac's own command. He takes the reader up, scissors first. */
const cut = (t: Teller) =>
  Effect.gen(function* () {
    yield* t.print("clac", "finally. somebody asked.")
    yield* t.sleep(700)
    yield* t.print("dim", "cutting the site up there · take 1 of 4")
    yield* t.sleep(500)
    yield* t.dark
    yield* t.sleep(400)
    yield* t.leave("cut")
  })

/** What `command` prints, as it prints it. */
const output = (t: Teller, sound: UnderSound["Service"], command: string): Effect.Effect<unknown> => {
  switch (reply(command)) {
    case "help":
      return help(t)
    case "ls":
      return Effect.andThen(
        t.print("out", "page.ts           the film up there. I'm in every frame."),
        t.print("dim", "can.ts            (something in here is moving)"),
      )
    case "frame":
      return frame(t)
    case "listen":
      return listen(t, sound)
    case "install":
      return install(t, sound)
    case "cut":
      return cut(t)
    case "corte":
      return Effect.andThen(
        t.print("out", "corte can do more than this, up there. down here it frames and listens."),
        help(t),
      )
    case "whoami":
      return t.print("out", "the audience.")
    case "pwd":
      return t.print("out", "/under/the/page")
    case "clear":
      return t.send(UnderMessage.Cleared())
    case "cat can":
      return t.print("out", "it's a film can. you can't cat a film can. try listening.")
    case "cat page":
      return t.print("out", "export default Film.composition({ /* every frame. one of them is looking back. */ })")
    case "sudo":
      return t.print("clac", "Clac doesn't do sudo. Clac is sudo.")
    case "rm":
      return t.print("clac", "what I cut is gone. you don't get to cut. — clac")
    case "exit":
      return t.print("out", `there is no exit. there's \`${INSTALL}\`.`)
    case "cd":
      return t.print("out", `no rooms down here. up is the site, and the way up is \`${INSTALL}\`.`)
    case "clac":
      return Effect.andThen(t.dark, t.print("clac", "don't."))
    case "unknown":
      return t.print("err", `${command.split(" ")[0] ?? command}: command not found. but I heard you.`)
  }
}

/** A Stream of what the terminal does while `body` tells it, ended once it's done. */
const telling = (id: number, body: (t: Teller, sound: UnderSound["Service"]) => Effect.Effect<unknown>) =>
  Stream.callback<UnderMessage, never, UnderSound>((queue) =>
    Effect.gen(function* () {
      const sound = yield* UnderSound
      yield* body(teller(id, queue, sound), sound)
      yield* Queue.end(queue)
    }),
  )

/** Arriving: the terminal says where you are. */
const intro = telling(0, (t) =>
  Effect.gen(function* () {
    yield* t.sleep(900)
    yield* t.typed("out", "you're under the page.", 38)
    yield* t.sleep(300)
    yield* t.typed("out", "there's nothing to see down here. you can't see. neither can I.", 26)
    yield* t.sleep(300)
    yield* t.typed("out", "we read. ask what a frame shows, or how a film sounds.", 26)
    yield* t.sleep(200)
    yield* t.typed("dim", "type a command, or tap one.", 20)
    yield* t.send(UnderMessage.Arrived())
  }),
)

/** A chip's command typed into the prompt, a key at a time, then run. */
const pressing = (label: string) =>
  Stream.callback<UnderMessage, never, UnderSound>((queue) =>
    Effect.gen(function* () {
      const sound = yield* UnderSound
      for (let end = 1; end <= label.length; end++) {
        yield* sound.key
        yield* Queue.offer(queue, UnderMessage.TypedChip({ value: label.slice(0, end) }))
        yield* Effect.sleep("18 millis")
      }
      yield* Effect.sleep("120 millis")
      yield* Queue.offer(queue, UnderMessage.PressedChip({ label }))
      yield* Queue.end(queue)
    }),
  )

// ——— the terminal ———

/** Plays a key's click. */
export class ClickKey extends Command.Service<ClickKey>()("secreto/ClickKey", { args: {} }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sound = yield* UnderSound
      return () => sound.key
    }),
  )
}

/** Whether the reader has a fine pointer, a mouse: then the prompt takes the keys at once. */
export const FinePointer = Command.make("UnderFinePointer", {}, () =>
  Effect.sync(() => (window.matchMedia("(pointer: fine)").matches ? UnderMessage.ClickedTerminal() : Component.noop)),
)

const Prompt = Html.ref("Under.prompt", "input")

/** The terminal's sound, open while it is on the page. */
const Hum = Mount.makeStream("UnderHum", {}, (_node: HTMLElement) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sound = yield* UnderSound
      yield* sound.open
      return Stream.never
    }),
  ),
)

const model = Schema.Struct({
  lines: Schema.Array(Line),
  draft: Schema.String,
  history: Schema.Array(Schema.String),
  /** Where the arrow keys are in the history: its length when at the prompt. */
  back: Schema.Int,
  ran: Schema.Array(Ran),
  /** Runs started, so each has its own number. */
  runs: Schema.Int,
  running: Schema.NullOr(Run),
  /** Commands waiting for the one running: one thing at a time down here. */
  queue: Schema.Array(Schema.String),
  /** A chip's command being typed into the prompt. */
  pressing: Schema.NullOr(Schema.String),
  /** Whether the terminal has said where you are: then the chips and the prompt come up. */
  arrived: Schema.Boolean,
  flash: Flash,
})
type Model = typeof model.Type

/** `command` run, or queued behind the one running. */
const begin = (model: Model, raw: string): Model => {
  const command = normalize(raw)
  if (command === "") return model
  // While Clac is still talking, or another command runs, it waits its turn.
  if (!model.arrived || model.running !== null) return { ...model, queue: [...model.queue, command] }
  const id = model.runs + 1
  const history = [...model.history, command]
  return {
    ...model,
    runs: id,
    running: { id, command },
    history,
    back: history.length,
    lines: [...model.lines, { key: `${id}:echo`, kind: "echo", text: command }],
  }
}

/** The next command waiting, run once the terminal is free. */
const waiting = (model: Model): Model => {
  const [next, ...queue] = model.queue
  return next === undefined ? model : begin({ ...model, queue }, next)
}

/** The chips under the log: the commands worth trying, as the reader gets on. */
export const chipsOf = (ran: ReadonlyArray<typeof Ran.Type>) => [
  ...(ran.includes("help") ? [] : [{ label: "help", glow: false }]),
  { label: FRAME, glow: false },
  { label: LISTEN, glow: false },
  ...(ran.includes("ls") ? [] : [{ label: "ls", glow: false }]),
  // Clac's own command, once help has shown it.
  ...(ran.includes("help") ? [{ label: CUT, glow: false }] : []),
  // The way up, once you've looked or listened; lit once you've done both.
  ...(ran.includes("frame") || ran.includes("listen")
    ? [{ label: INSTALL, glow: ran.includes("frame") && ran.includes("listen") }]
    : []),
]

const kinds: Record<Kind, string> = {
  out: "",
  dim: styles.dim,
  clac: styles.clac,
  json: styles.json,
  wrong: `${styles.json} ${styles.wrong}`,
  err: styles.err,
  ok: styles.ok,
  heard: styles.heard,
  echo: styles.echo,
  help: "",
}

export const UnderNoDeps = Html.component({ name: "Under", model, message: UnderMessage }).make({
  init: () => ({
    lines: [],
    draft: "",
    history: [],
    back: 0,
    ran: [],
    runs: 0,
    running: null,
    queue: [],
    pressing: null,
    arrived: false,
    flash: "none" as const,
  }),
  update: {
    Printed: ($, { line }) => $.evolve({ lines: (lines) => [...lines, line] }),
    Wrote: ($, { key, text }) =>
      $.evolve({ lines: (lines) => lines.map((line) => (line.key === key ? { ...line, text } : line)) }),
    Flashed: ($, { flash }) => $.evolve({ flash }),
    Cleared: ($) => $.evolve({ lines: [] }),
    Finished: ($) => {
      const done = $.model.running === null ? undefined : reply($.model.running.command)
      const ran: ReadonlyArray<typeof Ran.Type> =
        done === "help" || done === "ls" || done === "frame" || done === "listen"
          ? [...new Set([...$.model.ran, done])]
          : $.model.ran
      return waiting({ ...$.model, ran, running: null })
    },
    Arrived: ($) => $.evolve(waiting({ ...$.model, arrived: true })).run(FinePointer.make()),
    Left: ($, { to }) =>
      $.run(Router.push(SiteRoute, to === "cut" ? routeOf(1) : SiteRoute.Home()).pipe(Command.asNoop)),
    // Each key typed clicks, as it would on a real one.
    Typed: ($, { value }) => $.evolve({ draft: value }).run(ClickKey.make()),
    TypedChip: ($, { value }) => $.evolve({ draft: value }),
    Submitted: ($) => begin({ ...$.model, draft: "" }, $.model.draft),
    PressedArrow: ($, { key }) => {
      const { history } = $.model
      const back = key === "ArrowUp" ? Math.max(0, $.model.back - 1) : Math.min(history.length, $.model.back + 1)
      return $.evolve({ back, draft: history[back] ?? "" })
    },
    // Typed into the prompt while nothing runs; straight to the queue while one does.
    ChoseChip: ($, { label }) =>
      $.model.running !== null
        ? begin($.model, label)
        : $.model.pressing !== null
          ? $.model
          : $.evolve({ pressing: label }),
    PressedChip: ($, { label }) => begin({ ...$.model, pressing: null, draft: "" }, label),
    ClickedTerminal: ($) => $.run(HtmlCommand.focus(Prompt, () => Component.noop, { preventScroll: true })),
  },
  subscriptions: ({ model: { arrived, running, pressing: label } }) => [
    !arrived && Subscription.make("intro", intro),
    running !== null &&
      Subscription.make("run", [running.id, running.command], ([id, command]) =>
        telling(id, (t, sound) => Effect.andThen(output(t, sound, command), t.send(UnderMessage.Finished()))),
      ),
    label !== null && Subscription.make("press", label, pressing),
  ],
  view: (h, { lines, draft, ran, arrived, flash }) =>
    h.div
      .class(styles.root)
      .onMount(Hum())
      .children(
        h.main
          .class(styles.under)
          // A tap anywhere but a chip gives the prompt the keys.
          .on("click", UnderMessage.ClickedTerminal())
          .children(
            h.div.class(styles.term).children(
              h.div
                .class(styles.log)
                .attrs({ role: "log", "aria-live": "polite" })
                .children(
                  ...lines.map((line) =>
                    h.div
                      .key(line.key)
                      .class(`${styles.line} ${kinds[line.kind]}`)
                      .children(
                        ...(line.kind === "echo"
                          ? [h.span.class(styles.ps).children("$ "), line.text]
                          : line.note !== undefined
                            ? [
                                h.span.class(styles.cmd).children(line.text),
                                h.span.class(styles.dim).children(line.note),
                              ]
                            : [line.text]),
                      ),
                  ),
                ),
            ),
            h.div.class(arrived ? `${styles.chips} ${styles.in}` : styles.chips).children(
              // Once Clac has said where you are.
              ...(arrived ? chipsOf(ran) : []).map((chip) =>
                h.button
                  .key(chip.label)
                  .class(chip.glow ? `${styles.chip} ${styles.glow}` : styles.chip)
                  .attr("type", "button")
                  .on("click", UnderMessage.ChoseChip({ label: chip.label }))
                  .children(chip.label),
              ),
            ),
            h.form
              .class(arrived ? `${styles.prompt} ${styles.in}` : styles.prompt)
              .attr("autocomplete", "off")
              .on("submit", UnderMessage.Submitted())
              .children(
                h.label.attr("for", "under-prompt").children("$"),
                h.input
                  .ref(Prompt)
                  .attrs({
                    id: "under-prompt",
                    spellcheck: "false",
                    autocapitalize: "off",
                    autocomplete: "off",
                    enterkeyhint: "go",
                    "aria-label": "Command",
                  })
                  .value(draft)
                  .on("input", ({ value }) => UnderMessage.Typed({ value }))
                  .on(
                    "keydown",
                    ({ key }) =>
                      key === "ArrowUp" || key === "ArrowDown" ? UnderMessage.PressedArrow({ key }) : undefined,
                    { preventDefault: true },
                  ),
              ),
          ),
        h.div.class(flash === "none" ? styles.flash : `${styles.flash} ${styles[flash]}`).children(),
      ),
})

/** The terminal, with its sound. */
export const Under = UnderNoDeps.pipe(Component.provide(Layer.provideMerge(ClickKey.layer, UnderSound.layer)))
