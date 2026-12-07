import { Composition } from "corte-video"
import { tall } from "../../look.ts"
import { cut } from "../Cut.ts"

// Cut, staged for a phone held upright.

export default cut(tall).pipe(Composition.entry)
