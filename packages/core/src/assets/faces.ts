import * as Context from "effect/Context"

// Prepared drawers share the film's live font table. A later frame may add another face.
export const Faces = Context.Reference<ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>>(
  "corte/Assets/Faces",
  { defaultValue: () => [] },
)
