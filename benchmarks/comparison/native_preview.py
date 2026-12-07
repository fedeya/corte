#!/usr/bin/env python3
"""Time fframes's actual native preview window, verifying pixels from that window only."""

import argparse
import json
from pathlib import Path
import subprocess
import time

from run import ACCENTS
from workflows import ENV, execute


def measure(project, sampler, evidence, block, phase, accent, save=None):
    output = evidence / f"{block}-{phase}"
    row = {"tool": "fframes", "case": "graphics", "phase": phase, "block": block}
    started = time.clock_gettime_ns(time.CLOCK_MONOTONIC)
    try:
        if save is not None:
            save()
            row["buildMs"], _ = execute(
                ["cargo", "build", "--locked", "--release"], project, output.with_suffix(".build.log"),
            )
        with output.with_suffix(".player.log").open("w") as log, subprocess.Popen(
            ["./target/release/film", "preview", "6s", "--paused", "--mute"],
            cwd=project, env=ENV, stdout=log, stderr=log, stdin=subprocess.DEVNULL,
        ) as player:
            try:
                result = subprocess.run(
                    [sampler, str(player.pid), accent[1:], output.with_suffix(".png")],
                    capture_output=True, text=True, timeout=15,
                )
                if result.returncode:
                    raise ValueError(result.stderr.splitlines()[0] if result.stderr else "Capture failed")
                stamp = int(result.stdout.strip())
                row["renderMs"] = round((stamp - started) / 1_000_000)
                if row["renderMs"] <= 0:
                    raise ValueError("Capture and process clock origins did not match")
            finally:
                if player.poll() is None:
                    player.terminate()
                    try:
                        player.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        player.kill()
                        player.wait()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        row["error"] = str(error).replace(str(evidence), "<evidence>").replace(str(project), "<project>")
        row["renderMs"] = round((time.clock_gettime_ns(time.CLOCK_MONOTONIC) - started) / 1_000_000)
    row["passed"] = "error" not in row
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="disposable fframes graphics project")
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--blocks", type=int, default=6)
    args = parser.parse_args()
    if args.blocks < 0:
        parser.error("--blocks must be zero or greater")
    project, evidence = args.project.resolve(), args.evidence.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    sampler = evidence / "native-window"
    subprocess.run(["swiftc", "-O", "-parse-as-library", Path(__file__).with_name("native-window.swift"),
                    "-o", sampler], check=True)
    source = project / "src/lib.rs"
    original = source.read_text()
    initial = next(accent for accent in ACCENTS if accent in original)
    try:
        with (evidence / "trials.jsonl").open("w", buffering=1) as log:
            for block in range(args.blocks + 1):
                next_accent = ACCENTS[block % len(ACCENTS)]
                accent = ACCENTS[1 - ACCENTS.index(next_accent)]
                source.write_text(original.replace(initial, accent))
                execute(["cargo", "build", "--locked", "--release"], project, evidence / f"{block}-prepare.log")
                for row in (
                    measure(project, sampler, evidence, block, "native-open", accent),
                    measure(project, sampler, evidence, block, "native-after-edit", next_accent,
                            lambda: source.write_text(original.replace(initial, next_accent))),
                ):
                    print(json.dumps(row), file=log)
                    print(row, flush=True)
    finally:
        source.write_text(original)


if __name__ == "__main__":
    main()
