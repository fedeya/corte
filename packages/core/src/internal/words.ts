// Comparing what a line says with what a model heard: both reduced to plain words, numbers
// spelled out as English says them, then counted against each other word by word.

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

/** Text as plain lowercase words: accents, punctuation and "and" dropped, numbers spelled out in English. */
export const plain = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/(?<=\d)[,.](?=\d{3}\b)/g, "")
    .replaceAll(/\d+/g, (digits) => ` ${spelled(Number(digits))} `)
    .replaceAll(/[^\p{L}\p{N}'\s]+/gu, " ")
    .replaceAll("'", "")
    .split(/\s+/)
    .filter((word) => word !== "" && word !== "and")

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
export const understood = (said: string, heard: string): number => {
  const expected = plain(said)
  const got = plain(heard)
  if (expected.length === 0) return 1
  // Free to skip what was heard before the line starts, and after it ends.
  let previous = Array.from({ length: got.length + 1 }, () => 0)
  for (let row = 1; row <= expected.length; row++) {
    const current = [row]
    for (let column = 1; column <= got.length; column++) {
      const cost = same(expected[row - 1] ?? "", got[column - 1] ?? "") ? 0 : 1
      current.push(
        Math.min((previous[column] ?? 0) + 1, (current[column - 1] ?? 0) + 1, (previous[column - 1] ?? 0) + cost),
      )
    }
    previous = current
  }
  return Math.max(0, 1 - Math.min(...previous) / expected.length)
}
