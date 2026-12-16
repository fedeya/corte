---
title: Voices
summary: Declare the voices of a film, give them lines, and cast them with a local speech model, ElevenLabs or an engine of your own.
order: 3
---

A voice is a role in the film, for narration, dialogue or a villain who shouts. The timeline says lines with it, and a Layer casts it: a local speech model, a cloud voice, an engine of your own, or a fake in a test.

## Saying lines

```ts
import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"

class Director extends Speech.Voice<Director>()("film/Director", { speaker: "DIRECTOR" }) {}
class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const Stage = Video.view({
  name: "Stage",
  view: (h) => h.group.style({ fill: "#22203A" }),
})

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Film.shot(
      Stage,
      Effect.gen(function* () {
        yield* Director.say("¡Corten! ¿Qué es este quilombo?", { caption: "Cut! What is this mess?" })
        yield* Effect.sleep("0.3 seconds")
        yield* Narrator.say("That's a wrap.")
      }),
    ),
}).pipe(
  Film.provide([
    Director.toLayer(Speech.model("supertonic-3", { voice: "F2", language: "es" })),
    Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" })),
  ]),
  Film.entry,
)
```

A voice is a class, declared as an Effect service is. Its key names it in the film, and two voices with one key fail the layout; its `speaker` names it in the [captions](/docs/sound/captions).

`say` waits until the line is said, so the shot lasts as long as the take; with `wait: false` it goes on at once. It returns the line's `start` and `end`, for the view, `stop` to cut it short, and `ended` to wait for where it really ends. A line takes `speed`, a `caption` to show instead of its text (`false` for none), and the mix options a sound takes. The class takes `gain`, `pan`, `filters` and `through` for all its lines: see [The mix](/docs/sound/mix#roles-groups-and-voices).

A voice that isn't cast is a compile error at `Film.entry`, naming it. Each take is cached by its text, voice, speed and intensity, so a line is synthesized once until you change it.

## Speech models

Install the models once, as Playwright installs browsers; a render never downloads one.

```sh
corte install speech                     # asks which
corte install speech kokoro kitten-nano
bun add onnxruntime-node phonemizer      # their runtimes
```

| Model | Speaks | Voices | Download | License |
| --- | --- | --- | --- | --- |
| `supertonic-3` | 31 languages, Spanish among them | `F1`–`F5`, `M1`–`M5` | 401 MB | OpenRAIL-M |
| `kokoro` | English, American and British | `af_heart` and 27 more | 340 MB | Apache-2.0 |
| `kitten-nano` | English, the lightest | `Leo`, `Bella` and 6 more | 28 MB | Apache-2.0 |
| `chatterbox` | 19 languages, Spanish among them; acts a line | `default`, or one copied from a recording | 1.6 GB | MIT |

All four run on the CPU and say a line the same way every time. The first three are faster than real time. Chatterbox takes three to five seconds per second of speech, keeps its own pace (its lines take no `speed`), and needs `bun add onnxruntime-node @huggingface/tokenizers`. Supertonic's license asks you to disclose that the voice is machine-made and not to impersonate anyone without consent.

## An engine of your own

For another engine, such as a cloud service, pass `toLayer` your own `{ language, speak }`: `speak` gets the lines and returns one WAV each. `Speech.wav({ sampleRate, channels })` encodes samples as a WAV.

```ts
import { Effect } from "effect"
import { Speech } from "corte-video"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

interface StudioBusy {
  readonly message: string
  readonly retryAfter: number
}
declare const say: (text: string) => Effect.Effect<Uint8Array, StudioBusy>

export const cast = Narrator.toLayer(
  Speech.cached("my-voice-service/v2/narrator", {
    language: "en",
    speak: (lines) => Effect.forEach(lines, ({ text }) => say(text)),
  }),
)
```

Without `Speech.cached`, corte asks the engine again every time it lays out the film. With it, takes are cached as a model's are, by the id, text, speed and intensity, so a render doesn't pay a service twice. Change the id whenever the engine would say a line differently: another voice, model or setting.

The film trims the silence around every take, so a line and its caption start when it's heard. For takes recorded or made by hand, set `trim: false` beside `speak` to play each whole, breaths and pauses included.

If the engine fails, the film fails with `Film.UnsaidError`, naming the voice and its lines, with the engine's error, here `StudioBusy`, as its `cause`. Narrow it before reading: `Schema.is(Speech.SpeechError)(error.cause)` is true for a failure of a built-in model or the take cache.

## ElevenLabs

`ElevenLabs.voice` casts one of your ElevenLabs voices by its id, and caches takes as `Speech.cached` does. It acts an [intensity](#a-voice-that-acts), from steady at 0 to loose and stylized at 2.

```ts
import { ElevenLabs, Speech } from "corte-video"

class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}

export const cast = Villain.toLayer(ElevenLabs.voice("your-voice-id", { model: "eleven_v3", language: "es" }))
```

New lines are said with the key in `ELEVENLABS_API_KEY`; a film whose takes are all cached renders without one. `model` defaults to `eleven_multilingual_v2`. `eleven_v3` and `eleven_v4` act the most and read audio tags such as `[whispers]`; a `caption` keeps the tag out of the captions. The free plan is for non-commercial work that credits elevenlabs.io, and the use policy forbids copying a voice without consent.

## A voice that acts

Some engines act a line, flat or shouted. A voice that needs that says `acts: ["intensity"]` in its class, and its lines take an `intensity`: 0 flat, 1 the voice's own way, 2 the most it gives.

```ts
import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"

class Villain extends Speech.Voice<Villain>()("film/Villain", { speaker: "VORGOTH", acts: ["intensity"] }) {}

const Sky = Video.view({ name: "Sky", view: (h) => h.group() })

export const timeline = Film.shot(
  Sky,
  Effect.gen(function* () {
    yield* Villain.say("People of Earth.", { intensity: 0.4 })
    yield* Villain.say("Every one of you will die.", { intensity: 2 })
  }),
)

// An engine of your own lists what it acts, and gets each line's intensity.
declare const shout: (text: string, intensity: number) => Uint8Array

export const cast = Villain.toLayer({
  acts: ["intensity"],
  speak: (lines) => Effect.sync(() => lines.map(({ text, intensity }) => shout(text, intensity ?? 1))),
})
```

Only a cast that acts an intensity can play it: any other is a compile error, `"this cast cannot act": "intensity"`, at the line that casts it. A voice that asks for nothing takes any cast.

Chatterbox acts an intensity, in its own voice or one it copies from a few seconds of a WAV. Its cast can set an intensity for every line; a line's own wins.

```ts
import { Speech } from "corte-video"

class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}

export const cast = Villain.toLayer(
  Speech.model("chatterbox", { language: "es", voice: new URL("./villain.wav", import.meta.url), intensity: 1.2 }),
)
```

Copy only a voice you have the right to use. Its takes are cached by the recording's bytes too: record it again and its lines are said again.

## Limits

The trim keeps 30 ms before a take's first sound above -40 dBFS and 150 ms after its last. An empty line fails with `Film.InvalidValueError`.
