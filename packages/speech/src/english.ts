import * as Effect from "effect/Effect"
import type * as PhonemizerModule from "phonemizer"
import type { Word } from "@corte/core/Speech"
import { failed } from "./model.ts"

// Kokoro and Kitten read phonemes, not letters: English text becomes espeak-ng's phonemes through
// phonemizer, espeak-ng compiled to WebAssembly with its English voices (Apache-2.0). The reading
// of years, times, money and decimals follows kokoro-js (Apache-2.0), which Kokoro speaks well.

type Phonemizer = typeof PhonemizerModule

// Loaded only when a model that reads phonemes says a line.
const phonemizer = Effect.tryPromise({
  try: (): Promise<Phonemizer> => import("phonemizer"),
  catch: failed("Kokoro and Kitten read English through phonemizer. Install it next to corte: bun add phonemizer"),
})

// "1990" → "19 90", "2005" → "20 oh 5", "3:15" → "3 15", "4:00" → "4 o'clock".
const years = (match: string) => {
  if (match.includes(".")) return match
  if (match.includes(":")) {
    const [hours = 0, minutes = 0] = match.split(":").map(Number)
    return minutes === 0 ? `${hours} o'clock` : minutes < 10 ? `${hours} oh ${minutes}` : `${hours} ${minutes}`
  }
  const year = Number.parseInt(match.slice(0, 4), 10)
  if (year < 1100 || year % 1000 < 10) return match
  const century = match.slice(0, 2)
  const rest = Number.parseInt(match.slice(2, 4), 10)
  const plural = match.endsWith("s") ? "s" : ""
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (rest === 0) return `${century} hundred${plural}`
    if (rest < 10) return `${century} oh ${rest}${plural}`
  }
  return `${century} ${rest}${plural}`
}

// "$5" → "5 dollars", "£1.50" → "1 pound and 50 pence".
const money = (match: string) => {
  const unit = match.startsWith("$") ? "dollar" : "pound"
  const amount = match.slice(1)
  if (Number.isNaN(Number(amount))) return `${amount} ${unit}s`
  if (!amount.includes(".")) return `${amount} ${unit}${amount === "1" ? "" : "s"}`
  const [whole = "0", fraction = "0"] = amount.split(".")
  const cents = Number.parseInt(fraction.padEnd(2, "0"), 10)
  const small = match.startsWith("$") ? (cents === 1 ? "cent" : "cents") : cents === 1 ? "penny" : "pence"
  return `${whole} ${unit}${whole === "1" ? "" : "s"} and ${cents} ${small}`
}

// "3.14" → "3 point 1 4".
const decimal = (match: string) => {
  const [whole = "", fraction = ""] = match.split(".")
  return `${whole} point ${fraction.split("").join(" ")}`
}

/** English as Kokoro reads it: quotes, titles, years, times, money, decimals and ranges in words. */
export const normalize = (text: string) =>
  text
    .replaceAll(/[‘’]/g, "'")
    .replaceAll("«", "“")
    .replaceAll("»", "”")
    .replaceAll(/[“”]/g, '"')
    .replaceAll("(", "«")
    .replaceAll(")", "»")
    .replaceAll("、", ", ")
    .replaceAll("。", ". ")
    .replaceAll("！", "! ")
    .replaceAll("，", ", ")
    .replaceAll("：", ": ")
    .replaceAll("；", "; ")
    .replaceAll("？", "? ")
    .replaceAll(/[^\S \n]/g, " ")
    .replaceAll(/ {2,}/g, " ")
    .replaceAll(/(?<=\n) +(?=\n)/g, "")
    .replaceAll(/\bD[Rr]\.(?= [A-Z])/g, "Doctor")
    .replaceAll(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, "Mister")
    .replaceAll(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, "Miss")
    .replaceAll(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, "Mrs")
    .replaceAll(/\betc\.(?! [A-Z])/gi, "etc")
    .replaceAll(/\b(y)eah?\b/gi, "$1e'a")
    .replaceAll(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, years)
    .replaceAll(/(?<=\d),(?=\d)/g, "")
    .replaceAll(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, money)
    .replaceAll(/\d*\.\d+/g, decimal)
    .replaceAll(/(?<=\d)-(?=\d)/g, " to ")
    .replaceAll(/(?<=\d)S/g, " S")
    .replaceAll(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replaceAll(/(?<=X')S\b/g, "s")
    .replaceAll(/(?:[A-Za-z]\.){2,} [a-z]/g, (match) => match.replaceAll(".", "-"))
    .replaceAll(/(?<=[A-Z])\.(?=[A-Z])/gi, "-")
    .trim()

// espeak-ng drops punctuation, which the models pause on: it is kept aside and put back.
const punctuation = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g

// A word said by its IPA stands in the text as a character no text writes, from Unicode's private
// use area, its index among the line's IPA, so chunks and espeak-ng leave it where it is.
const first = 0xe0_00
const heldWord = /\s*[\uE000-\uF8FF]\s*/
const between = new RegExp(`${punctuation.source}|${heldWord.source}`, "g")

/**
 * A line's text for a model that reads phonemes: each word given an IPA held in its place, the
 * others as their alias or as written, and the IPA in order.
 */
export const hold = (line: { readonly text: string; readonly parts?: ReadonlyArray<string | Word> | undefined }) => {
  const ipa: Array<string> = []
  if (line.parts === undefined) return { text: line.text, ipa }
  const text = line.parts
    .map((part) => {
      if (typeof part === "string") return part
      if (part.ipa === undefined) return part.alias ?? part.written
      ipa.push(part.ipa.trim())
      return String.fromCodePoint(first + ipa.length - 1)
    })
    .join("")
  return { text, ipa }
}

/** The symbols of a word's IPA a model has no token for, which it would drop: none if it reads them all. */
export const unread = (ipa: ReadonlyArray<string>, reads: (symbol: string) => boolean) =>
  [...new Set(ipa.flatMap((word) => Array.from(word)))].filter((symbol) => symbol !== " " && !reads(symbol))

/**
 * English as espeak-ng's phonemes, with stress marks, keeping the punctuation between words, and a
 * word held by `hold` as the IPA it was given.
 */
export const phonemes = Effect.fnUntraced(function* (
  text: string,
  accent: "en-us" | "en-gb",
  ipa: ReadonlyArray<string> = [],
) {
  const espeak = yield* phonemizer
  const parts: Array<{ readonly spoken: boolean; readonly text: string }> = []
  let at = 0
  for (const match of text.matchAll(between)) {
    if (at < match.index) parts.push({ spoken: true, text: text.slice(at, match.index) })
    if (match[0].length > 0) parts.push({ spoken: false, text: match[0] })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ spoken: true, text: text.slice(at) })
  const said = yield* Effect.forEach(parts, (part) =>
    part.spoken
      ? Effect.tryPromise({
          try: () => espeak.phonemize(part.text, accent),
          catch: failed(`espeak-ng could not read "${part.text}"`),
        }).pipe(Effect.map((words) => words.join(" ")))
      : Effect.succeed(
          part.text.replaceAll(/[\uE000-\uF8FF]/g, (held) => ipa[(held.codePointAt(0) ?? first) - first] ?? ""),
        ),
  )
  return said.join("")
})
