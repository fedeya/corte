import type { Decibels } from "./shown.ts"

/** A card carries infinities by name, like the CLI's JSON. */
export const measured = (level: number): Decibels =>
  Number.isFinite(level) ? level : level > 0 ? "Infinity" : "-Infinity"

export const level = (decibels: Decibels) =>
  typeof decibels === "number" ? decibels : decibels === "Infinity" ? Infinity : -Infinity

export const decibels = (value: number) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(1)}` : value > 0 ? "+∞" : "−∞"

export const voiceMargin = (margin: number) => {
  if (!Number.isFinite(margin)) return margin > 0 ? "over silence" : "silent voice"
  // Keep the label within the meter's eight columns even for a trace of background.
  return margin > 99 ? ">99 dB" : `${decibels(margin)} dB`
}
