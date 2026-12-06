import * as Base64 from "effect/encoding/Base64"
import type * as Screen from "./screen.ts"

// What the terminal a person runs corte in can show, from the variables it sets: how many colours,
// and whether it draws a picture itself, at its own resolution, or only text, where a picture is
// drawn in half blocks. Pure, so each terminal's answer can be tested.

/** The variables a terminal sets that say what it is. */
export interface Environment {
  readonly TERM?: string | undefined
  readonly TERM_PROGRAM?: string | undefined
  readonly COLORTERM?: string | undefined
  readonly LC_TERMINAL?: string | undefined
  readonly KITTY_WINDOW_ID?: string | undefined
  readonly WT_SESSION?: string | undefined
  readonly TMUX?: string | undefined
  readonly STY?: string | undefined
}

/** The variables `Environment` reads, by name. */
export const variables = [
  "TERM",
  "TERM_PROGRAM",
  "COLORTERM",
  "LC_TERMINAL",
  "KITTY_WINDOW_ID",
  "WT_SESSION",
  "TMUX",
  "STY",
] as const

// Terminals that show 24-bit colour without saying so in COLORTERM.
const truecolorPrograms = new Set(["iTerm.app", "WezTerm", "ghostty", "vscode", "Hyper", "Tabby"])

/** How many colours the terminal shows: 24-bit where it says so or is known to, else xterm's 256. */
export const depthOf = (environment: Environment): Screen.Depth => {
  const colorterm = environment.COLORTERM?.toLowerCase()
  if (colorterm === "truecolor" || colorterm === "24bit") return "truecolor"
  if (truecolorPrograms.has(environment.TERM_PROGRAM ?? "")) return "truecolor"
  if (environment.WT_SESSION !== undefined && environment.WT_SESSION !== "") return "truecolor"
  const term = environment.TERM ?? ""
  return /kitty|ghostty|alacritty|wezterm|-direct$/.test(term) ? "truecolor" : "256"
}

/**
 * How a terminal draws a picture: kitty's graphics protocol (kitty, Ghostty), iTerm2's inline
 * images (iTerm2, WezTerm), or half blocks of text, which every colour terminal shows.
 */
export type Pictures = "kitty" | "iterm" | "blocks"

/**
 * How this terminal draws a picture. Inside tmux or screen, half blocks: they pass a picture's
 * escapes on only when set up to, and corte can't tell.
 */
export const picturesOf = (environment: Environment): Pictures => {
  const set = (value: string | undefined) => value !== undefined && value !== ""
  const term = environment.TERM ?? ""
  if (set(environment.TMUX) || set(environment.STY) || /^(tmux|screen)/.test(term)) return "blocks"
  const program = environment.TERM_PROGRAM ?? ""
  if (term === "xterm-kitty" || set(environment.KITTY_WINDOW_ID) || program === "ghostty" || term === "xterm-ghostty") {
    return "kitty"
  }
  if (program === "iTerm.app" || program === "WezTerm" || environment.LC_TERMINAL === "iTerm2") return "iterm"
  return "blocks"
}

// A string terminator, which ends both protocols' escapes, so a line's width skips them whole.
const ST = "\u001b\\"

/**
 * A PNG drawn by kitty's graphics protocol in `columns × rows` cells from the cursor, which stays
 * where it is: the lines after it make room for it. Sent in chunks of 4096, as the protocol asks.
 */
export const kitty = (png: Uint8Array, columns: number, rows: number) => {
  const data = Base64.encode(png)
  const chunks: Array<string> = []
  for (let at = 0; at < data.length; at += 4096) chunks.push(data.slice(at, at + 4096))
  return chunks
    .map((chunk, index) => {
      const more = index < chunks.length - 1 ? 1 : 0
      const keys = index === 0 ? `a=T,f=100,t=d,c=${columns},r=${rows},C=1,q=2,m=${more}` : `m=${more}`
      return `\u001b_G${keys};${chunk}${ST}`
    })
    .join("")
}

/**
 * A PNG drawn by iTerm2's inline images in `columns × rows` cells from the cursor, which ends on
 * its last row: the line after it is the one below the picture.
 */
export const iterm = (png: Uint8Array, columns: number, rows: number) =>
  `\u001b]1337;File=inline=1;size=${png.length};width=${columns};height=${rows};preserveAspectRatio=0:${Base64.encode(png)}${ST}`
