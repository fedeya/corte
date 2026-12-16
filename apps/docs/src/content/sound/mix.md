---
title: The mix
summary: Set how loud each sound is and where it sits, run it through filters and groups, move the mix while it plays, and let one sound turn down another.
order: 2
---

The mix decides how loud each sound is, where it sits from left to right and what it goes through: a car that passes, a choir in a church, music that dips under a line, a pilot on the radio.

## Placing a sound in the mix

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

`Sound.play`, `Sound.loop`, `Footage.play` and a voice's `say` take the same options:

- `gain`: 1 as it is, 0 for none.
- `pan`: from -1, the left, to 1, the right; the middle by default.
- `fadeIn` and `fadeOut`: `"0.5 seconds"`, or `{ over: "2 seconds", easing: Easing.easeOut }`.

`gain` and `pan` can move, as keyframes: `[at, value]` or `[at, value, easing]`, counted from the sound's start, holding the first value before and the last after. A gain moves in decibels, so a fade sounds even. `at` is a length of time or a point by name: `"start"`, `"end"`, or a point the sound names. A point by name follows the sound through a longer whoosh, another `rate` or a new take.

:::Callout{tone="warning"}
Write lengths of time as words, `"200 millis"`. A bare number is read as milliseconds.
:::

A sound that's stopped, or a loop whose Scope closes, fades out from there. A fade out ends by the film's end at the latest, so a score that plays to the end is heard fading.

## Filters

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

`filters` runs a sound or a line through a chain, in order, like inserts on a channel strip:

| Filter | Does |
|---|---|
| `Mix.highpass(hz)`, `Mix.lowpass(hz)` | Cut below or above a frequency |
| `Mix.eq({ frequency, gain, width })` | Raise or lower a band |
| `Mix.lowShelf({ frequency, gain })`, `Mix.highShelf({ frequency, gain })` | Raise or lower everything below or above a frequency |
| `Mix.compress(amount)`, `Mix.limit(ceiling)`, `Mix.loudness(lufs)` | Even out the level, hold its peaks under a ceiling in dB, or bring it to a loudness |
| `Mix.gate({ threshold, release })` | Silence it while it's quieter than a level in dB |
| `Mix.drive(amount)`, `Mix.crush({ bits, sampleRate })` | Distort it, or make it grainy |
| `Mix.echo({ delay, decay, spread })`, `Mix.reverb({ tail, wet })` | Repeat it, left and right in turn with `spread`, or ring it in a space |
| `Mix.chorus({ depth, frequency, wet })`, `Mix.phaser({ depth, frequency })` | Double it with swaying copies, or sweep notches through it |
| `Mix.width(amount)` | Narrow two channels, down to one at 0, or widen them, up to 2 |
| `Mix.pitch(semitones)`, `Mix.tremolo({ frequency, depth })` | Shift it, or make it waver |

Any number a filter takes, except a length of time or a loudness, can move as a gain does. A frequency moves by octaves, so a sweep climbs evenly. A `wet` is how much of what you hear is the effect. A sound's fades come before its filters, so a reverb rings past a fade out; its `gain` comes after.

`Futz`, in `corte-video/kit`, has ready-made chains: devices (`telephone`, `radio`, `megaphone`, `walkieTalkie`, `stadium`), spaces (`room`, `hall`, `cathedral`, `cave`, `nextRoom`, `underwater`) and characters (`monster`, `chipmunk`, `robot`, `ghost`). Chains combine: `[...Futz.telephone(), ...Futz.hall()]`.

## Roles, groups and voices

Every sound has a **role**: `dialogue`, `music`, `effects` (the default) or `ambience`. The mix sums each role, then the roles on the **master**, which holds peaks under -1.5 dB. Nothing dips by itself: see [Let one sound turn down another](#let-one-sound-turn-down-another).

A sound can go `through` a **group**, made with `Mix.group(name, { role, gain, pan, filters })`. The group sums what goes through it, through its filters, gain and pan, and sends it out as its own role. One reverb on a group puts the choir and the organ in one church.

A voice is a strip too: its class takes `gain`, `pan`, `filters` and a dialogue group to go `through`, for every line. A single line can still go `through` another group.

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

`Mix.stop(Church)` ends everything already playing through the group in this cut, echoes and loops included. A sound played after it, even at the same moment, plays normally, as does one already placed to start later; to silence a score that keeps adding notes, interrupt the fiber that plays them. A stopped line keeps its caption's linger, a clip keeps its picture, and effects on the role or the master keep their tails.

## Changing the mix while it plays

The timeline can move a role, a group, a voice or `"master"` as a fader's automation does. `Mix.fade(target, { to })` sets a gain, `Mix.pan(target, { to })` a place, and `Mix.insert(target, filters)` adds filters, each for as long as the effect you pipe into it:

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

A change gets there `over` a length of time and goes back over `release`, each `"1 second"` or `{ over, easing }`; without them, at once.

- The value is absolute: a dip to 0.4 is 0.4, whatever the scene set the music to.
- The latest change still lasting wins; when it ends, the one under it is heard again.
- Back to back, two changes make a ramp up and down.
- Inserts stack. Each comes off when it ends, and its reverb rings on.
- A group or a voice goes back to its own gain and pan.

An insert on a role filters its sum, so `Mix.insert("music", Mix.compress(0.5))` compresses the music as one. `"master"` takes every role, dialogue included.

A fade to zero silences what plays under it, and what was playing comes back mid-sound when it lifts. Give it a `release`, or stop the group at the cue instead.

### Changes that outlast a shot

`Mix.fadeScoped`, `Mix.panScoped` and `Mix.insertScoped` last until their Scope closes or you yield their `stop`. One made in a shot ends at its cut; to end one in a later shot, make it in a Scope that shot closes:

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

## Let one sound turn down another

A compressor with a **sidechain** turns its strip down when another gets loud: music under dialogue, or a bass that pumps with the kick, even when both are music.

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

Pipe a scene into one, `scene.pipe(underVoice)`, or wrap the whole timeline, and leave time for the release. `Futz.underDialogue()` puts the same compressor on music and ambience, for the usual dip under every line, and takes its controls: `Futz.underDialogue({ release: "400 millis" })`.

The trigger can be a role, a group or a voice, heard after its own filters, gain and pan; its sound isn't added to the target. Two strips can listen to each other without feeding back. The master can't be a trigger.

By default the compressor starts around -22.5 dB (`threshold`) over a 9 dB `knee`; past it, each 3 dB the trigger rises turns the target down 2 dB (`ratio: 3`). It falls in 8 ms (`attack`) and recovers in 150 ms (`release`), with no makeup gain. `threshold`, `ratio` and `knee` can move, counted from the insert's start.

## Sound in a nest

A clip of a [nest](/docs/films/nests) plays the nest's own mix, made once, alone, in the nest's time: its groups, voices and changes are its own. The clip plays one stem per role, as footage plays a video's sound, through its own `gain`, `pan`, fades and `filters`, so a whole scene can be turned down or played twice as fast, its echoes with it. The film's changes to a role reach the nest's stem of that role, but not the nest's voices: change those inside the nest. A nest played from partway is mixed from its start, so its echoes ring on into the clip.

## Checking it

`corte timeline` lists every change to the mix with the frames it lasts. It warns about a change that changes nothing, and about a fade to zero that lifts at once, naming what comes back.

A group's or a voice's sum is stereo, so its pan follows the stereo law: a mono sound panned hard on its own is 3 dB quieter than one panned hard by its group.
