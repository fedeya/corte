---
"corte-video": patch
---

Burn in captions with `captions: { view: Captions.box() }` or a `Video.view` with `props: Captions.Cue`. Each cue gets its own `Video.Time`. Read `h.props.text` and `h.props.speaker`, animate in seconds with `now.age` and `now.remaining`, and use `now.at` for the film's moment. Write `linger` with a unit or as a Duration.

This replaces `captions.draw`, `Captions.view`, `Captions.Active`, `Captions.CaptionFrame` and `Captions.at`. Pass extra props to a child inside the view. For a cue at a specific frame, find the entry in `prepared.captions` where `startFrame <= frame && frame < endFrame`. Drop the caption error parameter from `Captions.Options`, `Film.Options` and `Film.make`. View failures use `SceneTreeError`, and `Film.InvalidSceneError` is gone.

Cue boundaries are now `Film.FrameIndex` values. Pass `cue.startFrame` straight to `prepared.sceneAt`. For hand-written cues, decode plain frame numbers with `Schema.decodeSync(Captions.Cue)`. A cue must end after it starts. Stored `Film.Options` with input props now require their schema.
