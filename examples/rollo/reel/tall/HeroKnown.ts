import { Composition } from "corte"
import { tall } from "../../look.ts"
import { heroKnown } from "../HeroKnown.ts"

// HeroKnown, staged for a phone held upright.

export default heroKnown(tall).pipe(Composition.entry)
