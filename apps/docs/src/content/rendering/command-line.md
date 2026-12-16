---
title: The command line
summary: Find the command that looks at, checks or delivers a film, and read its answers to check a render against the edit.
order: 1
---

The `corte` command takes a film file and looks at it, checks it or delivers it. This guide lists the commands, shows how to pick frames, and explains the answers you'll check a render with.

## Commands

| Command | Does |
|---|---|
| `corte new <directory>` | Creates a project with its dependencies and the `corte` skill: one animated shot, or with `--template film` four shots on a tempo map with a narrator, a score, captions and an animatic |
| `corte preview` | Serves a live preview that redraws when you save |
| `corte render` | Renders the film, or one `--shot`, to MP4, MOV, WebM or GIF, or its sound alone to WAV |
| `corte frame` | Renders one frame to PNG, JPEG or WebP. `--focus Hand` crops round a view, wherever it moved. `--region 560x420+0+340` crops 560 by 420 from x 0, y 340. `--json` says where each view landed |
| `corte strip` | Lays `--frames` out as one contact sheet, or `--samples 24` frames of a rendered video with their timecodes. Crops like `frame` |
| `corte timeline` | Lists shots, sounds and lines with their frames, and warns of likely mistakes |
| `corte inspect` | Prints the scene IR of one frame |
| `corte snapshot` | `save` approves frames, `check` draws only those and shows what changed, `forget` drops a cut shot's |
| `corte motion` | Follows `--view Ball` over a run of frames: path, speed, entrances, exits, and jumps told apart from cuts |
| `corte find` | Finds where `--text` shows and when a `--region` changes, in a video or a picture, or where a film's `--footage Screen` is seen |
| `corte check` | Builds every frame without drawing it and reports what's wrong |
| `corte captions` | Writes the captions as SRT or VTT |
| `corte listen` | Measures the mix, or a rendered video: loudness, each voice over the music, and the words a recognizer hears |
| `corte rhythm` | Reads pacing from a render: shot lengths, motion, cuts and hits against the beats, loudness, and flags for still or black stretches, silences, clipping, flashing and off-beat cuts |
| `corte benchmark` | Repeats a render, compares it with another copy of corte and checks the pictures match |
| `corte generate` | Asks an image generator for a picture (`image`) or a plan of many (`images`), cut to size and credited |
| `corte doctor` | Says what this machine can do with corte, and how to install what's missing |
| `corte docs` | Reads the installed API: `corte docs Space`, `corte docs Space.Material`, `corte docs Space.Material.coat`, or a search such as `corte docs softbox`. `--full` adds descriptions |
| `corte install` | Downloads speech models (`speech`), the speech recognizer (`hearing`) or the text readers of `find --text` (`reading`), or adds corte's skills for coding agents (`skill`) |

`corte <command> --help` lists every flag.

## Choosing frames

```sh
corte frame Film.ts --at 1.5s --output out/ball.png
corte render Film.ts --shot intro --range 1s:3.5s --silent --output out/intro.mp4
```

A position is a frame (`--at 45`), seconds (`--at 1.5s`) or a timecode (`--at 00:00:01:15`). A `--range` runs up to its end without including it, and counts from the shot's start under `--shot`. `--silent` leaves the sound out.

`--nest intro` works on one of the film's nests alone, at its size and in its own time. A warning inside a nest is reported at the earliest placement that plays it. `corte timeline Film.ts --nest intro` shows all of the nest's warnings in its own time, even those no placement plays.

## Answers in JSON

Every command takes `--json` and prints one JSON object on stdout: `ok` and what it made, or `ok: false` with a `code`, a `message` and often `next`, a command that fixes the problem. Progress and logs go to stderr. Parse stdout whole and check the exit code.

In `corte timeline Film.ts --json`, each shot, sound and overlay has a `startFrame` and an exclusive `endFrame`, so a shot's last frame is `endFrame - 1`. At 10 fps, a cut at 1.05 seconds ends one shot with `endFrame: 10` and starts the next with `startFrame: 10`.

`dialogueGaps` lists the stretches of at least one whole frame with no line of dialogue, recordings included. Each gap names the lines on either side, and `sources` the other sounds that play in it. An echo can still sound in a gap with no `sources`. `corte listen Film.ts --range 10:20` measures the mix there.

## corte check

```sh
corte check Film.ts --shot intro --safe-area 0.15,0.18,0.35,0.11 --json
```

`check` lays out every frame, or a `--shot` or `--range`, without drawing it. It fails on a font, image or video a frame can't read, a frame that fails, and text that doesn't fit its box even at its smallest size.

It warns of what a group places past its box or room, text that `maxLines` cut or the frame's edge cuts, characters a font lacks, SVG text in a font the film doesn't declare, settings that do nothing where they are, and footage heard while unseen or drawn after its sound stopped. `--safe-area` checks margins too: `0.05` on every side, or top, right, bottom and left, as above for what TikTok, Reels and Shorts cover at 9:16. Each finding has a stable `code`, its node, its frames and its box.

Letters are measured with their stroke and movement. To tell a cut from an entrance, `check` may look one frame past the range, but it reports only the frames you chose.

## Checking the render against the edit

```sh
corte render Film.ts --shot intro --output out/intro.mp4 --json
corte rhythm Film.ts out/intro.mp4 --shot intro --json
```

When a render fails, the last good movie can still sit at the output path, so stop on the error. `rhythm` refuses an unfinished render, a replaced file or a movie of another edit with `render_mismatch_error`, and its `next` says what to run. Two shots of the same length can still cover different frames, so trust the check over the lengths.

In a successful `rhythm --json`, read `identity.status` before you trust its shot labels and cut times. `matched` means the movie, the film and its local imports, its input and its timeline match the record corte kept when it rendered that file. Data fetched from elsewhere or media loaded while drawing can still have changed. `unverified` means corte can't tell, as for a file made elsewhere or copied: the measures still hold, but render again to be sure.

## Checking the exported audio

```sh
corte render Film.ts --output out/film.mp4 --loudness -14 --json
```

`--loudness` sets a target for the whole mix in LUFS: −14 for video, −16 for podcasts, −23 for broadcast. The mix stops gaining once the limiter would take more than 3 dB off its peaks, and a shot or range keeps the whole film's gain. `corte listen Film.ts --loudness -14` measures the mix before you encode it, as [Listening to a mix](/docs/sound/listening) explains.

When the limiter holds the mix short of its target, the warning names the playback that adds most to the peak: `"tap" (sound #3, starting at frame 12)` is the third sound placed in the film, while lines and nests count their own. It gives the peak's frame and that playback's level there, before limiting. It may name a group, voice or insert that several sounds share instead. Turn that down at the peak and measure again. Warnings count frames in the whole film, even for a selection.

AAC and Opus can raise peaks as they encode. `corte render` measures the encoded track, and if it passes −1 dBTP it turns the mix down and encodes the sound again, up to three times before it fails.

`audio` in the answer holds the final `loudness` in LUFS, `truePeak` in dBTP and `attenuationDb`, how far that check turned it down. A level too quiet to measure is `null`. With a target, `audio.target.warning` explains a miss of more than 0.5 LU. `corte listen out/film.mp4` measures the file later, from the decoded track, whose highest peak can fall on another frame.
