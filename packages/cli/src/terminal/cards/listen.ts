import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { Decibels, Warning, header } from "./parts.ts"

const { palette } = Screen
const { done, wrong, warn } = Tui.marks

/** A level as a number, infinities included. */
export const level = (decibels: Decibels) =>
  typeof decibels === "number" ? decibels : decibels === "Infinity" ? Infinity : -Infinity

/** `corte listen`: the mix's loudness, each voice's margin over what plays under it, what was heard. */
export const Listen = Schema.TaggedStruct("Listen", {
  file: Schema.String,
  loudness: Decibels,
  truePeak: Decibels,
  platform: Schema.Finite,
  /** How far a voice must stand over what's under it to be made out, in dB. */
  clear: Schema.Finite,
  lines: Schema.Array(
    Schema.Struct({
      startFrame: Schema.Int,
      margin: Decibels,
      who: Schema.String,
      text: Schema.String,
      understood: Schema.optional(Schema.Finite),
      heard: Schema.optional(Schema.String),
    }),
  ),
  warnings: Schema.Array(Warning),
  fps: Schema.Finite,
  hint: Schema.optional(Schema.String),
})
export type Listen = typeof Listen.Type

const decibels = (level: number) =>
  Number.isFinite(level) ? `${level >= 0 ? "+" : ""}${level.toFixed(1)}` : level > 0 ? "+∞" : "−∞"

export const listen = <M>(h: Tui.H<M>, facts: Listen, width: number) => {
  const span = Math.max(16, Math.min(48, width - 40))
  const loudness = level(facts.loudness)
  const truePeak = level(facts.truePeak)
  const close = Math.abs(loudness - facts.platform) <= 4
  const voice = Math.max(8, Math.min(20, Math.floor(span / 2)))
  return [
    header(h, width, "listen", facts.file),
    Tui.blank(h),
    Tui.line(h).children(
      Tui.dim(h, "loudness  "),
      ...Tui.meter(h, loudness, -36, -6, facts.platform, span),
      "  ",
      Tui.strong(h, palette.white, `${decibels(loudness)} LUFS`),
      "  ",
      close ? done(h) : warn(h),
      " ",
      Tui.dim(h, `platforms play at ${facts.platform}`),
    ),
    Tui.line(h).children(
      Tui.dim(h, "true peak "),
      ...Tui.meter(h, truePeak, -24, 0, -1, span),
      "  ",
      Tui.strong(h, palette.white, `${decibels(truePeak)} dBTP`),
      "  ",
      truePeak > -1 ? warn(h) : done(h),
      " ",
      Tui.dim(h, "under −1 keeps AAC from clipping"),
    ),
    ...(facts.lines.length === 0
      ? []
      : [
          Tui.blank(h),
          Tui.line(h).children(Tui.dim(h, "voices, in dB over what plays under them")),
          ...facts.lines.flatMap((each) => {
            const margin = level(each.margin)
            const clear = margin >= facts.clear
            const mark =
              each.understood === undefined
                ? clear
                  ? done(h)
                  : warn(h)
                : each.understood >= 0.75 && clear
                  ? done(h)
                  : wrong(h)
            // What's said, and what was heard instead, wrap under the meter's end.
            const indent = 11 + 1 + voice + 1 + 5 + 3
            const lead = [
              Tui.dim(h, Screen.timecode(each.startFrame, facts.fps)),
              " ",
              ...Tui.meter(h, margin, 0, 24, facts.clear, voice),
              " ",
              Tui.value(h, decibels(margin).padStart(5)),
              " ",
              mark,
              " ",
            ]
            const said = `${each.who}${each.text.replaceAll("\n", " / ")}`
            const heard = each.heard === undefined ? undefined : `heard “${each.heard}”`
            const together =
              Screen.characters(heard === undefined ? said : `${said}  ${heard}`).length <= width - indent
            if (together) {
              return [
                Tui.line(h).children(
                  ...lead,
                  Tui.value(h, said),
                  heard === undefined ? null : Tui.fg(h, palette.rec, `  ${heard}`),
                ),
              ]
            }
            return [
              ...Tui.wrapped(h, width, lead, indent, said, (row) => Tui.value(h, row)),
              ...(heard === undefined
                ? []
                : Tui.wrapped(h, width, [" ".repeat(indent)], indent, heard, (row) => Tui.fg(h, palette.rec, row))),
            ]
          }),
        ]),
    ...(facts.warnings.length === 0
      ? []
      : [
          Tui.blank(h),
          ...facts.warnings.flatMap((warning) =>
            Tui.wrapped(
              h,
              width,
              [warn(h), " ", Tui.dim(h, `${(warning.frame / facts.fps).toFixed(1)}s`.padEnd(7))],
              9,
              warning.message,
              (row) => Tui.fg(h, palette.amber, row),
            ),
          ),
        ]),
    ...(facts.hint === undefined
      ? []
      : [Tui.blank(h), ...Tui.wrapped(h, width, [], 0, facts.hint, (row) => Tui.dim(h, row))]),
  ]
}
