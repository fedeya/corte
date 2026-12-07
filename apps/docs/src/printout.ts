// What a command printed, split into tokens the way a terminal would colour them, so the For agents
// page (pages/AgentsPage.ts) can draw an output as readably as its code: the command apart from
// what it printed, a JSON answer as JSON, an error red and a pass green, numbers and files in their
// own colours. It reads plain text and needs nothing else, so the prerender and the page draw the
// same spans. Some pieces of an output can be marked, the lines a reader should look at.

/** What a piece of an output is, which decides its colour. */
export type PrintKind =
  | "text"
  | "muted"
  | "program"
  | "command"
  | "flag"
  | "string"
  | "number"
  | "path"
  | "key"
  | "literal"
  | "ok"
  | "error"
  | "warn"
  | "hint"
  | "heading"

export interface PrintToken {
  readonly text: string
  readonly kind: PrintKind
  /** Inside one of the pieces marked for a reader. */
  readonly marked: boolean
}

export interface PrintLine {
  /** A command someone typed, `$ corte check Marquee.ts`, rather than what one printed. */
  readonly prompt: boolean
  readonly tokens: ReadonlyArray<PrintToken>
}

type Piece = readonly [text: string, kind: PrintKind]

// A command: the program, its subcommand's words, flags, quoted arguments and files.
const promptPieces = (command: string): ReadonlyArray<Piece> => {
  const pieces: Array<Piece> = [["$ ", "muted"]]
  let program = true
  let subcommand = false
  for (const [word] of command.matchAll(/"[^"]*"|'[^']*'|\s+|[^\s]+/g)) {
    if (/^\s+$/.test(word)) pieces.push([word, "text"])
    else if (word === "|") {
      pieces.push([word, "muted"])
      program = true
    } else if (program) {
      pieces.push([word, "program"])
      program = false
      subcommand = true
    } else if (subcommand && /^[a-z]+$/.test(word)) pieces.push([word, "command"])
    else {
      subcommand = false
      pieces.push([
        word,
        word.startsWith("-") ? "flag" : /^["']/.test(word) ? "string" : /\.\w+$/.test(word) ? "path" : "text",
      ])
    }
  }
  return pieces
}

const jsonPattern = /("(?:[^"\\]|\\.)*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\btrue\b|\bfalse\b|\bnull\b|[{}[\],]/g

// A line of JSON: keys apart from the strings they hold.
const jsonPieces = (line: string): ReadonlyArray<Piece> => {
  const pieces: Array<Piece> = []
  let at = 0
  for (const match of line.matchAll(jsonPattern)) {
    if (match.index > at) pieces.push([line.slice(at, match.index), "text"])
    const [all, string, colon] = match
    if (string !== undefined && colon !== undefined) pieces.push([string, "key"], [colon, "muted"])
    else if (string !== undefined) pieces.push([string, "string"])
    else pieces.push([all, /^-?\d/.test(all) ? "number" : /^[a-z]/.test(all) ? "literal" : "muted"])
    at = match.index + all.length
  }
  if (at < line.length) pieces.push([line.slice(at), "text"])
  return pieces
}

const units = String.raw`(?:\s?(?:kb\/s|MiB|fps|ms|px|dBTP|dB|LUFS|s)\b|%|×\d+)?`
// Everything else a command prints, in the order it's tried: a hint to run something, the marks of
// a pass, a failure and a warning, quoted text, a speaker, numbers with their units, then files.
const plainPattern = new RegExp(
  [
    String.raw`(?<hint>→ .*$)`,
    String.raw`(?<ok>✓|\bunchanged\b)`,
    String.raw`(?<error>✗|\berror\b|\bTS\d+\b|\bchanged\b)`,
    String.raw`(?<warn>▲)`,
    String.raw`(?<string>"[^"]*")`,
    String.raw`(?<key>\b[A-Z]{3,}:)`,
    String.raw`(?<number>(?<![\w.-])-?\d+(?:[.,]\d+)*${units})`,
    String.raw`(?<path>(?:\.?[\w@-]+\/)+[\w@.-]*\w|[\w@-]+(?:\.[\w-]+)*\.(?:ts|png|webp|mp4|srt|jpg)\b)`,
    String.raw`(?<muted>[·›]|-->)`,
  ].join("|"),
  "g",
)
/** The kinds `plainPattern` names its groups after. */
const plainKinds = [
  "hint",
  "ok",
  "error",
  "warn",
  "string",
  "key",
  "number",
  "path",
  "muted",
] as const satisfies ReadonlyArray<PrintKind>

const plainPieces = (line: string): ReadonlyArray<Piece> => {
  const pieces: Array<Piece> = []
  let at = 0
  for (const match of line.matchAll(plainPattern)) {
    if (match.index > at) pieces.push([line.slice(at, match.index), "text"])
    pieces.push([match[0], plainKinds.find((kind) => match.groups?.[kind] !== undefined) ?? "text"])
    at = match.index + match[0].length
  }
  if (at < line.length) pieces.push([line.slice(at), "text"])
  return pieces
}

const isJson = (line: string) => /^\s*(?:[{}[\]],?$|\{"|"[^"]*":)/.test(line)

// A heading inside an output, as `corte check` and `corte listen` print them: a line of words alone
// after a blank one, with no numbers, colons or separators.
const isHeading = (line: string, before: string | undefined) =>
  before === "" && /^[A-Z][^\d:·…{}"[\]]*$/.test(line) && line.length < 72

// Splits pieces where marked ranges of the line begin and end.
const markPieces = (pieces: ReadonlyArray<Piece>, line: string, marks: ReadonlyArray<string>) => {
  const ranges = marks.flatMap((mark) => {
    const from = mark === "" ? -1 : line.indexOf(mark)
    return from === -1 ? [] : [[from, from + mark.length] as const]
  })
  const tokens: Array<PrintToken> = []
  let at = 0
  for (const [text, kind] of pieces) {
    const cuts = new Set([0, text.length])
    for (const [from, to] of ranges) {
      if (from > at && from < at + text.length) cuts.add(from - at)
      if (to > at && to < at + text.length) cuts.add(to - at)
    }
    const sorted = [...cuts].sort((a, b) => a - b)
    for (const [index, end] of sorted.slice(1).entries()) {
      const begin = sorted[index] ?? 0
      tokens.push({
        text: text.slice(begin, end),
        kind,
        marked: ranges.some(([from, to]) => at + begin >= from && at + begin < to),
      })
    }
    at += text.length
  }
  return tokens
}

/** The pieces of `marks` that no line of `text` holds whole, which would mark nothing: the build fails on them. */
export const unmarked = (text: string, marks: ReadonlyArray<string>) =>
  marks.filter((mark) => mark === "" || !text.split("\n").some((line) => line.includes(mark)))

/** The lines of what was printed, as tokens, each piece of `marks` marked wherever a line holds it whole. */
export const printout = (text: string, marks: ReadonlyArray<string> = []): ReadonlyArray<PrintLine> => {
  const lines = text.split("\n")
  return lines.map((line, index) => {
    const prompt = line.startsWith("$ ")
    const pieces: ReadonlyArray<Piece> = prompt
      ? promptPieces(line.slice(2))
      : isHeading(line, lines[index - 1])
        ? [[line, line === "Warnings" ? "warn" : "heading"]]
        : isJson(line)
          ? jsonPieces(line)
          : plainPieces(line)
    return { prompt, tokens: markPieces(pieces, line, marks) }
  })
}
