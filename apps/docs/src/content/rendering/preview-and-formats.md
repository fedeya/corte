---
title: Preview and formats
summary: Watch a film live while you edit, pick the movie format and quality, and choose where frames are drawn and encoded.
order: 3
---

The preview redraws a film each time you save. When you render, the output's extension picks the format, and a few flags set the quality and the hardware that draws and encodes.

## Preview

```sh
corte preview Trailer.ts --port 3210
```

The page shows the picture, a scrubber and the shots, and plays the sound in sync. Space plays and pauses, the arrow keys step a frame, and shift steps a second. Frames come from the same renderer as the export. Save the film or anything it imports and the page redraws, or shows the error until you fix it.

## Formats

| Extension | Video | Sound | Transparency |
|---|---|---|---|
| `.mp4` | H.264 | AAC | No, drawn over black |
| `.mov` | ProRes 4444 | AAC | Yes |
| `.webm` | VP9 | Opus | Yes |
| `.gif` | GIF, one palette for all frames | None | No |
| `.wav` | None | The mix alone, as the movie would carry it | No |

Use MOV or WebM for overlays and lower thirds you'll place in an editor. MP4, MOV and WebM are tagged as BT.709, so players and editors show the colors the film drew. A `.wav` draws no frame, so it's a quick way to check the mix. MP4 and WebM need a frame of even width and height.

```sh
corte render Film.ts --output out/film.mp4 --crf 20 --max-bitrate 12M
```

`--crf` sets the quality: lower keeps more detail in a bigger file. MP4 takes 0 to 51 and defaults to 18; WebM takes 0 to 63 and defaults to 28. Try 20 to 24 for the web. `--max-bitrate` caps the video's bitrate, written with its unit (`12M`, `8000k`), for MP4 and WebM: try `12M` for X and `8M` for the web. `Movie.render` takes the same as `crf` and `maxBitrate`.

## Skia

Every frame is drawn by Skia, in a native addon that also holds the 3D renderer, for macOS, Linux with glibc and Windows, on x64 and ARM64.

```sh
corte render Film.ts --output out/film.mp4 --raster-device cpu
```

By default Skia draws on a hardware GPU, through Metal on macOS or Vulkan on Linux and Windows, and falls back to the CPU when there's none, only software Vulkan, or a frame too big for the GPU. `--raster-device cpu` draws on the CPU, and `--raster-device gpu` fails rather than fall back. `CORTE_RASTER_DEVICE` sets a default for every command; a flag wins over it.

`corte doctor` says which device it picks, and `corte render --json` names it in `drawnOn`, with the reason when it fell back to the CPU. A GPU can change antialiasing and filtered pixels slightly, so `corte snapshot` always draws on the CPU. Each frame still comes back from the GPU to be encoded, so time your own film on both before you choose.

## Hardware encoding for MP4

```sh
corte render Film.ts --output film.mp4 --encoder h264_nvenc
```

`corte render` encodes MP4 with `libx264` by default. `--encoder h264_nvenc` uses NVIDIA's encoder, and `--encoder h264_videotoolbox` the one in macOS. `h264_videotoolbox` aims at a bitrate rather than a quality, so it takes `--max-bitrate` but not `--crf`. `--encoder` needs an `.mp4` output, and `Movie.render` takes the same names as `encoder`. Drawing still uses the raster device you chose.

`corte doctor --json` lists the encoders that can write an MP4 on this machine in `can.mp4Encoders`. If `can.render` is true and the list has only hardware encoders, pass one of them.
