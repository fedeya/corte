import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"

// A film's `assets/CREDITS.md`: one row per file it didn't make, with where it came from, its
// license, and what was done to it. Commands that bring a file in write its row themselves.

/** A row of the credits table. `asset` is the file's path from the folder CREDITS.md is in. */
export interface Entry {
  readonly asset: string
  readonly source: string
  readonly license: string
  readonly changes: string
}

const table = "| Asset | Source | License | Changes |\n|---|---|---|---|"
const cell = (text: string) => text.replaceAll(/\s*\r?\n\s*/g, " ").replaceAll("|", String.raw`\|`)
const startOf = (asset: string) => `| \`${asset}\` |`

export const row = (entry: Entry) =>
  `${startOf(entry.asset)} ${cell(entry.source)} | ${cell(entry.license)} | ${cell(entry.changes)} |`

/**
 * The document with the entry's row in it: replacing the row of the same asset, else added at the
 * end of the first credits table, else in a new table at the end.
 */
export const upsert = (document: string | undefined, entry: Entry): string => {
  const line = row(entry)
  if (document === undefined || document.trim() === "") return `# Credits\n\n${table}\n${line}\n`
  const lines = document.split("\n")
  const existing = lines.findIndex((text) => text.startsWith(startOf(entry.asset)))
  if (existing >= 0) return lines.map((text, index) => (index === existing ? line : text)).join("\n")
  const header = lines.findIndex((text) => /^\|\s*Asset\s*\|/i.test(text))
  if (header < 0) return `${document.trimEnd()}\n\n${table}\n${line}\n`
  let end = header + 1
  while (end < lines.length && (lines[end] ?? "").startsWith("|")) end++
  return [...lines.slice(0, end), line, ...lines.slice(end)].join("\n")
}

/** The CREDITS.md a file belongs to: in the nearest folder named `assets` above it, else beside it. */
export const locate = Effect.fn("Credits.locate")(function* (file: string) {
  const path = yield* Path.Path
  const absolute = path.resolve(file)
  let folder = path.dirname(absolute)
  let found = Option.none<string>()
  while (Option.isNone(found)) {
    if (path.basename(folder) === "assets") found = Option.some(folder)
    const parent = path.dirname(folder)
    if (parent === folder) break
    folder = parent
  }
  const directory = Option.getOrElse(found, () => path.dirname(absolute))
  return {
    credits: path.join(directory, "CREDITS.md"),
    asset: path.relative(directory, absolute).split(path.sep).join("/"),
    directory,
  }
})

/** Writes the file's row into its CREDITS.md, and returns where that is. */
export const record = Effect.fn("Credits.record")(function* (file: string, entry: Omit<Entry, "asset">) {
  const fs = yield* FileSystem.FileSystem
  const { credits, asset } = yield* locate(file)
  const before = (yield* fs.exists(credits)) ? yield* fs.readFileString(credits) : undefined
  yield* fs.writeFileString(credits, upsert(before, { ...entry, asset }))
  return credits
})

/** The source a file's CREDITS.md gives it, if it has a row there. */
export const source = Effect.fn("Credits.source")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  const { credits, asset } = yield* locate(file)
  if (!(yield* fs.exists(credits))) return Option.none<string>()
  const row = (yield* fs.readFileString(credits)).split("\n").find((line) => line.startsWith(startOf(asset)))
  return Option.map(Option.fromNullishOr(row), (line) => line.slice(startOf(asset).length).trim().split(" | ")[0] ?? "")
})
