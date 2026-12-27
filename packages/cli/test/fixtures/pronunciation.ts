import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"
import { defaultFont } from "../../../../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../../../../tests/fixtures/wav.ts"

class Phonemes extends Speech.Voice<Phonemes>()("fixture/Phonemes") {}
class Letters extends Speech.Voice<Letters>()("fixture/Letters") {}
const take = stereoPcm16(24_000, 2400).bytes
const speak: Speech.Voice.Implementation["speak"] = (lines) => Effect.succeed(lines.map(() => take))
const Card = Video.view({ name: "Card", view: (h) => h.group() })
const both = Speech.word("corte", { alias: "cortay", ipa: "kɔɹteɪ" })
export default Film.make({
  video: { width: 40, height: 20, fps: 10 },
  defaultFont,
  timeline: () =>
    Film.shot(
      Card,
      Effect.gen(function* () {
        yield* Phonemes.say([Speech.word("Cut", { ipa: "kʌt" })])
        yield* Phonemes.say([both], { caption: "Cut!" })
        yield* Letters.say([both])
      }),
    ),
}).pipe(Film.provide([Phonemes.toLayer({ reads: ["ipa"], speak }), Letters.toLayer({ speak })]), Film.entry)
