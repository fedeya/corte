import { Composition } from "corte-video"
import { tall } from "../../look.ts"
import { cast } from "../Cast.ts"

// Cast, staged for a phone held upright.

export default cast(tall).pipe(Composition.entry)
