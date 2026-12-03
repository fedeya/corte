import type { Html, Markdown } from "@effect/ui/html"
import { Option } from "effect"
import { createHighlighterCoreSync } from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"
import json from "shiki/langs/json.mjs"
import shellscript from "shiki/langs/shellscript.mjs"
import typescript from "shiki/langs/typescript.mjs"

// Shiki with only the grammars the docs use and the JavaScript regex engine (no WASM), created
// synchronously so the prerender and the hydrated page tokenize the same code the same way.

// The site draws code in one ink, so a token gets a class, not a colour: the theme below names each
// kind of token with a colour that stands for its class, and `styles.css` decides how it looks.
const palette = {
  text: "#000001",
  muted: "#000002",
  orange: "#000003",
  lime: "#000004",
  solar: "#000005",
  lilac: "#000006",
  sky: "#000007",
  paper: "#000008",
}

const classes = new Map<string, string>([
  [palette.muted, "tk-u"],
  [palette.orange, "tk-k"],
  [palette.lime, "tk-s"],
  [palette.solar, "tk-n"],
  [palette.lilac, "tk-f"],
  [palette.sky, "tk-t"],
  [palette.paper, "tk-p"],
])

const classOf = (token: { readonly color?: string; readonly fontStyle?: number }) =>
  token.fontStyle === 1 && token.color === palette.muted
    ? "tk-c"
    : token.fontStyle === 1
      ? "tk-a"
      : (classes.get(token.color ?? palette.text) ?? "")

const corteTheme = {
  name: "corte",
  type: "dark" as const,
  colors: { "editor.background": "#000000", "editor.foreground": palette.text },
  tokenColors: [
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: palette.muted, fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "storage.type",
        "storage.modifier",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "variable.language.this",
      ],
      settings: { foreground: palette.orange },
    },
    { scope: ["string", "string.template", "punctuation.definition.string"], settings: { foreground: palette.lime } },
    { scope: ["constant.numeric", "constant.language", "support.constant"], settings: { foreground: palette.solar } },
    {
      scope: ["entity.name.function", "support.function", "meta.function-call entity.name.function"],
      settings: { foreground: palette.lilac },
    },
    {
      scope: [
        "entity.name.type",
        "support.type",
        "entity.name.class",
        "entity.other.inherited-class",
        "support.class",
        "entity.name.namespace",
      ],
      settings: { foreground: palette.sky },
    },
    {
      scope: ["meta.object-literal.key", "variable.other.property", "support.variable.property"],
      settings: { foreground: palette.paper },
    },
    { scope: ["variable.parameter"], settings: { foreground: palette.text, fontStyle: "italic" } },
    { scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: palette.muted } },
    // Shell: the command, its flags and its arguments.
    { scope: ["entity.name.command", "support.function.builtin"], settings: { foreground: palette.lilac } },
    { scope: ["constant.other.option", "string.unquoted.argument"], settings: { foreground: palette.paper } },
  ],
}

const highlighter = createHighlighterCoreSync({
  themes: [corteTheme],
  langs: [typescript, shellscript, json],
  engine: createJavaScriptRegexEngine(),
})

const grammars = new Map<string, string>([
  ["ts", "typescript"],
  ["typescript", "typescript"],
  ["tsx", "typescript"],
  ["sh", "shellscript"],
  ["bash", "shellscript"],
  ["shell", "shellscript"],
  ["shellscript", "shellscript"],
  ["json", "json"],
])

const tokenize = (code: string, language: string) =>
  highlighter.codeToTokensBase(code, { lang: grammars.get(language) ?? "text", theme: "corte" })

const tokenSpans = <M>(h: Html.H<M>, code: string, language: string) =>
  tokenize(code, language).flatMap((line, index) => [
    ...(index === 0 ? [] : ["\n"]),
    h.span.class("line").children(...line.map((token) => h.span.class(classOf(token)).children(token.content))),
  ])

/** A highlighted code block. */
export const Code = <M>(h: Html.H<M>, code: string, language: string, className = "code") =>
  h.pre
    .class(className)
    .attr("data-language", language)
    .children(h.code.children(...tokenSpans(h, code, language)))

/** A Markdown code block, highlighted: the `CodeBlock` view of the guides and the reference. */
export const CodeBlock = <M>(h: Html.H<M>, { language, value }: Markdown.CodeBlock) =>
  Code(
    h,
    value,
    Option.getOrElse(language, () => "text"),
  )

/** Highlighted code inside an existing element, such as an inline <code>. */
export const CodeSpans = tokenSpans

/**
 * A short change an agent made: lines starting with `+ ` are TypeScript it added, `$ ` lines are
 * commands it ran. The marker stays muted; the rest is highlighted in its own language.
 */
export const Change = <M>(h: Html.H<M>, change: string) =>
  h.code.class("change").children(
    ...change.split("\n").flatMap((line, index) => {
      const shell = line.startsWith("$ ")
      const marker = line.slice(0, 2)
      return [
        ...(index === 0 ? [] : ["\n"]),
        h.span.class("tk-u").children(marker),
        ...tokenSpans(h, line.slice(2), shell ? "sh" : "ts"),
      ]
    }),
  )
