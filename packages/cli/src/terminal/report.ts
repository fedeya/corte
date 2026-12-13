import * as Cause from "effect/Cause"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Stdio from "effect/Stdio"
import * as EffectTerminal from "effect/Terminal"
import * as CliError from "effect/cli/CliError"
import * as Flag from "effect/cli/Flag"
import * as GlobalFlag from "effect/cli/GlobalFlag"
import * as Monitor from "./monitor.ts"
import * as Terminal from "./terminal.ts"

// How every command answers: lines for a person, or with --json one object on stdout for a
// program or an agent, `ok` and what was made, or `ok: false`, a stable code, and what to do next.
// Progress goes to stderr either way, so stdout holds only the answer.

/** `--json`, for every command. */
export const Json = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDescription(
      "Answer with one JSON object on stdout: what was made, or what went wrong, its code and what to do next",
    ),
    Flag.withDefault(false),
  ),
})

// Numbers JSON can't hold, such as the loudness of silence, as text.
const replacer = (_: string, value: unknown) =>
  typeof value === "number" && !Number.isFinite(value) ? String(value) : value

/** Answers with `result` under --json, else with `lines`. */
export const say = Effect.fnUntraced(function* <Answer extends object>(result: Answer, lines: ReadonlyArray<string>) {
  if (yield* Json) return yield* Terminal.reply(JSON.stringify({ ok: true, ...result }, replacer))
  for (const line of lines) yield* Console.log(line)
})

/** A word of a command as a shell reads it back: quoted when it needs to be. */
export const quoted = (word: string) => (/^[\w./:=@,+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

/** The value a flag was given in this command, `--flag value` or `--flag=value`. */
export const flagValue = (flag: string) =>
  Stdio.Stdio.use(({ args }) => args).pipe(
    Effect.map((words) => {
      const at = words.findIndex((word) => word === flag || word.startsWith(`${flag}=`))
      const word = words[at]
      return word === undefined ? undefined : word === flag ? words[at + 1] : word.slice(flag.length + 1)
    }),
  )

/**
 * This command again, as it was typed, with the flags named given these values instead: in their
 * place, or after the rest when it wasn't given them.
 */
export const again = (values: Readonly<Record<string, string>>) =>
  Stdio.Stdio.use(({ args }) => args).pipe(
    Effect.map((words) => {
      const out: Array<string> = []
      const given = new Set<string>()
      for (let index = 0; index < words.length; index++) {
        const word = words[index] ?? ""
        const flag = Object.keys(values).find((name) => word === name || word.startsWith(`${name}=`))
        if (flag === undefined) out.push(word)
        else {
          given.add(flag)
          out.push(flag, values[flag] ?? "")
          if (word === flag) index++
        }
      }
      for (const [flag, value] of Object.entries(values)) if (!given.has(flag)) out.push(flag, value)
      return `corte ${out.map(quoted).join(" ")}`
    }),
  )

/**
 * An error with a command that fixes it, where the error itself can't know the command: the CLI's
 * own words, such as the command again with a flag given another value. Answered as its cause,
 * with `next`.
 */
export class Hinted extends Schema.TaggedError<Hinted>("corte/cli/Hinted")("Hinted", {
  cause: Schema.Defect(),
  next: Schema.String,
}) {
  override get message(): string {
    return problemOf(this.cause).message
  }
}
const isHinted = Schema.is(Hinted)

/** What went wrong: a code that stays the same, the message, and when there is one, what to do next. */
export interface Problem {
  readonly code: string
  /** For an error with reasons, which one: `ToolUnavailable` as `tool_unavailable`. */
  readonly reason?: string
  readonly message: string
  /** A command that fixes it. */
  readonly next?: string
  /** A question to put to the user; when they agree, run `retry`. */
  readonly ask?: string
  readonly retry?: string
}

const snake = (tag: string) => tag.replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()
const text = (value: unknown, key: string) =>
  Predicate.hasProperty(value, key) && Predicate.isString(value[key]) ? value[key] : undefined

const isUserError = Schema.is(CliError.UserError)

/** The error and the causes under it, outermost first: a reason error's `cause` is its reason. */
const causes = (error: unknown): ReadonlyArray<unknown> => {
  const chain: Array<unknown> = []
  for (let at = error; at !== undefined && !chain.includes(at) && chain.length < 16;) {
    chain.push(at)
    at = Predicate.hasProperty(at, "cause") ? at.cause : undefined
  }
  return chain
}

// A reason that a missing or broken install causes says so with `needsInstall`, as Effect's AI
// reasons say `isRetryable`: `corte doctor` says what's missing and how to install it.
const needsInstall = (error: unknown) =>
  causes(error).some((cause) => Predicate.hasProperty(cause, "needsInstall") && cause.needsInstall === true)

/** The problem an error describes: its tag as the code, and its `next`, `ask` and `retry` when it carries them. */
export const problemOf = (error: unknown): Problem => {
  if (isHinted(error)) return { ...problemOf(error.cause), next: error.next }
  if (isUserError(error)) {
    const inner = error.cause
    if (Predicate.hasProperty(inner, "_tag") && !isUserError(inner)) return problemOf(inner)
    return { code: "failed", message: text(error, "userMessage") ?? text(inner, "message") ?? String(inner) }
  }
  const tag = text(error, "_tag")
  const message = text(error, "message") ?? (Predicate.isError(error) ? error.message : String(error))
  const reason = Predicate.hasProperty(error, "reason") ? text(error.reason, "_tag") : undefined
  const next = text(error, "next") ?? (needsInstall(error) ? "corte doctor" : undefined)
  const ask = text(error, "ask")
  const retry = text(error, "retry")
  return {
    code: tag === undefined ? "failed" : snake(tag),
    ...(reason === undefined ? {} : { reason: snake(reason) }),
    message,
    ...(next === undefined ? {} : { next }),
    ...(ask === undefined ? {} : { ask }),
    ...(retry === undefined ? {} : { retry }),
  }
}

// When a film hands Effect a value that isn't an Effect, the run loop dies with this message and
// empties the stack of the fiber it ran on, so no handler on that fiber hears of it.
const notAnEffect = "Fiber.runLoop: Not a valid effect: "

const problemOfCause = (error: unknown): Problem => {
  if (Predicate.isString(error) && error.startsWith(notAnEffect)) {
    const value = error.slice(notAnEffect.length)
    return {
      code: "not_an_effect",
      message:
        `The film passed ${value} where an Effect goes. corte runs a film without type-checking it: ` +
        `the type checker names the line. A schema default written as a thunk is a common cause: ` +
        `Schema.withDecodingDefaultKey and Schema.withDecodingDefault take an Effect, as Effect.succeed("Hi")`,
      next: "bunx tsc --noEmit",
    }
  }
  return problemOf(error)
}

/** Errors a command already left as a card, which the CLI doesn't write again. */
export const shownErrors = new WeakSet<CliError.CliError>()

/**
 * A command, at the terminal it runs at, with its errors answered: under --json, the problem as
 * one object on stdout; at a terminal, as a card; either way, a CLI error for the exit code that
 * says the message and what to do next to a person.
 *
 * The command's work runs on a fiber of its own and is joined, so a defect that empties that
 * fiber's stack (a non-Effect where an Effect goes) still reaches this handler as a value.
 */
export const answering = <A, E, R>(effect: Effect.Effect<A, E, R>) => answeringWith(effect)

export const answeringWith = <A, E, R>(effect: Effect.Effect<A, E, R>, details?: { readonly output: string }) =>
  Terminal.session(
    Effect.catchCause(Effect.flatMap(Effect.forkChild(effect), joined), (cause) =>
      Effect.gen(function* () {
        if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt
        const error = Cause.squash(cause)
        // A prompt left with Escape or Ctrl-C is the person saying no, not a problem: it stops as
        // Effect's CLI stops it, with no card, which would open the screen as the process ends,
        // and the line the prompt was left on ends, so the shell's prompt starts on its own.
        if (EffectTerminal.isQuitError(error)) return yield* Effect.andThen(Console.error(""), Effect.interrupt)
        const problem = problemOfCause(error)
        const json = yield* Json
        // An error whose report is out already adds nothing to stdout.
        const reported = Predicate.hasProperty(error, "reported") && error.reported === true
        if (json && !reported) yield* Terminal.reply(JSON.stringify({ ok: false, ...problem, ...details }, replacer))
        const hints = [
          problem.next === undefined ? "" : `\nNext: ${problem.next}`,
          problem.ask === undefined ? "" : `\nAsk first: ${problem.ask}`,
        ]
        const failed = new CliError.UserError({ userMessage: `${problem.message}${hints.join("")}`, cause: error })
        if (!json && (yield* Monitor.detect).mode === "live") {
          const terminal = yield* Terminal.Terminal
          const left = yield* terminal.leave({
            _tag: "Problem",
            message: printable(problem.message),
            ...(problem.next === undefined ? {} : { next: printable(problem.next) }),
            ...(problem.ask === undefined ? {} : { ask: printable(problem.ask) }),
          })
          if (left) shownErrors.add(failed)
        }
        return yield* failed
      }),
    ),
    Json,
  )

// The command's fiber, joined; stopped, it's stopped and waited for, so what it does as it stops is
// done while the terminal is still there.
const joined = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Fiber.join(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)))

// A message as text and nothing else: a terminal would act on a control character in it.
const printable = (text: string) =>
  Array.from(text)
    .filter((character) => character === "\n" || (character >= " " && character !== "\u007f"))
    .join("")
