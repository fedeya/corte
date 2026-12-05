---
title: Audio and captions
summary: Music, voice, lines said by local AI models, sound effects, filters, ducking, subtitles with speakers, and SRT or VTT export.
order: 6
---

A film's sound is what its timeline plays where it is: sounds, synthesized or from files, and the lines its voices say. corte mixes them with each role on its bus, the music and the ambience dipping under every line, and times a caption from each line.

## Sound effects

`Foley` is a catalog of the effects a video cuts on, synthesized in TypeScript, with nothing to find or license, as `GoogleFonts` is of fonts. Each is a function of its options, a whoosh's `length`, a hit's `rate`, played faster or slower as a tape, and a film's timeline plays it where it is, `Sound.play(Foley.impact())`. Each is made with `Sound.make` from corte's public API, so any of them can be copied from its source and changed.

```ts
import { Effect } from "effect"
import { Foley, Sound } from "corte"

const hit = Effect.gen(function* () {
  yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" })   // its peak on the hit
  yield* Sound.play(Foley.impact(), { gain: 0.8 })
  yield* Effect.sleep("2 seconds")
  yield* Sound.play(Foley.chime({ notes: [67, 71, 74, 79] }))
})
```

There are `whoosh`, `impact`, `click`, `clack`, `snip`, `shing`, `zap`, `powerDown`, `chop`, `kaching`, `chime`, `sweep`, `riser` and `pop`, named under `corte/` so a sound of yours never takes their names, `Sound.synth(name, { length, render })` for one of your own, `Sound.make(name, { args }, (args) => …)` for a kind of them that differ by their args, and `Sound.fromSamples` for samples you computed. Every render sounds the same.

## Sound files

A film made from its timeline plays files as it plays any sound: a track, a recording, an effect from a library, anything FFmpeg reads. `Assets.sound(name, file, { role, points })` names one and the points in it a placement lines up, and the film's `assets.sounds` declares it. Its samples are decoded when the assets load, at the file's own rate, mono or stereo, so its length is known before the timeline runs.

```ts
const Track = Assets.sound("Track", new URL("./track.mp3", import.meta.url), {
  role: "music",
  points: { drop: "12.4 seconds" },
})

const timeline = Effect.gen(function* () {
  const track = yield* Sound.play(Track, { gain: 0.5 })
  yield* Film.shot(Intro, Film.until(track.at("drop")))   // cut on the drop
  yield* Film.shot(Title, Effect.sleep("4 seconds"))
})

export default Film.composition({ video, assets: { fonts, sounds: [Track] }, timeline: () => timeline })
```

Any sound can be heard from partway in, `trimStart`: a song from its chorus, as `Sound.play(Track, { trimStart: "48 seconds" })` plays it from now. Where it's heard from is its `start`, and its other points stay where they are in it.

The sound of a recording whose picture the film shows is played with its picture, not as a sound file: `Footage.play` places both from one excerpt, so they stay in sync however the film is cut (see [Drawing](/docs/drawing), "Footage").

Playing a file needs the loaded assets, which the film provides. Make each file once, as a value, and declare that one: one its assets don't declare fails the film and says to declare it, and one that can't be read or decoded fails as the assets load, with an `AssetError` that names it and says why, `NoSoundError` for a file with no sound in it and `SoundDecodeError` when FFmpeg fails. A recording plays as a sound, not as a line: only what a voice says is captioned.

## Filters

A film's sounds and lines go through `filters` before they're mixed, in order, as a channel strip's inserts. `Mix` has the primitives: `highpass(hertz)` and `lowpass(hertz)` cut below or above a frequency, `eq({ frequency, gain, width })` raises or lowers a band, `drive(amount)` breaks it up, `crush({ bits, sampleRate })` makes it grainy, `compress(amount)` evens it out, `echo({ delay, decay })` repeats it, `reverb({ tail, wet })` rings it in a space, `pitch(semitones)` moves it up or down, and `tremolo({ frequency, depth })` makes it waver. One out of range, a lowpass past hearing, fails the film and names what goes through it.

`Futz` is a catalog of chains of them, as `Foley` is of effects, each a function of its options: `telephone`, `radio`, `megaphone`, `walkieTalkie` and `stadium`; the spaces `room`, `hall`, `cathedral`, `cave`, `nextRoom` and `underwater`; and the characters `monster`, `chipmunk`, `robot` and `ghost`. Two go in a row, `[...Futz.telephone(), ...Futz.hall()]`, and when none fits, copy the closest from its source.

```ts
yield* Arcade.say("Player one. Ready!", { filters: Futz.megaphone() })
yield* Sound.play(Foley.impact(), { filters: [Mix.lowpass(900)] })
```

## Synthesized voices

A voice is a role the timeline says lines with, and a Layer casts it with a speech model that runs on your machine: `Speech.model(name, { voice, language, speed })`. Every take is cached by its line and settings, trimmed of the silence around it, and captioned with its words unless `caption` gives others. A line waits until it's said, so the next one comes after it, however long each turns out (see [Voices](/docs/compositions)).

```ts
import { Effect } from "effect"
import { Composition, Film, Speech } from "corte"

class Director extends Speech.Voice<Director>()("film/Director", { speaker: "DIRECTORA" }) {}
class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const timeline = Film.shot(
  Stage,
  Effect.gen(function* () {
    yield* Director.say("¡Corten! ¿Qué es este quilombo?", { caption: "Cut! What is this mess?" })
    yield* Effect.sleep("0.3 seconds")
    yield* Narrator.say("That's a wrap.")
  }),
)

export default Film.composition({ video, assets, timeline: () => timeline }).pipe(
  Composition.provide([
    Director.toLayer(Speech.model("supertonic-3", { voice: "F2", language: "es" })),
    Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" })),
  ]),
  Composition.entry,
)
```

The models come down once, as Playwright's browsers do, and never in the middle of a render:

```sh
corte install speech                     # asks which
corte install speech kokoro kitten-nano
bun add onnxruntime-node phonemizer      # their runtimes, in projects that speak
```

| Model | Speaks | Voices | Download | License |
| --- | --- | --- | --- | --- |
| `supertonic-3` | 31 languages, Spanish among them | `F1`–`F5`, `M1`–`M5` | 401 MB | OpenRAIL-M |
| `kokoro` | English, American and British | `af_heart` and 27 more | 340 MB | Apache-2.0 |
| `kitten-nano` | English, and it is the lightest | `Leo`, `Bella` and 6 more | 28 MB | Apache-2.0 |

All three run on the CPU through `onnxruntime-node`, several times faster than real time, and say a line the same way every time. Kokoro and Kitten read English through `phonemizer`, espeak-ng compiled to WebAssembly. `Speech.model` says its lines through the `Speech.Synthesizer` the `corte` command provides. Models and takes live in `~/.cache/corte`, or in `$CORTE_CACHE`.

`corte timeline` lists every sound and line with the frames it spans and the seconds it starts and ends on, lines at the length they were said, and warns of what looks wrong: a voice that starts a line before its last one ends, and a line said past the film's end.

Another engine for a voice, a cloud service for one, is a `Speech.Voice.Implementation` of your own, `{ language, speak }`, given to the voice's `toLayer`: `speak` gives a WAV for each line, in order. `Speech.wav({ sampleRate, channels })` writes one from samples you computed, from -1 to 1, one channel or a left and a right, as `Sound.fromSamples` takes them for a sound.

Supertonic's license asks you to say that the voice is machine-generated, in the credits for example, and to impersonate no one without consent.

## Captions

Every line is captioned with its words, or with its `caption`, or with none, `caption: false`. A caption shows from the frame the line is heard on, for as long as it's heard, plus `linger` (a quarter of a second by default), and never runs into the next one.

A caption can run to more than one line: `\n` starts the next, so a line can carry its translation under it, `"¿Todo bien, vaca?\nYou good, cow?"`, and a component can style each line its own way. SRT and VTT keep both lines.

A voice's `speaker` says who says its lines. `Captions.box` names them before the line, a component gets it as `caption.speaker`, WebVTT tags the voice (`<v DIRECTOR>Cut!`) and SubRip puts it first (`DIRECTOR: Cut!`).

To burn captions in, give the film a `captions.draw`. It draws each caption once, over the whole picture, through cuts and transitions alike. `Captions.box` is the usual subtitle: the line, wrapped, on a rounded box near the bottom.

```ts
Film.composition({
  video, assets, timeline: () => timeline,
  captions: { linger: "0.4 seconds", draw: Captions.box({ fontSize: 46 }) },
})
```

For a style of your own, draw the caption with a component. It gets the caption on screen, with its `text`, `speaker`, `age` and `remaining` frames, to animate it in:

```ts
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) =>
    h.group.opacity(Animation.progress(caption.age, 0, 6)).children(
      h.label.geometry({ x: 960, y: 1006 }).style({
        fontSize: 46, fill: "#FFFAED", anchor: "middle",
        box: { fill: "#0E0C18", padding: { x: 20, y: 14 }, radius: 14 },
      }).children(caption.text),
    ),
})

captions: { draw: Captions.view(Caption) }
```

A component whose props are `{ caption }` takes the caption as it is; one with props of its own maps the caption to them, `Captions.view(Caption, (caption) => ({ caption, size: 44 }))`.

A caption reads what a shot's view reads: the film's moment, its fonts and its cut. Its `Video.Time` is the film's, with `frame` counted from the film's start, not the shot's. To style a caption by the shot it's over, read the cut too, find the shot on screen with `Cut.at` and tell it by its view with `Cut.is`, or `Cut.isAnyOf` for a stretch drawn by several:

```ts
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h, { caption }) => {
    const shot = Cut.at(h.reads.cut, h.reads.time.at)
    const night = Option.exists(shot, Cut.is(Night))
    // Faded in again over each shot's first 6 frames: Video.since counts the frames since the cut.
    const fade = Option.match(shot, {
      onNone: () => 1,
      onSome: ({ start }) => Animation.progress(Video.since(h.reads.time, start), 0, 6),
    })
    return h.label.geometry({ x: 960, y: 1006 })
      .style({ fontSize: 46, fill: night ? "#FFD048" : "#FFFAED", anchor: "middle", opacity: fade })
      .children(caption.text)
  },
})
```

Over a transition, `Cut.at` gives the shot that enters from the frame its cut falls on, halfway through, so a caption styled by it changes there, at once.

## Export

```sh
corte captions Trailer.ts --output trailer.srt
```

`captions` writes the same captions the film burns in, timed the same, as `.srt` or `.vtt`, to upload next to the video.

## Listening

Whether a line can be made out over the music is something you hear, not something a frame shows. `corte listen` measures it from the mix itself: corte mixes the voices apart from everything under them, the music ducked as it is in the movie, and says how many decibels each line stands over the rest while it speaks, how loud the whole mix is as platforms measure it, in LUFS, and its true peak, between samples too, in dBTP. A recording played as dialogue, footage's own sound or a sound with the `dialogue` role, is measured as a line is, where it says something.

```sh
corte listen Trailer.ts
```

```
-16.4 LUFS · true peak -1.6 dBTP · platforms play at about -14

Voices, in dB over what plays under them, and what was heard
[67, 144)       +20.3 dB  ✓  NARRATOR: The pampas of Argentina.
[1579, 1661)     -4.0 dB  ✗  NARRATOR: Spot is now seeing in one bit.  → "Spock is now seeing help in one bit."

Warnings
frame 1579       52.6s  NARRATOR ("Spot is now seeing in one bit.") stands only -4.0 dB over what plays under it: it may be hard to make out
```

A line less than 6 dB over what's under it may be hard to make out; narration usually sits 10 or more over its music. A mix more than 4 LU from the -14 LUFS most platforms play at gets a note too, as does a true peak over −1 dBTP and a limiter that pulls the peaks down more than 3 dB.

With a model that hears installed, `listen` also writes down every line from the finished mix and compares the words with what the line says. It's Whisper small, which runs on this machine through `onnxruntime-node`, as the voices do:

```sh
corte install hearing      # Whisper small, 250 MB, MIT
```

A line misheard over a buried mix needs the music down or the voice up; a line misheard over a clear one is the voice saying it unclearly, which a different voice, speed or spelling fixes. `listen` compares what was heard with what the voice said, and in the voice's language, when its caption says something else, such as a translation, and reads numbers as that language says them, so "quinientos" is "500". Numbers in a language corte doesn't spell stand for a word or more. A line stopped before its end, or said over another line, isn't held to its text; a line said over a recording is, since that's how the mix carries it. A recording's words aren't known, so what was heard of it is only written down: `Movie.listen` gives it as a `HeardRecording`, apart from a line's `HeardLine`, by `_tag`. Voices are measured together, so a line over another voice stands over the music and sounds alone, and only what the model hears shows the clash.

`Movie.listen` does the same from a program, and takes any `transcribe` function: `Speech.Transcriber`'s, from `Speech.transcriber`, or your own. It returns the loudness, each line with its margin and what was heard, and the warnings.
