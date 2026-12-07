#!/usr/bin/env python3
"""Generate or independently score a deterministic caption and mix revision."""

import argparse
from array import array
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import wave

HERE = Path(__file__).resolve().parent
FONT = HERE.parents[1] / "tests/fixtures/JetBrainsMono-Medium.ttf"
CARDS = {
    "ALPHA": ("#8A263B", "take-a.wav", 440, 30),
    "BRAVO": ("#195E54", "take-b.wav", 660, 45),
    "CHARLIE": ("#3F3984", "take-c.wav", 880, 30),
}
BED_HZ = 220
FPS = 30


def timeline(phase):
    order = tuple(CARDS) if phase == "initial" else ("BRAVO", "ALPHA", "CHARLIE")
    start = 0
    for word in order:
        color, _, hz, frames = CARDS[word]
        if phase == "revision" and word == "BRAVO":
            frames = 60
        yield word, color, hz, start, start + frames
        start += frames
    yield "", "#151922", None, start, start + 15


def wav(path, samples):
    with wave.open(str(path), "wb") as track:
        track.setnchannels(1)
        track.setsampwidth(2)
        track.setframerate(48000)
        track.writeframes(array("h", samples).tobytes())


def tone(hz, index, level):
    return level * math.sin(2 * math.pi * hz * index / 48000)


def assets(phase, directory):
    directory.mkdir(exist_ok=True, parents=True)
    if phase == "revision":
        wav(directory / "take-b-long.wav", (round(tone(660, i, 7600)) for i in range(96000)))
        return
    for _, file, hz, frames in CARDS.values():
        wav(directory / file, (round(tone(hz, i, 7600)) for i in range(frames * 1600)))
    wav(directory / "bed.wav", (round(tone(BED_HZ, i, 2600)) for i in range(5 * 48000)))
    shutil.copyfile(FONT, directory / "Mono.ttf")


def run(command):
    return subprocess.check_output(command, timeout=90)


def reference(phase, destination):
    """An independent known-good output for checking the grader itself."""
    cues = list(timeline(phase))
    with tempfile.TemporaryDirectory(dir=destination.parent) as directory:
        soundtrack = Path(directory) / "mix.wav"
        wav(soundtrack, (
            round(tone(BED_HZ, i, 650 if hz is not None else 2600) + (tone(hz, i, 7600) if hz is not None else 0))
            for _, _, hz, start, end in cues for i in range(start * 1600, end * 1600)
        ))
        inputs = []
        for word, color, _, start, end in cues:
            card = Path(directory) / f"{word or 'tail'}.png"
            run([os.environ["CAPTION_OCR"], "--card", word, color[1:], card])
            inputs.extend(["-loop", "1", "-framerate", "30", "-t", str((end - start) / FPS), "-i", card])
        join = "".join(f"[{index}:v]" for index in range(len(cues))) + f"concat=n={len(cues)}:v=1:a=0[v]"
        run(["ffmpeg", "-nostdin", "-v", "error", *inputs, "-i", soundtrack, "-filter_complex", join,
             "-map", "[v]", "-map", f"{len(cues)}:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", destination])


def frequency(samples, hz, start, end):
    section = samples[start:end]
    if not section:
        return 0.0
    step = 2 * math.pi * hz / 8000
    real = sum(sample * math.cos(step * index) for index, sample in enumerate(section))
    imaginary = sum(sample * math.sin(step * index) for index, sample in enumerate(section))
    return 2 * math.hypot(real, imaginary) / len(section)


def check(phase, movie, work):
    cues = list(timeline(phase))
    frames = cues[-1][-1]
    checks = []

    def record(name, passed, observed):
        checks.append({"name": name, "pass": passed, "measured": observed})

    info = json.loads(run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,codec_type,width,height,r_frame_rate",
                           "-of", "json", movie]))["streams"]
    streams = {item["codec_type"]: item for item in info}
    record("format", streams.get("video") == {
        "codec_type": "video", "codec_name": "h264", "width": 640, "height": 360, "r_frame_rate": "30/1",
    } and streams.get("audio", {}).get("codec_name") == "aac", streams)
    pixels = run(["ffmpeg", "-nostdin", "-v", "error", "-i", movie, "-vf", "scale=160:90:flags=neighbor",
                  "-fps_mode", "passthrough", "-an", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
    stride = 160 * 90 * 3
    record("frame count", len(pixels) == frames * stride, len(pixels) // stride)
    captions = []
    with tempfile.TemporaryDirectory(dir=work) as folder:
        folder = Path(folder)
        for word, color, _, start, end in cues:
            off_colors = []
            off_captions = []
            rgb = bytes.fromhex(color[1:])
            for n in range(start, end):
                frame = pixels[n * stride:(n + 1) * stride]
                found = frame[(12 * 160 + 12) * 3:(12 * 160 + 12) * 3 + 3]
                if len(found) != 3 or max(abs(actual - target) for actual, target in zip(found, rgb)) > 18:
                    off_colors.append(n)
                bright = [index // 3 for index in range(0, len(frame), 3) if min(frame[index:index + 3]) > 200]
                bounded = all(9 <= index % 160 <= 151 and 56 <= index // 160 <= 83 for index in bright)
                if (word and (len(bright) < 30 or not bounded)) or (not word and len(bright) >= 10):
                    off_captions.append(n)
            key = word or "tail"
            record(f"{key} card", not off_colors, off_colors[:10])
            record(f"{key} caption timing and bounds", not off_captions, off_captions[:10])
            if word:
                mid = (start + end) // 2
                shot = folder / f"{word}.png"
                run(["ffmpeg", "-nostdin", "-v", "error", "-i", movie, "-vf", f"select=eq(n\\,{mid})",
                     "-frames:v", "1", shot])
                if shot.exists():
                    captions.append((word, shot))
                else:
                    record(f"{word} text", False, [])
        if captions:
            reader = os.environ["CAPTION_OCR"]
            lines = run([reader, *(shot for _, shot in captions)]).decode().splitlines()
            if len(lines) != len(captions):
                raise ValueError("Expected one OCR result per caption")
            for (word, _), line in zip(captions, lines):
                text = json.loads(line)
                record(f"{word} text", [item["text"].upper().strip() for item in text] == [word], text)
    raw = run(["ffmpeg", "-nostdin", "-v", "error", "-i", movie, "-map", "0:a:0", "-ac", "1", "-ar", "8000",
               "-f", "s16le", "-"])
    samples = array("h")
    samples.frombytes(raw)
    record("mix duration", abs(len(samples) - frames / FPS * 8000) <= 450, len(samples))
    record("mix is not clipped", bool(samples) and max(map(abs, samples)) < 31000, max(map(abs, samples), default=0))
    tail_start = cues[-1][-2]
    tail_bed = frequency(samples, BED_HZ, int((tail_start / FPS + 0.1) * 8000), int((frames / FPS - 0.1) * 8000))
    record("full bed in tail", 1450 <= tail_bed <= 3500, round(tail_bed, 1))
    for word, _, hz, first, last in cues:
        # Analyze short windows inside the cuts and away from AAC transition smear.
        for position in (first / FPS + 0.07, (first + last) / (2 * FPS), last / FPS - 0.10):
            start = int(position * 8000)
            end = start + 400
            levels = {tone_hz: frequency(samples, tone_hz, start, end) if len(samples) >= end else 0
                      for tone_hz in (440, 660, 880, BED_HZ)}
            voice = all((level > 3700 if tone_hz == hz else level < 800)
                        for tone_hz, level in levels.items() if tone_hz != BED_HZ)
            ratio = levels[BED_HZ] / max(tail_bed, 1)
            bed = 0.14 <= ratio <= 0.38 if word else 0.70 <= ratio <= 1.30
            record(f"{word or 'tail'} mix at {position:.2f}s", voice and bed,
                   {tone_hz: round(level) for tone_hz, level in levels.items()})
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("assets", "reference", "check"))
    parser.add_argument("phase", choices=("initial", "revision"))
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    if args.command == "assets":
        assets(args.phase, args.path)
    elif args.command == "reference":
        reference(args.phase, args.path.resolve())
    else:
        try:
            checks = check(args.phase, args.path, args.path.resolve().parent)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
            checks = [{"name": "decode or OCR", "pass": False, "measured": type(error).__name__}]
        passed = all(item["pass"] for item in checks)
        print(json.dumps({"passed": passed, "assertions": checks}))
        raise SystemExit(0 if passed else 1)


if __name__ == "__main__":
    main()
