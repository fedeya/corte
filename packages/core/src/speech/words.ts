import * as Effect from "effect/Effect"

// Comparing what a line says with what a model heard: both reduced to plain words, numbers
// spelled out as the line's language says them, by n2words, then counted against each other word
// by word. n2words spells 50 languages and their regions, each a module of its own, so only a
// line's is loaded.

/** How a language says a whole number written in digits. */
export type Speller = (digits: string) => string

/** A Chinese module of n2words, spelling with the common numerals. */
const spokenChinese = ({
  toCardinal,
}: {
  readonly toCardinal: (value: bigint, options: { readonly formal: boolean }) => string
}) => ({ toCardinal: (value: bigint) => toCardinal(value, { formal: false }) })

/** n2words's modules, by the tag each spells: a language, or a language in a region. */
const languages = new Map<string, () => Promise<{ readonly toCardinal: (value: bigint) => string }>>([
  ["am-ET", () => import("n2words/am-ET")],
  ["am-Latn-ET", () => import("n2words/am-Latn-ET")],
  ["ar", () => import("n2words/ar")],
  ["ar-SA", () => import("n2words/ar-SA")],
  ["az", () => import("n2words/az")],
  ["az-AZ", () => import("n2words/az-AZ")],
  ["bn", () => import("n2words/bn")],
  ["bn-BD", () => import("n2words/bn-BD")],
  ["cs", () => import("n2words/cs")],
  ["cs-CZ", () => import("n2words/cs-CZ")],
  ["da", () => import("n2words/da")],
  ["da-DK", () => import("n2words/da-DK")],
  ["de", () => import("n2words/de")],
  ["de-DE", () => import("n2words/de-DE")],
  ["el", () => import("n2words/el")],
  ["el-GR", () => import("n2words/el-GR")],
  ["en", () => import("n2words/en")],
  ["en-AU", () => import("n2words/en-AU")],
  ["en-BD", () => import("n2words/en-BD")],
  ["en-CA", () => import("n2words/en-CA")],
  ["en-GB", () => import("n2words/en-GB")],
  ["en-GH", () => import("n2words/en-GH")],
  ["en-IE", () => import("n2words/en-IE")],
  ["en-IN", () => import("n2words/en-IN")],
  ["en-KE", () => import("n2words/en-KE")],
  ["en-MY", () => import("n2words/en-MY")],
  ["en-NG", () => import("n2words/en-NG")],
  ["en-NZ", () => import("n2words/en-NZ")],
  ["en-PH", () => import("n2words/en-PH")],
  ["en-PK", () => import("n2words/en-PK")],
  ["en-SG", () => import("n2words/en-SG")],
  ["en-US", () => import("n2words/en-US")],
  ["en-ZA", () => import("n2words/en-ZA")],
  ["es", () => import("n2words/es")],
  ["es-ES", () => import("n2words/es-ES")],
  ["es-MX", () => import("n2words/es-MX")],
  ["es-US", () => import("n2words/es-US")],
  ["fa", () => import("n2words/fa")],
  ["fa-IR", () => import("n2words/fa-IR")],
  ["fi", () => import("n2words/fi")],
  ["fi-FI", () => import("n2words/fi-FI")],
  ["fil", () => import("n2words/fil")],
  ["fil-PH", () => import("n2words/fil-PH")],
  ["fr", () => import("n2words/fr")],
  ["fr-BE", () => import("n2words/fr-BE")],
  ["fr-FR", () => import("n2words/fr-FR")],
  ["gu", () => import("n2words/gu")],
  ["gu-IN", () => import("n2words/gu-IN")],
  ["ha", () => import("n2words/ha")],
  ["ha-NG", () => import("n2words/ha-NG")],
  ["hbo", () => import("n2words/hbo")],
  ["hbo-IL", () => import("n2words/hbo-IL")],
  ["he", () => import("n2words/he")],
  ["he-IL", () => import("n2words/he-IL")],
  ["hi", () => import("n2words/hi")],
  ["hi-IN", () => import("n2words/hi-IN")],
  ["hr", () => import("n2words/hr")],
  ["hr-HR", () => import("n2words/hr-HR")],
  ["hu", () => import("n2words/hu")],
  ["hu-HU", () => import("n2words/hu-HU")],
  ["id", () => import("n2words/id")],
  ["id-ID", () => import("n2words/id-ID")],
  ["it", () => import("n2words/it")],
  ["it-IT", () => import("n2words/it-IT")],
  ["ja", () => import("n2words/ja")],
  ["ja-JP", () => import("n2words/ja-JP")],
  ["ka", () => import("n2words/ka")],
  ["ka-GE", () => import("n2words/ka-GE")],
  ["kn", () => import("n2words/kn")],
  ["kn-IN", () => import("n2words/kn-IN")],
  ["ko", () => import("n2words/ko")],
  ["ko-KR", () => import("n2words/ko-KR")],
  ["lt", () => import("n2words/lt")],
  ["lt-LT", () => import("n2words/lt-LT")],
  ["lv", () => import("n2words/lv")],
  ["lv-LV", () => import("n2words/lv-LV")],
  ["mr", () => import("n2words/mr")],
  ["mr-IN", () => import("n2words/mr-IN")],
  ["ms", () => import("n2words/ms")],
  ["ms-MY", () => import("n2words/ms-MY")],
  ["nb", () => import("n2words/nb")],
  ["nb-NO", () => import("n2words/nb-NO")],
  ["nl", () => import("n2words/nl")],
  ["nl-NL", () => import("n2words/nl-NL")],
  ["pa", () => import("n2words/pa")],
  ["pa-IN", () => import("n2words/pa-IN")],
  ["pl", () => import("n2words/pl")],
  ["pl-PL", () => import("n2words/pl-PL")],
  ["pt-BR", () => import("n2words/pt-BR")],
  ["pt-PT", () => import("n2words/pt-PT")],
  ["ro", () => import("n2words/ro")],
  ["ro-MD", () => import("n2words/ro-MD")],
  ["ro-RO", () => import("n2words/ro-RO")],
  ["ru", () => import("n2words/ru")],
  ["ru-RU", () => import("n2words/ru-RU")],
  ["sr-Cyrl-RS", () => import("n2words/sr-Cyrl-RS")],
  ["sr-Latn-RS", () => import("n2words/sr-Latn-RS")],
  ["sv", () => import("n2words/sv")],
  ["sv-SE", () => import("n2words/sv-SE")],
  ["sw", () => import("n2words/sw")],
  ["sw-KE", () => import("n2words/sw-KE")],
  ["ta", () => import("n2words/ta")],
  ["ta-IN", () => import("n2words/ta-IN")],
  ["te", () => import("n2words/te")],
  ["te-IN", () => import("n2words/te-IN")],
  ["th", () => import("n2words/th")],
  ["th-TH", () => import("n2words/th-TH")],
  ["tr", () => import("n2words/tr")],
  ["tr-TR", () => import("n2words/tr-TR")],
  ["uk", () => import("n2words/uk")],
  ["uk-UA", () => import("n2words/uk-UA")],
  ["ur", () => import("n2words/ur")],
  ["ur-PK", () => import("n2words/ur-PK")],
  ["vi", () => import("n2words/vi")],
  ["vi-VN", () => import("n2words/vi-VN")],
  ["yo", () => import("n2words/yo")],
  ["yo-NG", () => import("n2words/yo-NG")],
  // Chinese defaults to the formal numerals of cheques, 壹佰; speech and transcripts write 一百.
  ["zh-Hans-CN", () => import("n2words/zh-Hans-CN").then(spokenChinese)],
  ["zh-Hant-TW", () => import("n2words/zh-Hant-TW").then(spokenChinese)],
])
const byTag = new Map([...languages].map(([tag, load]) => [tag.toLowerCase(), load]))

/** Each tag a language tag may be found by, the most precise first: `zh-TW` as `zh-Hant-TW`. */
const tagsOf = (language: string): ReadonlyArray<string> => {
  const written = language.replaceAll("_", "-")
  try {
    // The script and region a language is written with when the tag leaves them out.
    const { language: code, script, region } = new Intl.Locale(written).maximize()
    return [written, [code, script, region], [code, region], [code, script], [code]].map((parts) =>
      typeof parts === "string" ? parts : parts.filter((part) => part !== undefined).join("-"),
    )
  } catch {
    // Not a language tag at all.
    return []
  }
}

/**
 * How a line's language says numbers: by its whole tag, `pt-BR`; else by the script and region its
 * language is written with, `zh-TW` as `zh-Hant-TW` and `pt` as `pt-BR`; else by its language alone.
 * A line without one is English; none for a language n2words doesn't spell.
 */
export const speller = (language: string | undefined): Effect.Effect<Speller | undefined> => {
  const load = tagsOf(language ?? "en")
    .map((tag) => byTag.get(tag.toLowerCase()))
    .find((found) => found !== undefined)
  if (load === undefined) return Effect.undefined
  return Effect.map(
    Effect.promise(load),
    ({ toCardinal }): Speller =>
      (digits) =>
        toCardinal(BigInt(digits)),
  )
}

/**
 * A number written in digits in a language corte doesn't spell, `#` and its value: it may stand for
 * any words, but not for another number.
 */
const numeral = (digits: string) => `#${digits.replace(/^0+(?=\d)/, "")}`
const isNumeral = (word: string) => word.startsWith("#")

/** A number in words, or as a numeral when there's no speller or it can't say this one. */
const spell = (digits: string, speller: Speller | undefined) => {
  if (speller === undefined) return numeral(digits)
  try {
    return speller(digits)
  } catch {
    return numeral(digits)
  }
}

// Scripts written without spaces between words. Where a word ends there is a matter of a dictionary,
// and spelling a number out puts spaces round it on one side only, so each of their letters is a
// word of its own on both: what's compared is the share of characters heard, as a transcript of
// Chinese, Japanese or Thai is scored.
const unspaced = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/gu

/**
 * Text as plain lowercase words: numbers spelled out by `speller`, or left as a number that
 * stands for a word or more without one, then accents, punctuation and "and" dropped, and each
 * letter of a script written without spaces a word of its own. With `language` Spanish, "un" and
 * "una" are "uno", as a number spells it.
 */
export const plain = (text: string, speller: Speller | undefined, language?: string): ReadonlyArray<string> => {
  const words = text
    // Full-width digits and letters, as Chinese and Japanese type them, as their plain forms.
    .normalize("NFKC")
    .replaceAll(/(?<=\d)[,.](?=\d{3}\b)/g, "")
    .replaceAll(/\d+/g, (digits) => ` ${spell(digits, speller)} `)
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(unspaced, (letter) => ` ${letter} `)
    .replaceAll(/[^\p{L}\p{N}'#\s]+/gu, " ")
    .replaceAll("'", "")
    .split(/\s+/)
    .filter((word) => word !== "" && word !== "and")
  const spanish = speller !== undefined && /^es\b/i.test(language ?? "")
  return spanish ? words.map((word) => (word === "un" || word === "una" ? "uno" : word)) : words
}

/** Letters apart: how many to change, add or drop to make one word the other. */
const apart = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let row = 1; row <= a.length; row++) {
    const current = [row]
    for (let column = 1; column <= b.length; column++) {
      current.push(
        Math.min(
          (previous[column] ?? 0) + 1,
          (current[column - 1] ?? 0) + 1,
          (previous[column - 1] ?? 0) + (a[row - 1] === b[column - 1] ? 0 : 1),
        ),
      )
    }
    previous = current
  }
  return previous[b.length] ?? 0
}

/** The same word, or a long one a letter off, as a plural is: "spot" and "sport" are two words. */
const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 6 && apart(a, b) <= 1)

// Follow one best alignment for the whole sentence. Testing each prescription
// separately lets the same transcript word stand in for several occurrences.
const omitted = 0
const extra = 1
const replaced = 2
const matched = 3

/** The share of the script heard and which prescribed occurrences it missed. */
export const compare = (
  said: string,
  heard: string,
  speller: Speller | undefined,
  language?: string,
  pronounced: ReadonlyArray<{ readonly word: string; readonly offset: number }> = [],
) => {
  const words = (text: string) => plain(text, speller, language)
  const expected = words(said)
  const got = words(heard)
  // Keep scores linear in the transcript length. Only a line with prescriptions
  // needs a path back through them, one byte per pair of words.
  const path: Array<Uint8Array> = []
  // Free to skip what was heard before the line starts, and after it ends.
  let previous = Array.from({ length: got.length + 1 }, () => 0)
  for (let row = 1; row <= expected.length; row++) {
    const current = [row]
    const steps = pronounced.length === 0 ? undefined : new Uint8Array(got.length + 1)
    if (steps !== undefined) path.push(steps)
    for (let column = 1; column <= got.length; column++) {
      const word = got[column - 1] ?? ""
      const meant = expected[row - 1] ?? ""
      // Two numbers in digits are the same number or not; one stands for any words.
      const cost =
        isNumeral(word) && isNumeral(meant)
          ? word === meant
            ? 0
            : 1
          : isNumeral(word) || isNumeral(meant) || same(meant, word)
            ? 0
            : 1
      // A number in digits stands for a word or more on either side, never for another number: each
      // more it takes is half a word missed, so a line heard as a number alone isn't understood.
      const drop = (previous[column] ?? 0) + (isNumeral(word) && !isNumeral(meant) ? 0.5 : 1)
      const skip = (current[column - 1] ?? 0) + (isNumeral(meant) && !isNumeral(word) ? 0.5 : 1)
      const pair = (previous[column - 1] ?? 0) + cost
      const best = Math.min(drop, skip, pair)
      current.push(best)
      if (steps !== undefined) {
        steps[column] = drop === best ? omitted : skip === best ? extra : cost === 0 ? matched : replaced
      }
    }
    previous = current
  }
  const distance = Math.min(...previous)
  const understood = expected.length === 0 ? 1 : Math.max(0, 1 - distance / expected.length)
  if (pronounced.length === 0) return { understood }
  const missing = new Set<number>()
  let column = previous.indexOf(distance)
  for (let row = expected.length - 1; row >= 0; row--) {
    const steps = path[row]
    while (column > 0 && steps?.[column] === extra) column--
    const step = steps?.[column]
    if (step !== matched) missing.add(row)
    if (step === matched || step === replaced) column--
  }
  const misheard = pronounced.flatMap(({ word, offset }) => {
    const start = words(said.slice(0, offset)).length
    return words(word).some((_, index) => missing.has(start + index)) ? [word] : []
  })
  return { understood, misheard }
}
