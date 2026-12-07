import { Composition } from "corte-video"
import { tall } from "../../look.ts"
import { hero } from "../Hero.ts"

// Hero, staged for a phone held upright.

export default hero(tall).pipe(Composition.entry)
