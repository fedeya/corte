---
title: Audio and captions
summary: Music, voice, ducking, burned-in subtitles from voice clips, and SRT or VTT export.
order: 6
---

A composition's audio is a list of clips that FFmpeg mixes into the movie's sound track. A clip is a file or generated WAV bytes, placed at a frame, trimmed, and turned up or down.

```ts
audio: {
  duckMusic: true,
  clips: [
    { source: { kind: "file", path: new URL("./music.wav", import.meta.url) }, role: "music", gain: 0.5 },
    { source: { kind: "file", path: new URL("./brief.flac", import.meta.url) }, role: "voice", startFrame: 10 },
  ],
}
```

With `duckMusic`, the music dips under every `voice` clip and comes back after it. Clips can live on a sequence's shots, where their frames are local to the shot and move with it. A file clip can be anything FFmpeg reads, the sound of a video clip included.

## Generated sound

`{ kind: "wav", bytes }` takes a WAV you build in TypeScript. When building it takes time, declare the audio as an Effect: it runs once, the first time the sound or the captions are needed, so `corte frame` never waits for it.

```ts
audio: Effect.sync(() => ({
  clips: [{ source: { kind: "wav", bytes: synthesizeScore() }, role: "music" }],
}))
```

The launch trailer synthesizes its whole score this way, kicks and risers included, from the same timeline that places its cuts.

## Captions

A voice clip can carry its words in `caption`:

```ts
{ source: { kind: "file", path: new URL("./brief.flac", import.meta.url) }, role: "voice", startFrame: 10,
  caption: "We just need a title card." }
```

A caption lasts as long as its audio, read from the WAV or FLAC header, plus `lingerFrames` (a quarter of a second by default), and never runs into the next one. Other formats take their length from the clip's `durationInFrames`.

To burn captions in, give the composition or the sequence a `captions.draw`. It draws each caption once, over the whole picture, through cuts and transitions alike. `Captions.box` is the usual subtitle: the line, wrapped, on a rounded box near the bottom.

```ts
Sequence.make({
  format, assets, scenes,
  captions: { lingerFrames: 8, draw: Captions.box({ fontSize: 46 }) },
})
```

For a style of your own, draw the caption with a component. It gets the caption on screen, with its `text`, `age` and `remaining` frames, to animate it in:

```ts
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) =>
    h.group.opacity(Animation.progress(caption.age, 0, 6)).children(
      h.label.paint({ x: 960, y: 1006, fontSize: 46, fill: "#FFFAED", anchor: "middle",
        box: { fill: "#0E0C18", padding: { x: 20, y: 14 }, radius: 14 } }).children(caption.text),
    ),
})

captions: { draw: VideoUI.overlay(Caption, (caption) => ({ caption })) }
```

## Export

```sh
corte captions Trailer.ts --output trailer.srt
```

`captions` writes the same cues the composition burns in, timed the same, as `.srt` or `.vtt`, to upload next to the video.
