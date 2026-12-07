#!/usr/bin/env python3
"""Compare a full layered render with incremental export against the same edited source."""

import argparse
from array import array
import json
import math
from pathlib import Path
import random
import shutil
import subprocess
import time

from run import ACCENTS, rgb, sample_frames
from workflows import ENV, with_memory_samples

HERE = Path(__file__).resolve().parent
FRAMES = 780


def audio(output):
    raw = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-i", output, "-map", "0:a:0",
        "-ac", "1", "-ar", "8000", "-f", "s16le", "-",
    ], timeout=120)
    samples = array("h")
    samples.frombytes(raw)
    if abs(len(samples) - 26 * 8000) > 800:
        raise ValueError(f"Expected about 26 s of audio; got {len(samples)} samples")
    return samples


def validate(output, accent):
    streams = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-count_frames", "-show_entries",
        "stream=codec_name,codec_type,width,height,r_frame_rate,nb_read_frames",
        "-of", "json", output,
    ], timeout=120))["streams"]
    tracks = {stream["codec_type"]: stream for stream in streams}
    video = tracks.get("video", {})
    expected = {"codec_name": "h264", "width": 1920, "height": 1080,
                "r_frame_rate": "30/1", "nb_read_frames": str(FRAMES)}
    if any(video.get(key) != value for key, value in expected.items()) or tracks.get("audio", {}).get("codec_name") != "aac":
        raise ValueError(f"Unexpected streams {streams}")
    marks = sorted([(180 * i + n, color) for i in range(4)
                    for n, color in [(15, "#FF0000"), (65, "#FF00FF"), (125, "#FF00FF"), (170, "#0000FF")]]
                   + [(719, "#0000FF"), (720, accent), (779, accent)])
    for (frame, color), pixels in zip(marks, sample_frames(output, tuple(frame for frame, _ in marks), 320, 180)):
        index = (24 * 320 + 80) * 3
        if max(abs(actual - expected) for actual, expected in zip(pixels[index:index + 3], rgb(color))) > 18:
            raise ValueError(f"Wrong plate or footage at frame {frame}")
        if color == "#FF00FF":
            amber, glyphs = 0, 0
            for y in range(15, 105):
                for x in range(80, 240):
                    i = (y * 320 + x) * 3
                    r, g, b = pixels[i:i + 3]
                    amber += r > 150 and r > g + 30 and g > b + 25
            for y in range(162, 174):
                for x in range(60, 260):
                    i = (y * 320 + x) * 3
                    glyphs += min(pixels[i:i + 3]) > 155
            if amber < 30 or glyphs < 30:
                raise ValueError(f"Expected orbit and caption at frame {frame}; got {amber} and {glyphs} pixels")
    samples = audio(output)
    for chapter in range(4):
        start = chapter * 48000
        footage_peak = max(map(abs, samples[start + 8500:start + 39500]))
        plate_peak = max(map(abs, samples[start + 1000:start + 6500]))
        if footage_peak < 1000 or plate_peak > 200:
            raise ValueError(f"Chapter {chapter + 1} audio missing or playing under the opening")
    return {"sampledFrames": len(marks), "frames": FRAMES}


def compare(full, incremental, evidence):
    stats = evidence.with_suffix(".psnr")
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-i", full, "-i", incremental, "-filter_complex",
        f"[0:v][1:v]psnr=stats_file={stats}", "-an", "-f", "null", "-",
    ], capture_output=True, check=True, timeout=180)
    scores = [float(dict(field.split(":", 1) for field in line.split())["psnr_avg"])
              for line in stats.read_text().splitlines()]
    if len(scores) != FRAMES or min(scores) < 36:
        raise ValueError(f"Full vs. incremental pixels diverged; {len(scores)} frames, worst PSNR {min(scores, default=0):.2f}")
    expected, measured = audio(full), audio(incremental)
    if len(expected) != len(measured):
        raise ValueError("Full vs. incremental audio sample counts differ")
    audio_rms = math.sqrt(sum((x - y) ** 2 for x, y in zip(expected, measured)) / len(expected))
    if audio_rms > 50:
        raise ValueError(f"Full vs. incremental decoded audio differs (RMS {audio_rms:.1f})")
    return {"comparedFrames": len(scores), "minimumFramePsnrDb": min(scores) if math.isfinite(min(scores)) else None,
            "audioDifferenceRms": round(audio_rms, 4)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="disposable corte hybrid project from setup.sh")
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--blocks", type=int, default=4)
    args = parser.parse_args()
    if args.blocks < 0:
        parser.error("--blocks must be zero or greater")
    project, evidence = args.project.resolve(), args.evidence.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    source = project / "HeavyFilm.ts"
    original = (HERE / source.name).read_text()
    edited = original.replace(f'const closing = "{ACCENTS[0]}"', f'const closing = "{ACCENTS[1]}"')
    command = ["./render", source.name, "--json", "--output"]
    randomizer = random.Random(11661)
    with (evidence / "trials.jsonl").open("w", buffering=1) as log:
        for block in range(args.blocks + 1):
            env = {**ENV, "CORTE_CACHE": str(evidence / f"cache-{block}")}
            rows = {}
            movies = {}
            for mode in ("seed", *randomizer.sample(("full-edit", "incremental-edit"), 2)):
                movie = evidence / f"{block}-{mode}.mp4"
                movies[mode] = movie
                row = {"tool": "corte", "case": "heavy", "phase": mode, "block": block}
                rows[mode] = row
                try:
                    started = time.monotonic()
                    source.write_text(original if mode == "seed" else edited)
                    flags = [] if mode == "full-edit" else ["--incremental"]
                    log_path = movie.with_suffix(".log")
                    with log_path.open("w") as output, movie.with_suffix(".stderr").open("w") as errors:
                        code, row["peakFamilyRssKiB"] = with_memory_samples(
                            [*command, movie, *flags], project, env, output, errors, timeout=120,
                        )
                    row["renderMs"] = round((time.monotonic() - started) * 1000)
                    if code != 0:
                        raise ValueError(f"exit {code}; see {log_path.name} and .stderr")
                    row.update(validate(movie, ACCENTS[0] if mode == "seed" else ACCENTS[1]))
                    report = json.loads(log_path.read_text().replace(str(evidence), "<evidence>"))
                    row["incremental"] = report.get("incremental")
                    row["peakRendererRssMiB"] = report["peakRssMiB"]
                    if mode == "incremental-edit" and not (row["incremental"] or {}).get("rasterizationsAvoided"):
                        raise ValueError("No rasterizations were avoided after seeding the cache")
                except (ValueError, OSError, subprocess.SubprocessError) as error:
                    row.setdefault("renderMs", round((time.monotonic() - started) * 1000))
                    row["error"] = str(error).replace(str(evidence), "<evidence>").replace(str(project), "<project>")
            incremental = rows["incremental-edit"]
            if all("error" not in row for row in rows.values()):
                try:
                    incremental.update(compare(movies["full-edit"], movies["incremental-edit"], evidence / f"{block}-comparison"))
                except (ValueError, OSError, subprocess.SubprocessError) as error:
                    incremental["error"] = str(error).replace(str(evidence), "<evidence>")
            elif "error" not in incremental:
                incremental["error"] = "No validated seed or full export to compare"
            for row in rows.values():
                row["passed"] = "error" not in row
                print(json.dumps(row), file=log)
                print(block, row["phase"], row["renderMs"], row.get("error", "passed"), flush=True)


if __name__ == "__main__":
    main()
