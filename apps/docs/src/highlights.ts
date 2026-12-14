import { Schema } from "effect"

// Code on the site is highlighted at build (`content.ts` runs Shiki in the build), never in the
// browser: a page's data carries its code's tokens, and the views in `code.ts` only draw them. This
// module is what both read, and nothing that needs a browser or a bundler: `content.ts` runs in the
// build's own process.

/**
 * The kinds of token the site tells apart, by their index in a `Highlights` line. The first is plain
 * text; `code.module.css` decides how each of the others looks.
 */
export const tokenKinds = [
  "text",
  "punctuation",
  "keyword",
  "string",
  "number",
  "function",
  "type",
  "property",
  "comment",
  "parameter",
] as const
export type TokenKind = (typeof tokenKinds)[number]

/** The language a code block names, as the build highlights it: `tsx` is drawn as `ts`, `bash` as `sh`. */
export const languageOf = (language: string) => {
  switch (language) {
    case "ts":
    case "typescript":
    case "tsx":
      return "ts"
    case "sh":
    case "bash":
    case "shell":
    case "shellscript":
      return "sh"
    case "wgsl":
    case "html":
    case "json":
      return language
    default:
      return "text"
  }
}

/** Where a piece of code's tokens are in `Highlights`. */
export const highlightKey = (code: string, language: string) => `${languageOf(language)}:${code}`

/**
 * The tokens of some code, by `highlightKey`: per line, each token as its kind's index in
 * `tokenKinds` and its length, flat, `[kind, length, kind, length, …]`.
 */
export const Highlights = Schema.Record(Schema.String, Schema.Array(Schema.Array(Schema.Int)))
export type Highlights = typeof Highlights.Type
