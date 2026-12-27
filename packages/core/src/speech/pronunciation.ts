import * as Bcp47 from "bcp-47"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { InvalidValueError, type Spoken } from "../film/timing.ts"

// How a film says a word its voices would say wrong: an alias the engine reads instead, or the
// word's phonemes in IPA, as W3C's Pronunciation Lexicon and SSML's <sub> and <phoneme> say it. A
// film's lexicon gives them by language; a cast's, for its own engine; a line, for one occurrence.

// Ordinary letters (ç, æ, ð, β, ə and others) also occur in IPA.
// Only flag phonetic stress and length marks, never an alphabet.
const ipaOnly = /[ˈˌː]/u

/**
 * How a word is said: an `alias`, other letters the voice reads instead, "chádou" for shadow in a
 * Spanish line, or its `ipa`, the word's phonemes in the International Phonetic Alphabet,
 * "pɔːtˈkʌlɪs", for a voice whose engine reads phonemes. Give both and each engine reads what it
 * can.
 *
 * @category pronunciation
 */
export const Pronunciation = Schema.Union([
  Schema.Struct({ alias: Schema.String, ipa: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ ipa: Schema.String, alias: Schema.optionalKey(Schema.String) }),
])
export type Pronunciation = typeof Pronunciation.Type

/**
 * A language's words and how each is said, by the word as it's written: whole, and as written,
 * capitals included, so `AWS` isn't `aws` and `worker` isn't `workers`. A word may be several, as
 * `"pull request"`.
 *
 * @category pronunciation
 */
export type Words = { readonly [word: string]: Pronunciation }

/**
 * A word said one way where it's written, in a line: `Speech.word("Portcullis", { ipa: "pɔːtˈkʌlɪs" })`.
 * The caption and `corte listen` keep `written`.
 *
 * @category pronunciation
 */
export class Word extends Schema.TaggedClass<Word, { readonly brand: unique symbol }>()("Word", {
  /** The word as captions show it. */
  written: Schema.String,
  /** Other letters the voice reads instead. */
  alias: Schema.optionalKey(Schema.String),
  /** Its phonemes, in the International Phonetic Alphabet. */
  ipa: Schema.optionalKey(Schema.String),
}) {}

/**
 * A word said as `pronunciation` says, once, where a line writes it among its parts: it wins over
 * the cast's and the film's lexicons.
 *
 * ```ts
 * import { Speech } from "corte-video"
 *
 * class Host extends Speech.Voice<Host>()("film/Host") {}
 *
 * export const welcome = Host.say(["Welcome to ", Speech.word("Portcullis", { ipa: "pɔːtˈkʌlɪs" }), "."])
 * ```
 *
 * @category pronunciation
 */
export const word = (written: string, pronunciation: Pronunciation): Word =>
  new Word({ written, ...pronunciation }, { disableChecks: true })

/**
 * The film's lexicon: for each language, by its BCP 47 tag, how its voices say the words they
 * would say wrong. `Speech.lexicon` provides it; without one, a film has none.
 *
 * @category pronunciation
 */
export const Lexicon = Context.Reference<{ readonly [language: string]: Words }>("corte/Speech/Lexicon", {
  defaultValue: () => ({}),
})

const refused = (detail: string) => new InvalidValueError({ what: "line", detail })

/** An entry that says what it is: an alias that isn't IPA, an IPA, a written word. */
export const checkWords = (words: Words, where: string): string | undefined => {
  for (const [written, said] of Object.entries(words)) {
    if (written.trim() === "") return `${where} has an empty word: write the word as lines write it`
    if (!Schema.is(Pronunciation)(said)) {
      return `${where} says "${written}" with neither an alias nor an ipa: give it { alias: "…" } or { ipa: "…" }`
    }
    if (said.alias !== undefined && said.alias.trim() === "") {
      return `${where} gives "${written}" an empty alias: write the letters the voice reads, or leave alias out`
    }
    if (said.ipa !== undefined && said.ipa.trim() === "") {
      return `${where} gives "${written}" an empty ipa: write its phonemes, or leave ipa out`
    }
    if (said.alias !== undefined && ipaOnly.test(said.alias)) {
      return `${where} gives "${written}" the alias "${said.alias}", which is written in IPA: write it as { ipa: "${said.alias}" }, or respell it in letters`
    }
  }
  return undefined
}

// Use the same canonical form for declarations and cast language tags.
export const languageTag = (language: string) => {
  let invalid = false
  const parsed = Bcp47.parse(language, {
    onmessage: () => {
      invalid = true
    },
  })
  if (parsed === undefined || invalid) return undefined
  const tag = Bcp47.stringify(parsed)
  try {
    return Intl.getCanonicalLocales(tag)[0]
  } catch {
    // Intl only recognizes Unicode locales. Private-use and extended
    // language tags are valid BCP 47 too, already normalized by the parser.
    return tag
  }
}

// Merge before matching so an inherited phrase can still win over a single word.
export const wordsFor = (languages: Readonly<Record<string, Words>>, tag: string): Words => {
  const parts = tag.split("-")
  return Object.fromEntries(
    parts.flatMap((_, index) => {
      const key = parts.slice(0, index + 1).join("-")
      return Object.entries(languages[key] ?? {})
    }),
  )
}

/**
 * Provides the film's lexicon: for each language, by its BCP 47 tag, how its voices say the
 * words they would say wrong, whatever engine casts them. A regional entry such as `"pt-BR"`
 * overrides the base language `"pt"` word by word. A line uses its voice's language; its
 * caption and `corte listen` keep the words as written, and a take is kept by what's said, so a
 * changed entry says again the lines it's in. A cast's own `lexicon` wins over the film's, for a
 * respelling only its engine needs, and a `Speech.word` in a line over both. One per film: give it
 * every language. An invalid or duplicate language tag, an empty word, or an entry with
 * neither `alias` nor `ipa`, or an `alias` in IPA, fails it.
 *
 * ```ts
 * import { Speech } from "corte-video"
 *
 * export const lexicon = Speech.lexicon({
 *   es: { shadow: { alias: "chádou" }, AWS: { alias: "a doble ve ese" } },
 *   en: { Portcullis: { ipa: "pɔːtˈkʌlɪs" } },
 * })
 * ```
 *
 * @category pronunciation
 */
export const lexicon = (languages: { readonly [language: string]: Words }): Layer.Layer<never, InvalidValueError> =>
  Layer.effect(
    Lexicon,
    Effect.suspend(() => {
      const normalized = new Map<string, Words>()
      for (const [language, words] of Object.entries(languages)) {
        const tag = languageTag(language)
        if (tag === undefined) {
          return Effect.fail(
            refused(`Speech.lexicon has the language "${language}": use a BCP 47 tag such as "en" or "pt-BR"`),
          )
        }
        if (normalized.has(tag)) {
          return Effect.fail(refused(`Speech.lexicon repeats "${tag}": combine its words under one language tag`))
        }
        normalized.set(tag, words)
        const problem = checkWords(words, `Speech.lexicon's "${language}"`)
        if (problem !== undefined) return Effect.fail(refused(problem))
      }
      return Effect.succeed(Object.fromEntries(normalized))
    }),
  )

// String fragments are just a way of assembling a line. Only an explicit
// pronunciation interrupts a run of text the dictionaries can match.
export const joinText = (parts: ReadonlyArray<Part>) => {
  const joined: Array<Part> = []
  let text = ""
  for (const part of parts) {
    if (typeof part === "string") text += part
    else {
      if (text !== "") joined.push(text)
      joined.push(part)
      text = ""
    }
  }
  if (text !== "") joined.push(text)
  return joined
}

/** A line as its voice says it: its parts, each word of a lexicon found in its text. */
export type Part = string | Word

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/**
 * The parts of a line, with each word of `words` found in its text made a `Word`: whole words, the
 * longest first. A part already a `Word` stays as it is.
 */
export const pronounce = (parts: ReadonlyArray<Part>, words: Words): ReadonlyArray<Part> => {
  const written = Object.keys(words).sort((a, b) => b.length - a.length)
  if (written.length === 0) return parts
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}_])(?:${written.map(escape).join("|")})(?![\\p{L}\\p{M}\\p{N}_])`,
    "gu",
  )
  return parts.flatMap((part, index) => {
    if (typeof part !== "string") return [part]
    const before = parts[index - 1]
    const after = parts[index + 1]
    const found: Array<Part> = []
    let at = 0
    for (const match of part.matchAll(pattern)) {
      // An adjacent explicit or higher-priority reading can be part of the same word.
      if (match.index === 0 && isWord(before) && /[\p{L}\p{M}\p{N}_]$/u.test(before.written)) continue
      if (
        match.index + match[0].length === part.length &&
        isWord(after) &&
        /^[\p{L}\p{M}\p{N}_]/u.test(after.written)
      ) {
        continue
      }
      const said = words[match[0]]
      if (said === undefined) continue
      if (at < match.index) found.push(part.slice(at, match.index))
      found.push(word(match[0], said))
      at = match.index + match[0].length
    }
    if (at < part.length) found.push(part.slice(at))
    return found
  })
}

/** Whether a part is a pronounced word. */
export const isWord = Schema.is(Word)

/** What captions show of parts: the words as written. */
export const writtenOf = (parts: ReadonlyArray<Part>) =>
  parts.map((part) => (typeof part === "string" ? part : part.written)).join("")

/** What a voice reads of parts: each word's alias, or its written form. */
export const saidOf = (parts: ReadonlyArray<Part>) =>
  parts.map((part) => (typeof part === "string" ? part : (part.alias ?? part.written))).join("")

// The mix needs the exact occurrence even when the same word appears earlier
// without a prescription. Keep the position with the prepared reading.
type Reading = NonNullable<Spoken["pronounced"]>[number]
class Occurrence implements Reading {
  readonly word: string
  declare readonly alias?: string
  declare readonly ipa?: string
  readonly #offset: number
  constructor(part: Word, offset: number, readsIpa: boolean) {
    this.word = part.written
    if (readsIpa && part.ipa !== undefined) this.ipa = part.ipa
    else if (part.alias !== undefined) this.alias = part.alias
    this.#offset = offset
  }
  get offset() {
    return this.#offset
  }
}

export const isOccurrence = Schema.is(Schema.instanceOf(Occurrence))

export const occurrences = (parts: ReadonlyArray<Part>, readsIpa: boolean) => {
  const found: Array<Occurrence> = []
  let offset = 0
  for (const part of parts) {
    if (typeof part === "string") offset += part.length
    else {
      found.push(new Occurrence(part, offset, readsIpa))
      offset += part.written.length
    }
  }
  return found
}
