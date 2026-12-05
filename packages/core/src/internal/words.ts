// Comparing what a line says with what a model heard: both reduced to plain words, numbers
// spelled out as the line's language says them, then counted against each other word by word.

const ones = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
]
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]

const below1000 = (value: number): string => {
  const hundreds = Math.floor(value / 100)
  const rest = value % 100
  const tail =
    rest === 0
      ? ""
      : rest < 20
        ? (ones[rest] ?? "")
        : `${tens[Math.floor(rest / 10)] ?? ""}${rest % 10 === 0 ? "" : ` ${ones[rest % 10] ?? ""}`}`
  return [hundreds > 0 ? `${ones[hundreds] ?? ""} hundred` : "", hundreds > 0 && rest > 0 ? "and" : "", tail]
    .filter((part) => part !== "")
    .join(" ")
}

/** A whole number in English words, as a narrator says it: 5856, "five thousand eight hundred and fifty six". */
export const spelled = (value: number): string => {
  if (!Number.isSafeInteger(value) || value < 0) return String(value)
  if (value === 0) return "zero"
  const scales = ["", "thousand", "million", "billion", "trillion"]
  const groups: Array<string> = []
  for (let rest = value, scale = 0; rest > 0; rest = Math.floor(rest / 1000), scale++) {
    const group = rest % 1000
    if (group > 0) groups.unshift(`${below1000(group)}${scale > 0 ? ` ${scales[scale] ?? ""}` : ""}`)
  }
  return groups.join(" ")
}

const unidades = [
  "cero",
  "uno",
  "dos",
  "tres",
  "cuatro",
  "cinco",
  "seis",
  "siete",
  "ocho",
  "nueve",
  "diez",
  "once",
  "doce",
  "trece",
  "catorce",
  "quince",
  "dieciseis",
  "diecisiete",
  "dieciocho",
  "diecinueve",
  "veinte",
  "veintiuno",
  "veintidos",
  "veintitres",
  "veinticuatro",
  "veinticinco",
  "veintiseis",
  "veintisiete",
  "veintiocho",
  "veintinueve",
]
const decenas = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"]
const centenas = [
  "",
  "ciento",
  "doscientos",
  "trescientos",
  "cuatrocientos",
  "quinientos",
  "seiscientos",
  "setecientos",
  "ochocientos",
  "novecientos",
]

const bajoMil = (value: number): string => {
  if (value === 100) return "cien"
  const rest = value % 100
  const tail =
    rest === 0
      ? ""
      : rest < 30
        ? (unidades[rest] ?? "")
        : `${decenas[Math.floor(rest / 10)] ?? ""}${rest % 10 === 0 ? "" : ` y ${unidades[rest % 10] ?? ""}`}`
  return [centenas[Math.floor(value / 100)] ?? "", tail].filter((part) => part !== "").join(" ")
}

/** A whole number in Spanish words, unaccented: 500000000, "quinientos millones". */
export const deletreado = (value: number): string => {
  if (!Number.isSafeInteger(value) || value < 0) return String(value)
  if (value === 0) return "cero"
  const millones = Math.floor(value / 1_000_000)
  const miles = Math.floor(value / 1000) % 1000
  const resto = value % 1000
  return [
    millones === 0 ? "" : millones === 1 ? "un millon" : `${deletreado(millones).replace(/uno$/, "un")} millones`,
    miles === 0 ? "" : miles === 1 ? "mil" : `${bajoMil(miles).replace(/uno$/, "un")} mil`,
    resto === 0 ? "" : bajoMil(resto),
  ]
    .filter((part) => part !== "")
    .join(" ")
}

// How a language says a number, for the languages corte spells: a line without one is English.
const spellerOf = (language: string | undefined): ((value: number) => string) | undefined => {
  const code = language?.toLowerCase()
  return code === undefined || code.startsWith("en") ? spelled : code.startsWith("es") ? deletreado : undefined
}

/**
 * A number written in digits in a language corte doesn't spell, `#` and its value: it may stand for
 * any words, but not for another number.
 */
const numeral = (digits: string) => `#${digits.replace(/^0+(?=\d)/, "")}`
const isNumeral = (word: string) => word.startsWith("#")

/**
 * Text as plain lowercase words: accents, punctuation and "and" dropped, numbers spelled out in
 * English or Spanish as `language` says, and in another language left as a number that stands for
 * a word or more. In Spanish, "un" and "una" are "uno", as a number spells it.
 */
export const plain = (text: string, language?: string): ReadonlyArray<string> => {
  const speller = spellerOf(language)
  const words = text
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/(?<=\d)[,.](?=\d{3}\b)/g, "")
    .replaceAll(/\d+/g, (digits) => ` ${speller === undefined ? numeral(digits) : speller(Number(digits))} `)
    .replaceAll(/[^\p{L}\p{N}'#\s]+/gu, " ")
    .replaceAll("'", "")
    .split(/\s+/)
    .filter((word) => word !== "" && word !== "and")
  return speller === deletreado ? words.map((word) => (word === "un" || word === "una" ? "uno" : word)) : words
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

/**
 * How much of what was said was heard: the share of its words found, in order, in what a model
 * wrote down, which may run on into the next line or start in the one before. 1 is every word.
 */
export const understood = (said: string, heard: string, language?: string): number => {
  const expected = plain(said, language)
  const got = plain(heard, language)
  if (expected.length === 0) return 1
  // Free to skip what was heard before the line starts, and after it ends.
  let previous = Array.from({ length: got.length + 1 }, () => 0)
  for (let row = 1; row <= expected.length; row++) {
    const current = [row]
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
      const said = isNumeral(word) && !isNumeral(meant) ? 0.5 : 1
      const heardMore = isNumeral(meant) && !isNumeral(word) ? 0.5 : 1
      current.push(
        Math.min(
          (previous[column] ?? 0) + said,
          (current[column - 1] ?? 0) + heardMore,
          (previous[column - 1] ?? 0) + cost,
        ),
      )
    }
    previous = current
  }
  return Math.max(0, 1 - Math.min(...previous) / expected.length)
}
