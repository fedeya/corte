import { Composition } from "corte-video"
import { tall } from "../../look.ts"
import { director } from "../Director.ts"

// Director, staged for a phone held upright.

export default director(tall).pipe(Composition.entry)
