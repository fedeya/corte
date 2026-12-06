import type { Html, Markdown } from "effect/ui/html"
import { Option, Schema } from "effect"

// Code on the site is highlighted at build (`content.ts` runs Shiki in the build), never in the
// browser: a page's data carries its code's tokens, and the views here only draw them. The
// prerender and the hydrated page read the same tokens, so they draw the same spans.

/**
 * The class of each kind of token, by its index in a `Highlights` line: the site draws code in one
 * ink, and `styles.css` decides how each class looks. The first is plain text.
 */
export const tokenClasses = ["", "tk-u", "tk-k", "tk-s", "tk-n", "tk-f", "tk-t", "tk-p", "tk-c", "tk-a"] as const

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
    case "json":
      return "json"
    default:
      return "text"
  }
}

/** Where a piece of code's tokens are in `Highlights`. */
export const highlightKey = (code: string, language: string) => `${languageOf(language)}:${code}`

/**
 * The tokens of some code, by `highlightKey`: per line, each token as its class's index in
 * `tokenClasses` and its length, flat, `[class, length, class, length, …]`.
 */
export const Highlights = Schema.Record(Schema.String, Schema.Array(Schema.Array(Schema.Int)))
export type Highlights = typeof Highlights.Type

const lineSpans = <M>(h: Html.H<M>, text: string, tokens: ReadonlyArray<number> | undefined) => {
  if (tokens === undefined) return [h.span.children(text)]
  const spans = []
  let at = 0
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const length = tokens[index + 1] ?? 0
    spans.push(h.span.class(tokenClasses[tokens[index] ?? 0] ?? "").children(text.slice(at, at + length)))
    at += length
  }
  return spans
}

/**
 * Highlighted code inside an existing element, such as an inline <code>. Code the build didn't
 * highlight is drawn plain.
 */
export const CodeSpans = <M>(h: Html.H<M>, highlights: Highlights, code: string, language: string) => {
  const lines = highlights[highlightKey(code, language)]
  return code
    .split("\n")
    .flatMap((text, index) => [
      ...(index === 0 ? [] : ["\n"]),
      h.span.class("line").children(...lineSpans(h, text, lines?.[index])),
    ])
}

/** A highlighted code block. */
export const Code = <M>(h: Html.H<M>, highlights: Highlights, code: string, language: string, className = "code") =>
  h.pre
    .class(className)
    .attr("data-language", language)
    .children(h.code.children(...CodeSpans(h, highlights, code, language)))

/** The `CodeBlock` view of a Markdown document whose code `highlights` has. */
export const codeBlock =
  (highlights: Highlights) =>
  <M>(h: Html.H<M>, { language, value }: Markdown.CodeBlock) =>
    Code(
      h,
      highlights,
      value,
      Option.getOrElse(language, () => "text"),
    )
