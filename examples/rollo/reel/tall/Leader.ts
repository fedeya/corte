import { Film } from "corte-video"
import { tall } from "../../look.ts"
import { leader } from "../Leader.ts"

// Leader, staged for a phone held upright.

export default leader(tall).pipe(Film.entry)
