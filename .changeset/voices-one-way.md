---
"corte-video": patch
---

A voice says its lines with what its cast gave it, whatever plays it: `Speech.model` no longer goes through a `Speech.Synthesizer` service, so `Speech.Synthesizer`, `Speech.layer` and `Speech.Line` are gone, and `Film.Provided` no longer lists the synthesizer. A program that renders a film with `Film.prepare` and `Movie.render` drops `Speech.layer()` from what it provides. A test that replaced the synthesizer with a fake casts the film's voices instead, `film.pipe(Film.provide(Narrator.toLayer({ speak })))`, on the film before its cast, which the skill's film template now exports as `film` beside its default export.

The film takes the silence around every take off, not only a model's: a take said by `ElevenLabs.voice`, by an engine kept with `Speech.cached` or by one of your own starts when it's said, keeping 30 ms before its first sound and 150 ms after its last, and a take of 32-bit float samples is trimmed as one of 16-bit PCM is. A line said by one of those may come out shorter than it did. What says a voice's lines keeps its takes whole with `trim: false` beside its `speak`, for takes that were recorded or made by hand: the line and its caption then last as long as the whole take. A model's takes are kept in corte's cache as the model said them, so each is said once more. `Speech.trimSilence` is gone.
