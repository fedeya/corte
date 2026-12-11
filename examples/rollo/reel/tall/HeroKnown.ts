import { Film } from "corte-video"
import { tall } from "../../look.ts"
import { heroKnown } from "../HeroKnown.ts"

// HeroKnown, staged for a phone held upright.

export default heroKnown(tall).pipe(Film.entry)
