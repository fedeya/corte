---
title: Audio and captions
summary: Sound effects, synthesized and recorded sounds, voices from local speech models, the mix, filters, a picture that reads the sound, captions and checking a mix by ear without ears.
order: 6
---

A film's sound is whatever its timeline plays: sounds, and the lines its voices say. corte mixes them by role and captions every line.

## Playing a sound

`Sound.play(sound)` plays a sound from the timeline's current moment and goes on at once. `Sound.loop(sound)` repeats it until the Scope it started in closes: inside a shot, until the cut; outside every shot, until the film ends.

```ts
import { Effect } from "effect"
import { Film, Sound, Video } from "corte-video"
import { Foley } from "corte-video/kit"

const pad = Sound.synth("pad", {
  length: "2.5 seconds",
  role: "music",
  render: (age) => 0.1 * Math.sin((Math.PI * age) / 2.5) ** 2 * Math.sin(2 * Math.PI * 220 * age),
})

const Logo = Video.view({
  name: "Logo",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 96, fill: "#FFFFFF" })
      .children("corte"),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        yield* Sound.loop(pad, { gain: 0.6 }) // under the whole film
        yield* Film.shot(
          Logo,
          Effect.gen(function* () {
            yield* Effect.sleep("1 second")
            yield* Sound.play(Foley.whoosh({ length: "0.8 seconds" }), { sync: "peak" }) // its peak lands now
            yield* Sound.play(Foley.impact(), { gain: 0.8 })
            yield* Effect.sleep("2 seconds")
          }),
        )
      }),
  }),
)
```

- `sync` picks which point of the sound lands on the current moment: its start (the default), its `"end"`, or a point it names, such as a whoosh's `peak`.
- `offset` shifts it, negative for a sound that leads into a cut.
- `from` and `to` select a section of the source, just as in `Footage.play`. At `rate: 2`, `{ from: "2 seconds", to: "6 seconds" }` plays for two seconds.
- Use `length` instead of `to` to hold the duration in the film steady as the speed changes. The selected section defines `"start"` and `"end"` for sync and envelopes.
- `rate` plays it faster or slower, its pitch following, as a tape's: 2 is twice as fast and an octave up.
- `role` sends it out as another role than its own: a chime that is music in this scene.
- `gain`, `pan`, `fadeIn`, `fadeOut` and `filters` place it in the mix: see [Placing a sound in the mix](#placing-a-sound-in-the-mix).

`Sound.play` returns where the sound was placed: its `start` and `end`, `at(point)` for any named point, and `stop`. Use them to time the picture to the sound: `yield* Film.until(track.at("drop"))` cuts on the drop.

## Sound effects

The **Kit** section of the API reference groups editable recipes. `Foley` synthesizes effects and `Futz` puts them through a device or into a space. Import both from `corte-video/kit`. The [station ID](https://github.com/fedeya/corte/blob/main/examples/kit/Station.ts) plays a chime through a radio and holds the picture until the chime ends.

| Kind | Effects |
|---|---|
| Air | `whoosh`, `riser` |
| Hits | `impact`, `chop`, `clack` |
| Clicks | `click`, `pop`, `snip` |
| Metal | `kaching`, `shing` |
| Tones | `chime`, `sweep` |
| Electric | `zap`, `powerDown` |

Every effect uses `Sound.make`. To change how it sounds, copy the [recipe](https://github.com/fedeya/corte/blob/main/packages/kit/src/foley.ts) and import `Sound` from `corte-video`.

## Making sounds

- `Sound.synth(name, { length, render })` synthesizes a sound in TypeScript. `render(age, noise)` returns the sample at `age` seconds.
- `Sound.make(name, { args }, (args) => options)` makes a family of sounds that differ by their args, like a tick at each pitch. The same args always give the same sound.
- `Sound.generate(name, { length, channels, render })` fills one or two channels once, when the mix or a picture first reads the samples. A silent render can skip synthesis entirely. A `Sound.make` family can return these same options.
- `Sound.fromSamples(name, { sampleRate, channels })` wraps samples you computed, mono or stereo.

Put the work of making a score inside `render`. The arrays start at zero and have the requested length rounded to the nearest sample. The rate defaults to 48 kHz.

```ts
import { Sound } from "corte-video"

export const score = Sound.generate("score", {
  length: "5 seconds",
  role: "music",
  channels: 2,
  render: ([left, right], rate) => {
    for (let i = 0; i < left.length; i++) {
      const t = i / rate
      left[i] = 0.2 * Math.sin(2 * Math.PI * 220 * t) * Math.exp(-t)
      right[i] = 0.2 * Math.sin(2 * Math.PI * 330 * t) * Math.exp(-t)
    }
  },
})
```

For a sound defined one sample at a time, use `Sound.synth`.

```ts
import { Schema } from "effect"
import { Sound } from "corte-video"

/** A thud whose hit point, 15 ms in, is what lines up with an impact on screen. */
export const thud = Sound.synth("thud", {
  length: "0.5 seconds",
  points: { hit: "15 millis" },
  render: (age, noise) => (age < 0.015 ? 0 : (Math.sin(2 * Math.PI * 70 * age) + 0.3 * noise()) * Math.exp(-(age - 0.015) * 11)),
})

/** A tick at any pitch. */
export const tick = Sound.make("tick", { args: { hertz: Schema.Finite } }, ({ hertz }) => ({
  length: "0.08 seconds",
  render: (age) => Math.sin(2 * Math.PI * hertz * age) * Math.exp(-age * 60),
}))
```

corte finds a sound by its name, so make each one once, as a value, rather than inside a loop.

## Sound files

`Assets.sound(name, file, { role, points })` declares a file: a track, a recording, anything FFmpeg reads. Pass it directly to `Sound.play` or `Sound.loop`. The film decodes the file when the timeline first needs its length.

```ts
import { Effect } from "effect"
import { Assets, Film, Sound, Video } from "corte-video"

const Track = Assets.sound("Track", new URL("./track.mp3", import.meta.url), {
  role: "music",
  points: { drop: "12.4 seconds" },
})

const Intro = Video.view({
  name: "Intro",
  view: (h) => h.group.style({ fill: "#141222" }),
})
const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 96, fill: "#FFFFFF" })
      .children("DROP"),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        const track = yield* Sound.play(Track, { gain: 0.5 })
        yield* Film.shot(Intro, Film.until(track.at("drop"))) // cut on the drop
        yield* Film.shot(Title, Effect.sleep("4 seconds"))
      }),
  }),
)
```

For a video's own sound, use `Footage.play` instead, which keeps the picture and the sound together (see [Drawing](/docs/drawing)).

## The mix

Every sound has a **role**: `dialogue`, `music`, `effects` (the default) or `ambience`. Each role keeps its level when another plays. The mix sums each role, then sums the roles on the **master**, which holds the film's peaks under -1.5 dB.

Before its role, a sound can go `through` a **group**, made with `Mix.group(name, { role, gain, pan, filters })`: what goes through it is summed, through its filters, gain and pan, and goes out as the group's role, whatever its own. One reverb on a group puts the choir and the organ in the same church; a group of role `"dialogue"` makes what goes through it dialogue. A voice is a strip too: `Speech.Voice<Self>()(key, { gain, pan, filters, through })` sums its lines and sets them in the mix, so a narrator is quieter, to the left or on the radio in every line, and a line can go `through` another dialogue group than its voice's. A strip's own gain, pan and filters are numbers; the changes below move them. A group's and a voice's sum is two channels, as a role's, so its pan goes by the stereo law: a sound of one channel panned all the way on its own is 3 dB quieter than the same sound panned all the way by its group.

```ts
import { Effect } from "effect"
import { Film, Mix, Sound, Speech, Video } from "corte-video"
import { Foley } from "corte-video/kit"

const Church = Mix.group("Church", { role: "music", filters: [Mix.reverb({ tail: "3 seconds", wet: 0.5 })] })
const Radio = Mix.group("Radio", { role: "dialogue", filters: [Mix.highpass(500), Mix.lowpass(3000)] })

class Pilot extends Speech.Voice<Pilot>()("film/Pilot", { through: Radio, pan: -0.3 }) {}

const Black = Video.view({ name: "Black", view: (h) => h.group() })

export const timeline = Film.shot(
  Black,
  Effect.gen(function* () {
    // The bells and the chime ring in the same church, as music.
    yield* Sound.play(Foley.chime(), { through: Church })
    yield* Sound.play(Foley.chime({ notes: [48, 55] }), { through: Church, gain: 0.6 })
    yield* Pilot.say("Tower, we have the church in sight.")
    // Cut the ringing bells and their reverb when the pilot finishes.
    yield* Mix.stop(Church)
    yield* Effect.sleep("1 second")
  }),
)
```

Use `yield* Mix.stop(Church)` to end everything already playing through that group in this cut. It cuts loops, placement fades and echoes through the group, even if the original note has ended. The group's next note plays normally, including a play written just after the stop at the same instant. Sounds scheduled to start later still play. If a score keeps adding notes, interrupt the fiber that schedules them when the section ends.

A stop wakes playback waits. A line ends with the usual caption linger. A video keeps its picture placement even though its sound ends. Effects further down the mix on the role or master keep their own tails.

The timeline changes a role, a group, a voice or the master while it plays, as a fader's automation does. `Mix.fade(target, { to })` sets a gain, `Mix.pan(target, { to })` a place left to right, and `Mix.insert(target, filters)` puts filters on it. Each lasts as long as the effect you pipe into it:

```ts
import { Effect } from "effect"
import { Film, Mix, Speech, Video } from "corte-video"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const Title = Video.view({
  name: "Title",
  view: (h) =>
    h.label
      .geometry({ align: "center" })
      .style({ fontSize: 72, fill: "#FFFFFF" })
      .children("Una pelota"),
})

export const timeline = Film.shot(
  Title,
  // The effects quieter while the line is said, and back after it.
  Narrator.say("A ball, on the beat.").pipe(Mix.fade("effects", { to: 0.4, over: "0.2 seconds", release: "0.3 seconds" })),
)
```

A change gets to what it sets `over` a length of time, eased by `easing`, from what's heard as it starts, and goes back over `release` when it ends, `"1 second"` or `{ over: "1 second", easing: Easing.easeIn }`; at once without them. What it sets is a value, not a share of what's in force: a dip to 0.4 under a line is 0.4 whatever the scene set the music to. The latest change still lasting wins: a fade inside a scene's fade is heard while it lasts, then the scene's again. A change that ends as another starts hands over to it, so two in a row make a ramp up and down. Inserts don't replace each other: each comes off when it ends, and what went into it rings on, as a reverb's tail does.

A fade to zero silences playback while it lasts. When the mute lifts abruptly, `corte timeline` warns which placements could return and for how long, including possible effects tails. A gradual `release` brings them back intentionally. To end the sound at a cue, stop the group there.

`Mix.fadeScoped`, `Mix.panScoped` and `Mix.insertScoped` last until the Scope they're made in closes, or until you yield their `stop`. One made in a shot ends at its cut. To end one in a later shot, make it in a Scope that shot closes:

```ts
import { Effect, Exit, Scope } from "effect"
import { Film, Mix, Video } from "corte-video"

const Black = Video.view({ name: "Black", view: (h) => h.group() })

// The music drops out halfway through the first shot and comes back a second into the second.
export const dropOut = Effect.gen(function* () {
  const silence = yield* Scope.fork(yield* Effect.scope)
  yield* Film.shot(
    Black,
    Effect.gen(function* () {
      yield* Effect.sleep("2 seconds")
      yield* Mix.fadeScoped("music", { to: 0, over: "1 second", release: "2 seconds" }).pipe(Scope.provide(silence))
      yield* Effect.sleep("2 seconds")
    }),
  )
  yield* Film.shot(
    Black,
    Effect.gen(function* () {
      yield* Effect.sleep("1 second")
      yield* Scope.close(silence, Exit.void)
      yield* Effect.sleep("2 seconds")
    }),
  )
})
```

A group or a voice is changed as a role is, `Mix.fade(Church, { to: 0 })` or `Narrator.say("…").pipe(Mix.insert(Pilot, Futz.radio()))`, and returns to its own gain and pan, not to 1 and the middle. `"master"` changes every role, the dialogue too: `yield* Mix.insertScoped("master", Mix.lowShelf({ frequency: 120, gain: 2 }))` warms the whole film. An insert on a role filters the role's sum, not each sound, so `Mix.insert("music", Mix.compress(0.5))` compresses the music as one. Inside `Film.nest`, a change acts on the nest's own strips, its groups, voices and roles, in its time, wherever the film plays it; each role of a nest goes out through its clip summed, so a filter on `Footage.play(nest, { filters })` takes the nest's music as one too; an insert on the nest's master takes in all its roles together, as the film's does; and its roles stay apart for the film's. A nest played from partway is mixed from its start, so an echo or a reverb rings on into the clip with what came before it. Inside a nest, its groups and voices are the nest's too: a change made in the film to a voice doesn't reach the lines it says in a nest, so make it inside the nest. A change that changes nothing, around an effect that takes no time, to the value already in force, or on a group or a voice nothing goes through while it lasts, is a warning in `corte timeline`, which lists every change with the frames it lasts.

### Placing a sound in the mix

Where a sound, a clip of footage or a line sits in the mix is said where it's placed, with the same options on `Sound.play`, `Sound.loop`, `Footage.play` and `say`:

- `gain`: how loud, 1 as it is and 0 for none.
- `pan`: from -1, the left, to 1, the right; the middle by default.
- `fadeIn` and `fadeOut`: how long it takes to come in from silence and go back to it, `"0.5 seconds"`, or `{ over: "2 seconds", easing: Easing.easeOut }`. A sound stopped before its end, or a loop whose Scope closes, fades out from there, ringing past the stop. A fade out ends by the film's end at the latest, so a score that plays to the end is heard fading.

`gain` and `pan` can move: give points `[at, value]` or `[at, value, easing]` instead of a number, counted from where the sound starts, as an animation's keyframes are. Before the first point the value is the first's, and after the last it stays at the last's. A gain moves in decibels, so a fade sounds even.

A point's `at` is a Duration, `"1 second"`, or a point by name: a sound's `"start"`, its `"end"` and the points it names, as a whoosh's `"peak"`; a line's or a clip's `"start"` and `"end"`. A point by name stays on the sound when it's revised: a longer whoosh, another `rate`, a line's new take. Durations are words, since a bare number would be milliseconds.

```ts
import { Effect } from "effect"
import { Easing, Film, Sound, Video } from "corte-video"
import { Foley } from "corte-video/kit"

const Road = Video.view({ name: "Road", view: (h) => h.group() })

export const timeline = Film.shot(
  Road,
  Effect.gen(function* () {
    // A car going by: in from the left, loudest at its peak, out to the right by its end.
    yield* Sound.play(Foley.whoosh({ length: "2 seconds" }), {
      pan: [["start", -1], ["end", 1, Easing.easeInOut]],
      gain: [["start", 0.3], ["peak", 1], ["end", 0.3]],
    })
    yield* Effect.sleep("2 seconds")
  }),
)
```

A clip of a nest plays the nest's own mix. The nest is mixed once, alone, in its own time, as a film is: its groups, voices, fades and master's inserts are its own. Its mix comes out a stem for each role, and each clip plays those stems as a clip of footage plays a video's sound, through its own `gain`, `pan`, fades and `filters`: a whole scene turned down, moved to one side, or played twice as fast, its echoes with it. The film's changes to a role take the nest's stem of that role with the film's own sounds.

### Let one sound turn down another

To duck the music under speech, put a compressor on the music and let it listen to dialogue. For a pulsing bass, use the kick as the trigger even if both instruments share the music role.

```ts
import { Mix } from "corte-video"
import { Futz } from "corte-video/kit"

export const underVoice = Mix.insert("music", Mix.compress({ sidechain: "dialogue" }))

const Kick = Mix.group("Kick", { role: "music" })
const Bass = Mix.group("Bass", { role: "music" })
export const pump = Mix.insert(Bass, Mix.compress({
  sidechain: Kick, threshold: -30, ratio: 5, release: "250 millis",
}))

export const underDialogue = Futz.underDialogue()
```

Apply one to a scene with `scene.pipe(underVoice)` or wrap the whole timeline. Include time for the release. To restore the previous automatic mix, use `timeline().pipe(Futz.underDialogue())`. This recipe puts the same compressor on music and ambience. It takes the same controls, for example `Futz.underDialogue({ release: "400 millis" })`.

A **sidechain** can be a role, a group or a voice. It controls the volume without adding its sound to the target. The compressor measures both channels together after the source's filters, gain and pan, before the next strip. It bypasses other sidechains in the same cut when measuring, so two strips can listen to each other without feedback. Use it with `Mix.insert` or `Mix.insertScoped` on a strip. The master can receive a compressor but cannot trigger one.

By default the compressor reacts around −22.5 dB (`threshold`) with a 9 dB soft transition (`knee`). Above that transition, each 3 dB rise in the trigger (`ratio: 3`) turns the target down another 2 dB. These three controls take envelopes from the start of the insert. The level falls with an `attack` of 8 milliseconds and recovers with a `release` of 150 milliseconds. There is no makeup gain.

### Filters

A sound or a line can go through `filters` before it's mixed, in order, like inserts on a channel strip. `Mix` has the building blocks:

| Filter | Does |
|---|---|
| `Mix.highpass(hz)`, `Mix.lowpass(hz)` | Cut below or above a frequency |
| `Mix.eq({ frequency, gain, width })` | Raise or lower a band |
| `Mix.lowShelf({ frequency, gain })`, `Mix.highShelf({ frequency, gain })` | Raise or lower everything below or above a frequency |
| `Mix.compress(amount)`, `Mix.limit(ceiling)`, `Mix.loudness(lufs)` | Even out the level, hold its peaks under a ceiling in dB, or bring it to a loudness |
| `Mix.gate({ threshold, release })` | Silence it while it's quieter than a level in dB |
| `Mix.drive(amount)`, `Mix.crush({ bits, sampleRate })` | Distort, or make it grainy |
| `Mix.echo({ delay, decay, spread })`, `Mix.reverb({ tail, wet })` | Repeat it, left and right in turn with `spread`, or ring it in a space |
| `Mix.chorus({ depth, frequency, wet })`, `Mix.phaser({ depth, frequency })` | Double it with swaying copies, or sweep notches through it |
| `Mix.width(amount)` | Narrow two channels, 0 to one, or widen them, up to 2 |
| `Mix.pitch(semitones)`, `Mix.tremolo({ frequency, depth })` | Shift it, or make it waver |

Every number a filter takes, besides a length of time and a loudness, can move as a gain does: an envelope of points from where the sound starts, at its own points by name. A frequency moves by octaves, so a sweep climbs evenly; a value in decibels, an amount or a depth in a straight line. Lengths of time are words, as `"2 seconds"`. A `wet` is how much of what's heard is the effect, at equal power. A sound's own `fadeIn` and `fadeOut` come before its filters, so a `loudness` measures them and a reverb rings past them; its `gain` comes after, and a role's changes after its sum. A nest played faster plays its sounds' filters faster too: their points, lengths and frequencies of times a second.

`Futz` is a catalog of ready-made chains: devices (`telephone`, `radio`, `megaphone`, `walkieTalkie`, `stadium`), spaces (`room`, `hall`, `cathedral`, `cave`, `nextRoom`, `underwater`) and characters (`monster`, `chipmunk`, `robot`, `ghost`). Chains combine: `[...Futz.telephone(), ...Futz.hall()]`.

```ts
import { Effect } from "effect"
import { Easing, Mix, Sound, Speech } from "corte-video"
import { Foley, Futz } from "corte-video/kit"

class Arcade extends Speech.Voice<Arcade>()("film/Arcade", { speaker: "ARCADE" }) {}

export const cue = Effect.gen(function* () {
  yield* Arcade.say("Player one. Ready!", { filters: Futz.megaphone() })
  yield* Sound.play(Foley.impact(), { filters: [Mix.lowpass(900)] })
  // Muffled behind a door that opens at the whoosh's peak.
  yield* Sound.play(Foley.whoosh({ length: "2 seconds" }), {
    filters: [
      Mix.lowpass([
        ["start", 400],
        ["peak", 12_000, Easing.easeIn],
      ]),
    ],
  })
})
```

## Voices

A voice is a role in the film, declared as a class, the way an Effect service is. The timeline says lines with it, and a Layer casts it: with a speech model that runs on your machine, an engine of your own, or a fake in a test.

```ts
import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"

class Director extends Speech.Voice<Director>()("film/Director", { speaker: "DIRECTOR" }) {}
class Narrator extends Speech.Voice<Narrator>()("film/Narrator", { acts: ["speed"] }) {}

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
        yield* Narrator.say("That's a wrap.", { speed: 0.95 })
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

- `say` waits until the line is said, so the shot lasts as long as the take, however long it turns out. With `wait: false` it goes on at once.
- `say` returns the line's `start` and `end`, which a shot can pass to its view, `stop` to cut it short, and `ended` to wait for wherever it actually ends.
- Declare `acts: ["speed"]` to ask the engine for a different pace on each `say` or `take`. The line overrides the cast's default speed. A role that asks for speed needs a compatible cast, such as Kokoro, Kitten, Supertonic, ElevenLabs v3, Flash or Multilingual v2. For saved options use `Speech.Voice.SayOptions<"speed">` or `Speech.Voice.TakeOptions<"speed">`.
- `caption` changes what the viewer reads. `gain`, `pan`, `fadeIn`, `fadeOut` and `filters` place the line in the mix.
- A voice's class takes its own `gain`, `pan`, `filters` and the dialogue group it goes `through`, for every line it says (see [The mix](#the-mix)).
- A voice that isn't cast is a compile error at `Film.entry`, naming the voice.

Each take is cached by its text, voice, speed, intensity and direction, so a line is synthesized once until you change it.

### Speech models

The models download once, like Playwright's browsers, never in the middle of a render:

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
| `chatterbox` | 19 languages, Spanish among them; acts a line | `default`, one copied from a recording, or a designed one it copies | 1.6 GB | MIT |
| `qwen3-tts` | 10 languages, Spanish among them; each line directed in words | one designed from a description | 2.2 GB | Apache-2.0 |

All five run on the CPU and say a line the same way every time. The first three are faster than real time; Chatterbox and Qwen3-TTS are slower, two to five seconds for each second they say, and keep their own pace, so their lines take no `speed`. They read text through `@huggingface/tokenizers`: `bun add onnxruntime-node @huggingface/tokenizers`. Supertonic's license asks you to disclose that the voice is machine-generated and not to impersonate anyone without consent.

### A voice designed from a description

A character's voice can be described instead of picked from a list, as a casting director describes the actor a role needs. `Speech.designed` makes that voice, and two models say it:

- `qwen3-tts` makes it anew for each line, so each line can take a `direction`: how it's said, in words.
- `chatterbox` copies it from a recording `qwen3-tts` makes of it once: every line is exactly the same voice, acted only by its `intensity`. Both models need to be installed.

```ts
import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"

const captain = Speech.designed("An old pirate captain with a deep, gravelly, raspy voice, slightly drunk and theatrical.")

class Captain extends Speech.Voice<Captain>()("film/Captain", { speaker: "CAPTAIN", acts: ["direction"] }) {}
class Parrot extends Speech.Voice<Parrot>()("film/Parrot", { speaker: "PARROT", acts: ["intensity"] }) {}

const Deck = Video.view({ name: "Deck", view: (h) => h.group() })

export const timeline = Film.shot(
  Deck,
  Effect.gen(function* () {
    yield* Captain.say("Bienvenidos a bordo, marineros de agua dulce.")
    yield* Captain.say("No hagas ruido, que nos van a escuchar.", { direction: "Whispering, terrified." })
    yield* Parrot.say("¡Nos van a escuchar!", { intensity: 1.6 })
  }),
)

export const cast = [
  Captain.toLayer(Speech.model("qwen3-tts", { voice: captain, language: "es" })),
  // The parrot repeats the captain in the captain's own voice.
  Parrot.toLayer(Speech.model("chatterbox", { voice: captain, language: "es" })),
] as const
```

Describe age, timbre, accent and manner, in English: Qwen3-TTS was taught to read descriptions in English and Chinese, and says the lines in the cast's `language` whatever the description's. `Speech.designed("…", { audition: 2 })` is another voice for the same description, as a casting call hears several actors: change it to hear another, and keep the one you like. Changing the description or the audition says every line again; a line's `direction` changes only that line. Qwen3-TTS makes the voice anew for each line, so a voice that has to stay exactly the same across a long film, or a line that changes it a lot, such as a scream, is steadier copied by Chatterbox.

For another engine, such as a cloud service, pass `toLayer` your own `{ language, speak }`: `speak` returns one WAV per line. `Speech.wav({ sampleRate, channels })` encodes samples as a WAV. The film takes the silence around every take off, whatever said it, so a line starts when it's said and its caption lasts as long as it's heard: it keeps 30 ms before a take's first sound above -40 dBFS and 150 ms after its last. An engine whose takes were recorded or made by hand sets `trim: false` beside its `speak`, and each plays whole, the breath before a word and the pause after it included; the line and its caption last as long as the whole take. corte asks an engine of your own for its lines every time it lays the film out, unless you give it an id with `Speech.cached`: then its takes are kept in corte's cache as a model's are, and a render doesn't pay a service again for lines it already said.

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

If the studio fails, `Film.UnsaidError` names the voice and the lines it was asked to say. Its `cause` holds the studio's original error. Use `error.message` for the full explanation, or narrow `error.cause` before reading it. For example, `Schema.is(Speech.SpeechError)(error.cause)` identifies a failure from a built-in provider or the take cache. A custom transcriber passed to `Movie.listen` can also require its own services and returns its errors directly.

A take is kept by the id, the line's text, its speed, its intensity and its direction. corte can't see inside the engine, so change the id when it would say a line differently: another voice, another model, other settings.

### ElevenLabs

`ElevenLabs.voice` casts a voice with one of ElevenLabs' voices, by its id in your ElevenLabs voices. It acts an intensity, from steady at 0, through the voice's own at 1, to loose and stylized at 2; with `eleven_v3` or `eleven_v4` it takes a line's `direction` too, which it sends as an audio tag before the line. It keeps each take as `Speech.cached` does:

```ts
import { ElevenLabs, Speech } from "corte-video"

class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}

export const cast = Villain.toLayer(ElevenLabs.voice("your-voice-id", { model: "eleven_v3", language: "es" }))
```

A line that isn't kept yet is said with the key in `ELEVENLABS_API_KEY`; a film whose takes are all kept renders without one. `model` is `eleven_multilingual_v2` unless set; `eleven_v3`, `eleven_v4` and `eleven_v4_turbo` act the most and read a line's `direction`, `Villain.say("Run.", { direction: "whispers" })`, as the audio tag `[whispers]`. A voice whose lines are directed is cast only with one of them: another model doesn't compile. Its free plan is for non-commercial work that credits elevenlabs.io, and its use policy forbids copying a voice without consent.

### A voice that acts

Some engines act a line: they can say it flat, or shout it. A voice whose lines ask for that says so in its class, with `acts: ["intensity"]`. Its lines then take an `intensity`, from 0, flat, through 1, the voice's own way, to 2, the most it gives, and only a cast that acts an intensity can play it. Cast it with one that can't and it doesn't compile: the error names what's missing, `"this cast cannot act": "intensity"`, at the line that casts it.

Others take a direction, how a line is said in words, as a director gives an actor a line reading: `{ direction: "sarcastic, dragging each word" }`. A voice whose lines take one says `acts: ["direction"]`, and is cast only with what reads one: `qwen3-tts`, ElevenLabs' v3 and v4, or an engine of your own that lists it in its `acts`. Its caption is still the line's words.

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

Remove `speed` from Chatterbox, Qwen3-TTS and ElevenLabs v4 or v4 Turbo casts and their lines, even if it was `1`. To change the pace of the recording, use `take.speed` as shown below. When choosing between casts, keep the exact controls on each implementation. The role can request only the controls all choices support. Narrow the model name before setting synthesis speed if some choices lack it.

Chatterbox acts an intensity. Its cast can set one for every line, and a line's own wins. It speaks in its own voice, or in one it copies from a few seconds of a recording, a WAV named by its file URL:

```ts
import { Speech } from "corte-video"

class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}

export const cast = Villain.toLayer(
  Speech.model("chatterbox", { language: "es", voice: new URL("./villain.wav", import.meta.url), intensity: 1.2 }),
)
```

Copy only a voice you have the right to use. A voice that asks for nothing, as every voice above, takes any cast. Each take is cached by its intensity too, and by the recording's bytes: record it again and its lines are said again.

### A line that ends on a mark

Use `yield* Narrator.say("Cut.", { end: hit })` to land the last sound on a mark. The line starts early enough to finish there at its own pace. If it would have to start before now, the error tells you how much earlier to start.

When the film can choose the mark, prepare a take first. It takes no film time and creates no caption until you play it. For a line that lasts exactly one bar, the first downbeat it can reach is the end of that bar.

```ts
import { Effect } from "effect"
import { Film, Moment, Speech, Tempo, Video } from "corte-video"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const Card = Video.view({ name: "Card", view: (h) => h.group() })

export const card = Film.shot(
  Card,
  Effect.gen(function* () {
    const take = yield* Narrator.take("And then everything changed.")
    const earliest = Moment.add(yield* Film.now, take.spokenLength)
    const downbeat = yield* Tempo.atOrAfter("bar", earliest)
    yield* take.say({ end: downbeat.at })

    // The reply must fit in the next bar and can finish early.
    const reply = yield* Narrator.take("Cut.")
    const now = yield* Film.now
    const next = yield* Tempo.after("bar", now)
    const fitted = yield* reply.fit(Moment.distance(now, next.at))
    yield* fitted.say()

    // Replay that same recording 10% faster with its own mix and caption.
    const faster = yield* reply.speed(1.1)
    yield* faster.say({ pan: 0.5, caption: false })
  }),
)
```

- `take.spokenLength` measures through the last sound, the room needed for `end`. `take.length` includes trailing quiet, the time `take.say()` waits without a mark. A wholly quiet recording counts in full either way.
- `Tempo.atOrAfter` includes an exact match. `Tempo.after` always chooses a later line. Like `Tempo.next`, it treats a grid line within one microsecond as reached. Use `Tempo.atOrAfter` for an exact lower bound. Both read beats or bars without waiting, using the tempo changes made so far. `Tempo.next` waits and follows later changes too.
- `take.fit("2 seconds")` returns the same take if it fits. The argument is a maximum. It removes excess trailing quiet first, even with `trim: false`, and only then speeds up the speech. The recording keeps its pitch. The result can start now or land on an `end` mark.
- `take.speed(1.1)` changes playback of the recording. A `speed` option on the voice asks the engine for a different performance. Playback works with every engine, including Chatterbox and Qwen3-TTS. Adjustments compose from the original, with a combined speed from 0.8× to 1.25×. Outside that range the edit fails with `Film.InvalidValueError`.
- `say` returns the line's `start` and `end`. With `wait: false` it returns at once, so two voices can land on one mark. `corte timeline` shows where each line starts and ends and its playback speed when adjusted.

### Saying a word right

A voice says some words wrong: a brand it has never seen, an acronym, an English word in a Spanish line. Write how each is said once, in the film's lexicon, by language, and every voice of that language says it so, whatever engine casts it. A word is said by an `alias`, other letters the voice reads instead, or by its `ipa`, its phonemes in the International Phonetic Alphabet, for the engines that read phonemes: Kokoro and Kitten.

```ts
import { Effect } from "effect"
import { Film, Speech, Video } from "corte-video"

class Narrador extends Speech.Voice<Narrador>()("film/Narrador") {}
class Host extends Speech.Voice<Host>()("film/Host") {}

const Stage = Video.view({ name: "Stage", view: (h) => h.group() })

export const timeline = Film.shot(
  Stage,
  Effect.gen(function* () {
    yield* Narrador.say("El sweep pasa cada noche y limpia el shadow.")
    yield* Host.say("Welcome to Portcullis.")
    // One occurrence, said its own way: it wins over the lexicons.
    yield* Narrador.say(["Todo corre en ", Speech.word("AWS", { alias: "A W S" }), "."])
  }),
)

export const cast = [
  Speech.lexicon({
    es: { sweep: { alias: "suíp" }, shadow: { alias: "chádou" } },
    en: { Portcullis: { ipa: "pɔːtˈkʌlɪs" } },
  }),
  Narrador.toLayer(Speech.model("supertonic-3", { voice: "M2", language: "es" })),
  Host.toLayer(Speech.model("kokoro", { voice: "am_michael" })),
] as const
```

- A line uses its cast's BCP 47 language tag. A `"pt-BR"` cast inherits each missing entry from `pt`. Entries for `"en-GB"` and `"en-US"` can differ. Tags are case insensitive, and duplicate tags fail. A regional dictionary does not add languages to a model. A word matches whole and as written: `AWS` isn't `aws`, and `shadow` isn't `shadows`. An entry may be several words, `"pull request"`.
- The caption keeps the words as written, and `corte listen` compares the transcript with those words. `corte timeline` and its JSON `pronounced` entries show the input selected for each word. When a word has both forms, a cast with `reads: ["ipa"]` selects IPA and a text cast selects the alias. Only listening can check how it sounded.
- A take is kept by what's said, so changing an entry says again the lines it's in.
- An alias is often only right for one engine: "chádou" is how Supertonic says shadow, but Qwen3-TTS reads it another way. A respelling only one engine needs goes in its cast, `Speech.model("supertonic-3", { …, lexicon: { shadow: { alias: "chádou" } } })`, and wins over the film's; `ElevenLabs.voice` takes one too. Use this for two models whose language is fixed to `en`.
- A word with only an `ipa`, said by an engine that reads text, fails the layout and says to give it an `alias` too. An IPA symbol Kokoro or Kitten has no phoneme for fails the take, naming it: write it with the symbols espeak-ng writes, as `pˈɔːɹtkʌlɪs`.
- An engine of your own gets the line's `text` with each alias in place, and its `parts`, with each pronounced word as a `Speech.Word`: its written form, its alias and its IPA. One that reads phonemes says `reads: ["ipa"]` beside its `speak`.

## A picture that follows the sound

A visualizer, a ring that swells with the bass, a mouth that opens with a voice: the picture can read the sound the film plays. `Mix.listen` in the timeline says what to listen to, and returns a `Mix.Listening` for the shot's props. The view reads it from the cut:

```ts
import { Effect, Option, Schema } from "effect"
import { Cut, Film, Mix, Sound, Video } from "corte-video"

const Drums = Mix.group("Drums", { role: "music" })
const kick = Sound.synth("kick", {
  length: "0.3 seconds",
  role: "music",
  render: (age) =>
    0.9 * Math.sin(2 * Math.PI * (50 * age + (4 * (1 - Math.exp(-age * 30))))) * Math.exp(-age * 14),
})
const hat = Sound.synth("hat", {
  length: "0.05 seconds",
  role: "music",
  render: (age, noise) => 0.3 * noise() * Math.exp(-age * 80),
})

const Pulse = Video.view({
  name: "Pulse",
  props: Schema.Struct({ bass: Mix.Listening, music: Mix.Listening }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const { bass, music } = h.props
    const now = h.reads.time
    // How loud the lows are in this frame, from 0 at their quiet to 1 at their loud, as a radius.
    const swell = Option.getOrElse(Cut.level(h.reads.cut, bass, now.at, { relative: true }), () => 0)
    const r = 80 + 160 * swell
    // White for a tenth of a second from each kick.
    const flash = Option.exists(Cut.onset(h.reads.cut, bass, now.at), (on) =>
      Video.within(now, { start: on.from, length: "0.1 seconds" }),
    )
    // The music's spectrum in 16 bars, low first, each from 0 to 1.
    const bands = Option.getOrElse(
      Cut.spectrum(h.reads.cut, music, now.at, { bands: 16, relative: true }),
      () => [],
    )
    return h.group
      .overlap({ align: "center" })
      .geometry({ width: "fill", height: "fill" })
      .style({ fill: "#111111" })
      .children(
        h.ellipse
          .geometry({ width: 2 * r, height: 2 * r })
          .style(flash ? { fill: "#FFFFFF" } : { stroke: { width: 8, paint: "#FFFFFF" } }),
        h.group
          .row({ gap: 6, align: "end" })
          .geometry({ height: 200, align: { x: "center", y: "end" } })
          .children(
            ...bands.map((band) =>
              h.rect
                .geometry({ width: 20, height: 2 + 198 * band })
                .style({ fill: "#99EEFF" }),
            ),
          ),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Film.shot(
        Pulse,
        Effect.gen(function* () {
          const bass = yield* Mix.listen(Drums, { hz: { from: 30, to: 150 } }) // the low end of the drums
          const music = yield* Mix.listen("music")
          for (let beat = 0; beat < 8; beat++) {
            if (beat % 2 === 0) yield* Sound.play(kick, { through: Drums })
            yield* Effect.sleep("0.25 seconds")
            yield* Sound.play(hat, { through: Drums })
            yield* Effect.sleep("0.25 seconds")
          }
          return { bass, music }
        }),
      ),
  }),
)
```

`Mix.listen` accepts the same targets as `Mix.fade`, `Mix.pan` and `Mix.insert`. You can listen before any sound starts.

- `"master"` hears the whole soundtrack after master changes and limiting, before the render adjusts loudness.
- A role like `"music"` hears every sound of that role.
- A group like `Drums` hears the sounds routed through it together. Adding a bass line elsewhere in `"music"` leaves the drum meter alone.
- A voice class like `Narrator` hears every line it says.

You can also pass the placement returned by `Sound.play`, `Sound.loop` or `Footage.play` to hear just that sound or clip. Listen to a nested group's sounds inside its nest. The parent hears the nest through the placed clip, roles or master.

Every selection except the master plays as if isolated, including its filters, fades, voice and group processing and role changes, before master processing. A sidechain still hears its trigger outside the selection. Listening to music alone lets you measure the dip without hearing the voice. Use `hz` to select a frequency range.

What a view reads, each an `Option`, none for a listening the cut doesn't have:

- `Cut.level(cut, listening, at, { relative })`: how loud it is in the moment's frame. With `relative: true`, from 0 at its quiet to 1 at its loud, the 10th and 90th percentile of the frames it's heard in: the picture doesn't change when the mix is turned up or down. Without it, in dBFS: a full-scale sine reads 0 and silence -120.
- `Cut.spectrum(cut, listening, at, { bands, relative })`: 1 to 64 bands spaced evenly in pitch, low first, each in dBFS, their power adding up to the level, or from 0 to 1 on the level's range with `relative`.
- `Cut.waveform(cut, listening, at, { over, points })`: the `over` that ends with the moment's frame, in `points` slices of `{ min, max }` from -1 to 1, oldest first.
- `Cut.onset(cut, listening, at)`: the last hit and the next, `{ from, to }`, as `Cut.beat` reads a beat. After the last hit there is no `to`.

In the timeline, `yield* track.onsets({ hz })` gives where a placement's own hits fall, `hz` as the film plays it, to cut on them with `Film.until`.

The film analyses only what it listens to, once, when it's prepared. A frame drawn alone reads the same numbers as the render. `corte listen` gives each listening's quiet and loud, what `relative` reads as 0 and 1, so a view that reads dBFS can choose its `Animation.interpolate` from numbers.

## Captions

Every line is captioned with its text, its `caption` if it has one, or nothing with `caption: false`. A caption shows while its line is heard, plus a `linger` (a quarter second by default), and never overlaps the next. `\n` in a caption starts a new line, so a line can carry its translation under it.

A voice's `speaker` names who says its lines. `Captions.box` shows it before the text, WebVTT tags it (`<v DIRECTOR>`) and SRT prefixes it (`DIRECTOR: Cut!`).

To burn captions into the picture, set `captions: { view: Captions.box() }`. It wraps each line on a rounded box near the bottom. For your own style, pass a view that takes the cue as its props.

```ts
import { Animation, Captions, Film, Speech, Video } from "corte-video"

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}

const Caption = Video.view({
  name: "Caption",
  props: Captions.Cue,
  reads: { time: Video.Time },
  view: (h) => {
    const caption = h.props
    return h.group
      .overlap({ padding: 40, align: { x: "center", y: "end" } })
      .style({ opacity: Animation.progress(h.reads.time, { length: "0.2 seconds" }) })
      .children(
        h.group
          .overlap({ padding: { x: 20, y: 14 } })
          .style({ fill: "#0E0C18", radius: 14 })
          .children(h.label.style({ fontSize: 36, fill: "#FFFAED" }).children(caption.text)),
      )
  },
})

const Stage = Video.view({
  name: "Stage",
  view: (h) => h.group.style({ fill: "#22203A" }),
})

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () => Film.shot(Stage, Narrator.say("Every line gets a caption.")),
  captions: { linger: "0.4 seconds", view: Caption },
}).pipe(Film.provide(Narrator.toLayer(Speech.model("kokoro", { voice: "af_heart" }))), Film.entry)
```

The view gets the same cue that goes into the subtitle file, including its `text` and optional `speaker`. Its `Video.Time` starts at zero for each cue. `now.age` and `now.remaining` count seconds, including the linger. For a fade out, use `1 - Animation.progress(now, { last: "0.2 seconds" })`.

The caption stays above the picture through transitions. `now.at` is still the moment in the whole film, so `Cut.at(h.reads.cut, now.at)` tells you which shot is underneath. To reuse a component with different props, call it inside the view, for example `Title(h, { props: { title: h.props.text, size: 44 } })`.

To export captions as a file to upload next to the video:

```sh
corte captions Trailer.ts --output trailer.srt   # or .vtt
```

## Listening to a mix

You can't hear whether a line is buried under the music by looking at a frame. `corte listen` measures it from the mix:

```sh
corte listen Trailer.ts
```

```
-16.4 LUFS · true peak -1.6 dBTP · platforms play at about -14

Voices, in dB over everything else, and what was heard
[67, 144)       +20.3 dB  ✓  NARRATOR: The pampas of Argentina.
[1579, 1661)     -4.0 dB  ✗  NARRATOR: Spot is now seeing in one bit.  → "Spock is now seeing help in one bit."

Warnings
frame 1579       52.6s  NARRATOR ("Spot is now seeing in one bit.") is 4.0 dB below the rest of the mix and may be hard to make out
```

It reports:

- how many dB each line stands over what plays under it. Under 6 dB may be hard to follow; narration usually sits 10 or more over music;
- the mix's loudness in LUFS, which most platforms normalize to -14. With `--loudness -14`, as `corte render` takes it, it listens to the mix as that delivers it, and warns if the limiter keeps it short;
- its true peak, which should stay under -1 dBTP.

With a speech recognizer installed, it also transcribes each line from the finished mix and compares it with what the voice was asked to say:

```sh
corte install hearing      # Whisper small, 250 MB, MIT
```

For a film that listens with `Mix.listen`, it lists each listening too: how loud it runs where it's heard, from its quiet to its loud (the 10th and 90th percentile, in dBFS), and the frames of its onsets:

```
What the film listens to, in dBFS (its quiet and loud where it's heard: 10th and 90th percentile), and its onsets' frames
group Drums 30–150 Hz    -97.8 to -8.4 dB   onsets 0 30 60 90
music                    -29.4 to -7.2 dB   onsets 0 7 22 30 37 52 60 67 82 90 97 112
```

`Movie.listen` and `corte listen Film.ts --json` report dialogue in `lines` and music, effects and ambience in `sounds`. Each playback has its own `balance`. If two speakers overlap, each one counts against the other. A loud speaker can stand well above the music while drowning out a quieter one.

- `Measured` gives the playback's `level` and the `rest` in LUFS. Their difference is the `margin` in dB. A positive margin means the playback is louder. The mixer keeps the gains that sidechain compression, delivery and limiting applied to the full mix.
- `Shared` names the `stage` where an effect processed several playbacks together. There is no individual margin to judge there.
- `Silent` means the finished mix is silent in that interval. Recognition skips it.
- `BelowGate` means the mix contains sound but this playback never cleared −70 LUFS.

The meter compares the same 400 ms blocks on both sides, starting every 100 ms. A shorter playback gets one block. Only blocks above the gate and within 15 LU of the playback's loudest block count. The measurement ends with the selected source interval, so a reverb tail after the sound ends can still be part of the background for another sound.

For the combined dialogue measurement, read `line.dialogue.voice`, `line.dialogue.under` and `line.dialogue.margin`. These used to be fields directly on the line. They compare all voices together with the background before shared master inserts and limiting.

On each playback, `window` gives the exact start and exclusive end within the selection. Add `selectionStart` to `startFrame` to locate it in the whole film. `playback.through` traces the enclosing nests from the outside in, and `playback.index` locates the line or sound in that cut. These indices start at zero and belong to this edit.

`recognition` distinguishes a silent mix (`silent`), a run without a recognizer (`unrequested`), a recognizer that returned no words (`noWords`) and a transcript (`recognized`). Only a recognized script line has a score. If the transcript differs from the script, listen for competing voices and check the words before changing the delivery.
