import { Composition } from "corte-video"
import { tall } from "../../look.ts"
import { corten } from "../Corten.ts"

// Corten, staged for a phone held upright.

export default corten(tall).pipe(Composition.entry)
