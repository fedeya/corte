import { Composition } from "corte-video"
import { tall } from "../../look.ts"
import { sees } from "../Sees.ts"

// Sees, staged for a phone held upright.

export default sees(tall).pipe(Composition.entry)
