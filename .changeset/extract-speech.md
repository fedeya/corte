---
"corte-video": patch
---

Keep speech providers separate from the film timeline. Importing `corte-video/ElevenLabs` now leaves the local voice models and Whisper unloaded. Existing imports and cached takes keep working.

A custom voice can fail with its own error. Narrow `Film.UnsaidError.cause` before reading it, for example with `Schema.is(Speech.SpeechError)(cause)`. Use the film error's `message` for a readable explanation. If you annotate a fallible voice, specify `Speech.Voice.Implementation<Acts, MyError>` or let TypeScript infer it. Annotated transcription options take `Movie.ListenOptions<MyError, MyServices>`.

When choosing a model at run time, narrow its name before using a voice, language or acting skill that only some candidates support.
