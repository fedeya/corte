import { Effect } from "effect"
import { Film } from "corte-video"
import { files, Input, shot, video } from "../examples/showcase/Showcase.ts"

// The showcase three times over, cut to cut: a render long enough to time.
export default Film.make({
  video,
  props: Input,
  fonts: files.fonts,
  timeline: (input) => Effect.forEach(["first", "second", "third"], (key) => shot(input, { key }), { discard: true }),
}).pipe(Film.entry)
