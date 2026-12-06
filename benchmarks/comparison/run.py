#!/usr/bin/env python3
"""Measure equivalent exports on one machine, with validation outside the render clock."""

import argparse
import json
import os
from pathlib import Path
import random
import signal
import subprocess
import time

TOOLS = ("corte", "fframes", "hyperframes", "remotion")
ACCENTS = ("#EF8354", "#74A4EA")
SOURCE = {
    "corte": "GraphicsFilm.ts",
    "fframes": "src/lib.rs",
    "hyperframes": "index.html",
    "remotion": "remotion.mjs",
}
EDIT_PHASES = ("source-edit", "still-edit")
STILL_PHASES = ("still", "still-edit")


def still_command(tool, output):
    if tool == "corte":
        return ["bun", "node_modules/.bin/corte", "frame", "GraphicsFilm.ts", "--at", "180", "--output", output, "--json"]
    if tool == "fframes":
        return ["cargo", "run", "--locked", "--release", "--", "frame", "180", "-o", output, "--json"]
    if tool == "hyperframes":
        return ["node_modules/.bin/hyperframes", "snapshot", ".", "--at", "6", "--no-end", "--output", output, "--json"]
    return ["node_modules/.bin/remotion", "still", "remotion.mjs", "Signal", output, "--frame", "180"]


def render_command(tool, output, case):
    if case == "orbit":
        if tool == "corte":
            return ["./render", "OrbitFilm.ts", "--silent", "--output", output, "--json"]
        if tool == "fframes":
            return ["./render", "-o", output]
        if tool == "hyperframes":
            # The strict source lint scans dependencies and rejects Three.js's internal UUID generator.
            return ["./render", "--fps", "30", "--browser-gpu", "--crf", "18", "--output", output]
        return [
            "./render", "remotion-orbit.mjs", "Orbit", output, "--muted", "--gl", "angle",
            "--color-space", "bt709", "--crf", "18", "--x264-preset", "veryfast",
            "--hardware-acceleration", "disable", "--log", "verbose",
        ]
    if case == "footage":
        if tool == "corte":
            return ["./render", "FootageFilm.ts", "--output", output, "--json"]
        if tool == "fframes":
            return ["./render", "-o", output]
        if tool == "hyperframes":
            return ["./render", "--strict", "--fps", "30", "--crf", "18", "--output", output]
        return [
            "./render", "remotion-footage.mjs", "Footage", output, "--public-dir=assets",
            "--color-space", "bt709", "--crf", "18", "--x264-preset", "veryfast",
            "--hardware-acceleration", "disable", "--log", "verbose",
        ]
    if tool == "corte":
        return ["./render", "GraphicsFilm.ts", "--silent", "--output", output, "--json"]
    if tool == "fframes":
        return ["./render", "-o", output]
    if tool == "hyperframes":
        return ["./render", "--strict", "--fps", "30", "--crf", "18", "--output", output]
    return [
        "./render", "remotion.mjs", "Signal", output,
        "--muted", "--color-space", "bt709", "--crf", "18", "--x264-preset", "veryfast",
        "--hardware-acceleration", "disable", "--log", "verbose",
    ]


def rgb(color):
    return bytes.fromhex(color.removeprefix("#"))


def video_only(output, width, height, frames):
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-count_frames", "-show_entries",
        "stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames,pix_fmt,color_space",
        "-of", "json", output,
    ], timeout=60)
    streams = json.loads(raw)["streams"]
    if len(streams) != 1:
        raise ValueError(f"Expected a video-only MP4, got {streams}")
    stream = streams[0]
    expected = {
        "codec_type": "video", "codec_name": "h264", "width": width, "height": height,
        "r_frame_rate": "30/1", "nb_read_frames": str(frames),
    }
    if any(stream.get(key) != value for key, value in expected.items()):
        raise ValueError(f"Unexpected video stream: {stream}")
    return stream


def sample_frames(output, frames, width, height):
    selection = "+".join(f"eq(n\\,{frame})" for frame in frames)
    stride = width * height * 3
    pixels = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-i", output,
        "-vf", f"select={selection},scale={width}:{height}:flags=neighbor",
        "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
    ], timeout=60)
    if len(pixels) != stride * len(frames):
        raise ValueError(f"Expected {len(frames)} sample frames, got {len(pixels) / stride}")
    return [pixels[start:start + stride] for start in range(0, len(pixels), stride)]


def validate_still(output, accent):
    if output.is_dir():
        candidates = sorted(output.glob("*.png"))
        if len(candidates) != 1:
            raise ValueError(f"Expected one PNG in {output}, got {candidates}")
        output, = candidates
    stream = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "json", output,
    ], timeout=60))["streams"]
    if stream != [{"codec_name": "png", "width": 1920, "height": 1080}]:
        raise ValueError(f"Unexpected still: {stream}")
    pixels, = sample_frames(output, (0,), 480, 270)
    errors = []
    for x, y, color in ((64, 64, "#203944"), (480, 776, "#F2E5CB"), (880, 776, "#4CE0B3"), (1304, 776, accent)):
        offset = (y // 4 * 480 + x // 4) * 3
        errors.extend(abs(actual - expected) for actual, expected in zip(pixels[offset:offset + 3], rgb(color)))
    if max(errors) > 18:
        raise ValueError(f"Frame 180 does not match the chart or accent (max channel error: {max(errors)})")
    return {"maxSampleColorError": max(errors), "bytes": output.stat().st_size}


def validate(output, accent):
    """Probe the whole output and independently sample color/geometry at motion cues."""
    stream = video_only(output, 1920, 1080, 360)
    ink, slate, paper, mint = "#10242B", "#203944", "#F2E5CB", "#4CE0B3"
    marks = {
        0: [(160, 268, paper), (205, 428, ink), (1464, 250, accent)],
        30: [(160, 268, ink), (360, 268, paper), (205, 428, mint)],
        119: [(64, 64, ink)],
        120: [(64, 64, slate), (480, 776, slate)],
        180: [(480, 776, paper), (880, 776, mint), (1304, 776, accent)],
        239: [(1304, 776, accent)],
        240: [(64, 64, ink)],
        250: [(64, 64, paper), (1840, 64, ink)],
        270: [(64, 64, paper), (480, 480, ink), (480, 590, accent)],
        359: [(64, 64, paper), (480, 590, accent)],
    }
    width = 480
    max_error = 0
    for (frame, samples), pixels in zip(marks.items(), sample_frames(output, tuple(marks), width, 270)):
        for x, y, color in samples:
            offset = ((y // 4) * width + x // 4) * 3
            error = max(abs(actual - expected) for actual, expected in zip(pixels[offset:offset + 3], rgb(color)))
            max_error = max(max_error, error)
            if error > 18:
                raise ValueError(f"Frame {frame} at ({x}, {y}): got RGB {tuple(pixels[offset:offset + 3])}, expected {color}")
    return {"stream": stream, "maxSampleColorError": max_error, "sampledFrames": len(marks)}


def validate_orbit(output):
    stream = video_only(output, 1280, 720, 150)
    width, height = 320, 180
    marks = (0, 74, 149)
    centers = []
    for index, image in enumerate(sample_frames(output, marks, width, height)):
        teal = 0
        amber = []
        for pixel, (r, g, b) in enumerate(zip(image[0::3], image[1::3], image[2::3])):
            if g > r + 19 and b > r + 12 and g > 48:
                teal += 1
            if r > 150 and r > g + 35 and g > b + 35:
                amber.append(pixel % width)
        offset = ((height // 2) * width + width // 2) * 3
        r, g, b = image[offset:offset + 3]
        center_is_amber = r > g + 35 and g > b + 35
        if teal < 700 or len(amber) < 200 or center_is_amber != (index == 1):
            raise ValueError(f"Unexpected orbit at frame {marks[index]}: teal {teal}, amber {len(amber)}, center {(r, g, b)}")
        centers.append(round(sum(amber) / len(amber), 2))
    if not centers[0] < centers[1] - 12 < centers[2] - 24:
        raise ValueError(f"Occluder did not cross center: {centers}")
    return {"stream": stream, "sampledFrames": len(marks), "occluderCentroids": centers}

def validate_footage(output):
    checker = Path(__file__).resolve().parent.parent / "agents" / "check.ts"
    result = subprocess.run(
        ["bun", str(checker), "footage", "initial", output],
        capture_output=True, check=False, timeout=90,
    )
    if not result.stdout:
        raise ValueError(result.stderr.decode(errors="replace"))
    report = json.loads(result.stdout)
    if not report["passed"]:
        raise ValueError("; ".join(check["name"] for check in report["assertions"] if not check["pass"]))
    return {"passedChecks": len(report["assertions"])}


def measure(workspace, evidence, tool, case, phase, iteration):
    project = workspace / tool
    source = project / SOURCE[tool]
    original = source.read_text() if case == "graphics" else ACCENTS[0]
    accent = next(color for color in ACCENTS if color in original)
    edit = phase in EDIT_PHASES
    still = phase.removeprefix("preflight-") in STILL_PHASES
    variant = ACCENTS[1 - ACCENTS.index(accent)] if edit else accent
    base = evidence / f"{phase}-{iteration:02}-{tool}"
    output = base if still and tool in ("fframes", "hyperframes") else base.with_suffix(".png" if still else ".mp4")
    log = base.with_suffix(".log")
    command = still_command(tool, str(output)) if still else render_command(tool, str(output), case)
    row = {"tool": tool, "case": case, "phase": phase, "block": iteration, "command": command}
    if case == "graphics":
        row["accent"] = variant
    env = {
        **os.environ, "CI": "true", "HYPERFRAMES_NO_UPDATE_CHECK": "1", "HYPERFRAMES_NO_TELEMETRY": "1",
    }

    with log.open("w") as handle:
        start = time.monotonic()
        if edit:
            source.write_text(original.replace(accent, variant, 1))
        try:
            with subprocess.Popen(command, cwd=project, env=env, stdout=handle, stderr=subprocess.STDOUT,
                                  stdin=subprocess.DEVNULL, start_new_session=True) as process:
                try:
                    row["exit"] = process.wait(timeout=180)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
                    row["exit"] = None
                    row["error"] = "Timed out"
        except OSError as error:
            row["exit"] = None
            row["error"] = str(error)
        row["renderMs"] = round((time.monotonic() - start) * 1000)

    if row["exit"] == 0 and output.exists():
        if output.is_file():
            row["bytes"] = output.stat().st_size
        start = time.monotonic()
        try:
            if still:
                row.update(validate_still(output, variant))
            elif case == "graphics":
                row.update(validate(str(output), variant))
            elif case == "orbit":
                row.update(validate_orbit(str(output)))
            else:
                row.update(validate_footage(str(output)))
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            row["error"] = str(error)
        row["validationMs"] = round((time.monotonic() - start) * 1000)
    elif "error" not in row:
        row["error"] = f"Command exited {row['exit']} or wrote no output"
    row["passed"] = "error" not in row
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--blocks", type=int, default=6)
    parser.add_argument("--case", choices=("graphics", "footage", "orbit"), default="graphics")
    parser.add_argument("--tools", nargs="+", choices=TOOLS, default=TOOLS)
    parser.add_argument("--phases", nargs="+", choices=("prepared", "source-edit", *STILL_PHASES))
    args = parser.parse_args()
    if args.blocks < 1:
        parser.error("--blocks must be positive")
    phases = args.phases or (("prepared", "source-edit") if args.case == "graphics" else ("prepared",))
    if args.case != "graphics" and any(phase != "prepared" for phase in phases):
        parser.error("Still and source edit timings currently apply to graphics")
    evidence = args.evidence.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    randomizer = random.Random(11661)
    with (evidence / "trials.jsonl").open("w", buffering=1) as log:
        for phase in phases:
            # Warm the package/project caches before timing. This first export is logged separately.
            for tool in args.tools:
                row = measure(args.workspace, evidence, tool, args.case, f"preflight-{phase}", 0)
                log.write(json.dumps(row) + "\n")
                print(tool, row["phase"], row.get("error", "validated"), flush=True)
            for iteration in range(1, args.blocks + 1):
                order = randomizer.sample(args.tools, len(args.tools))
                for tool in order:
                    row = measure(args.workspace, evidence, tool, args.case, phase, iteration)
                    log.write(json.dumps(row) + "\n")
                    print(tool, phase, iteration, row["renderMs"], row.get("error", "passed"), flush=True)


if __name__ == "__main__":
    main()
