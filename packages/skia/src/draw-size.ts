import * as Context from "effect/Context"

export interface Size {
  readonly width: number
  readonly height: number
}

/** Largest dimensions the command will draw under one device selection, when known. */
export const DrawSize = Context.Reference<Size | undefined>("corte/internal/Skia/DrawSize", {
  defaultValue: () => undefined,
})
