import type { Html, Markdown } from "effect/ui/html"
import { Option } from "effect"
import styles from "./code.module.css"
import { highlightKey, type Highlights, type TokenKind, tokenKinds } from "./highlights.ts"

// The views that draw code from its tokens (highlights.ts). The prerender and the hydrated page
// read the same tokens, so they draw the same spans.

/** The class each kind of token is drawn with: plain text has none. */
const tokenClass: Record<TokenKind, string> = {
  text: "",
  punctuation: styles.punctuation,
  keyword: styles.keyword,
  string: styles.string,
  number: styles.number,
  function: styles.function,
  type: styles.type,
  property: styles.property,
  comment: styles.comment,
  parameter: styles.parameter,
}

const lineSpans = <M>(h: Html.H<M>, text: string, tokens: ReadonlyArray<number> | undefined) => {
  if (tokens === undefined) return [h.span.children(text)]
  const spans = []
  let at = 0
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const length = tokens[index + 1] ?? 0
    const kind = tokenKinds[tokens[index] ?? 0] ?? "text"
    spans.push(h.span.class(tokenClass[kind]).children(text.slice(at, at + length)))
    at += length
  }
  return spans
}

/**
 * Highlighted code inside an existing element, such as an inline <code>. Code the build didn't
 * highlight is drawn plain.
 */
export const CodeSpans = <M>(h: Html.H<M>, highlights: Highlights, code: string, language: string) =>
  CodeLines(h, highlights, code, language).flatMap((spans, index) => [
    ...(index === 0 ? [] : ["\n"]),
    h.span.children(...spans),
  ])

/** Highlighted code a line at a time, each line's spans, for a view that sets some lines apart. */
export const CodeLines = <M>(h: Html.H<M>, highlights: Highlights, code: string, language: string) => {
  const lines = highlights[highlightKey(code, language)]
  return code.split("\n").map((text, index) => lineSpans(h, text, lines?.[index]))
}

/** A highlighted code block, with `className`, the class of where it is, beside its own. */
export const Code = <M>(h: Html.H<M>, highlights: Highlights, code: string, language: string, className = "") =>
  h.pre
    .class(className === "" ? styles.code : `${styles.code} ${className}`)
    .attr("data-language", language)
    .children(h.code.children(...CodeSpans(h, highlights, code, language)))

/** The `CodeBlock` view of a Markdown document whose code `highlights` has, its blocks with `className`. */
export const codeBlock =
  (highlights: Highlights, className = "") =>
  <M>(h: Html.H<M>, { language, value }: Markdown.CodeBlock) =>
    Code(
      h,
      highlights,
      value,
      Option.getOrElse(language, () => "text"),
      className,
    )
