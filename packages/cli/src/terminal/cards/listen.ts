import * as Meter from "@corte/audio/Loudness"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { header } from "./parts.ts"
import { decibels, level, voiceMargin } from "../levels.ts"
import type { Listen } from "../shown.ts"

const { palette } = Screen
const { done, wrong, warn } = Tui.marks

// The onsets a card lists before it counts the rest.
const onsetsShown = 24

export const listen = <M>(h: Tui.H<M>, facts: Listen, width: number) => {
  const span = Math.max(16, Math.min(48, width - 40))
  const loudness = level(facts.loudness)
  const truePeak = level(facts.truePeak)
  // Delivered at a loudness, it's held to it; otherwise to what platforms play at, give or take.
  const target = facts.delivery ?? facts.platform
  const close = facts.delivery === undefined ? Math.abs(loudness - target) <= 4 : !Meter.missed(loudness, target)
  const voice = Math.max(8, Math.min(20, Math.floor(span / 2)))
  return [
    header(h, width, "listen", facts.file),
    Tui.blank(h),
    Tui.line(h).children(
      Tui.dim(h, "loudness  "),
      ...Tui.meter(h, loudness, -36, -6, target, span),
      "  ",
      Tui.strong(h, palette.white, `${decibels(loudness)} LUFS`),
      "  ",
      close ? done(h) : warn(h),
      " ",
      Tui.dim(h, facts.delivery === undefined ? `platforms play at ${facts.platform}` : `target ${facts.delivery}`),
    ),
    Tui.line(h).children(
      Tui.dim(h, "true peak "),
      ...Tui.meter(h, truePeak, -24, 0, Meter.peakLimit, span),
      "  ",
      Tui.strong(h, palette.white, `${decibels(truePeak)} dBTP`),
      "  ",
      truePeak > Meter.peakLimit ? warn(h) : done(h),
      " ",
      Tui.dim(h, "check for peaks over −1 after encoding"),
    ),
    ...(facts.lines.length === 0
      ? []
      : [
          Tui.blank(h),
          Tui.line(h).children(Tui.dim(h, "voices, in dB over everything else")),
          ...facts.lines.flatMap((each) => {
            const margin =
              each.margin === "shared" || each.margin === "silent mix" || each.margin === "below gate"
                ? undefined
                : level(each.margin)
            const clear = margin !== undefined && margin >= facts.clear
            const mark =
              each.margin === "shared"
                ? Tui.dim(h, "·")
                : each.understood === undefined
                  ? clear
                    ? done(h)
                    : warn(h)
                  : each.understood >= 0.75 && clear
                    ? done(h)
                    : wrong(h)
            // What's said, and what was heard instead, wrap under the meter's end.
            const label = margin === undefined ? String(each.margin) : voiceMargin(margin)
            const indent = 11 + 1 + voice + 1 + 8 + 3
            const lead = [
              Tui.dim(h, Screen.timecode(each.startFrame, facts.fps)),
              " ",
              ...(margin !== undefined && Number.isFinite(margin)
                ? [...Tui.meter(h, margin, 0, 24, facts.clear, voice), " ", Tui.value(h, label.padStart(8))]
                : [Tui.value(h, label.padStart(voice + 1 + 8))]),
              " ",
              mark,
              " ",
            ]
            const said = `${each.stage === undefined ? "" : `(${each.stage}) `}${each.who}${each.text.replaceAll("\n", " / ")}`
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
    ...(facts.sounds === undefined || facts.sounds.length === 0
      ? []
      : [
          Tui.blank(h),
          Tui.line(h).children(Tui.dim(h, "sounds, LUFS and dB over the rest")),
          ...facts.sounds.flatMap((sound) => Tui.wrapped(h, width, ["  "], 2, sound, (row) => Tui.value(h, row))),
        ]),
    ...(facts.phrases === undefined
      ? []
      : [
          Tui.blank(h),
          Tui.line(h).children(Tui.dim(h, facts.phrases.length === 0 ? "no words heard" : "heard, phrase by phrase")),
          ...facts.phrases.flatMap((phrase) =>
            Tui.wrapped(h, width, [Tui.dim(h, phrase.timecode), " "], 12, `“${phrase.text}”`, (row) =>
              Tui.value(h, row),
            ),
          ),
        ]),
    ...(facts.listened.length === 0
      ? []
      : [
          Tui.blank(h),
          Tui.line(h).children(Tui.dim(h, "listened to, in dBFS: filled to its loud, marked at its quiet")),
          ...facts.listened.flatMap((each) => {
            const quiet = level(each.quiet)
            const loud = level(each.loud)
            const name = each.id
            // The frames of its onsets, for `corte frame --at`: the first ones, then how many, as --json has them all.
            const shown = each.onsets.slice(0, onsetsShown).join(" ")
            const more = each.onsets.length > onsetsShown ? ` … ${each.onsets.length} in all (--json)` : ""
            const onsets = each.onsets.length === 0 ? "no onsets" : `onsets at frames ${shown}${more}`
            return [
              Tui.line(h).children(Tui.value(h, name)),
              Tui.line(h).children(
                "  ",
                ...Tui.meter(h, loud, -60, 0, quiet, span),
                "  ",
                Tui.value(h, `${decibels(quiet)} to ${decibels(loud)}`),
              ),
              ...Tui.wrapped(h, width, ["  "], 2, onsets, (row) => Tui.dim(h, row)),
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
