#!/usr/bin/env python3
"""Seed a bad source trim, run independent repair sessions, and score delivery and diagnosis."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from calibrate import ARMS, HERE, session

FIXTURES = HERE.parent / "comparison"
SOURCES = {
    "corte": ("FootageFilm.ts", "FootageFilm.ts", ('from: "2 seconds"', 'to: "6 seconds"')),
    "fframes": ("fframes-footage.rs", "src/lib.rs", ("FROM: f32 = 2.0", "TO: f32 = 6.0")),
    "hyperframes": ("footage.html", "index.html", ('data-playback-start="2"',)),
    "remotion": ("remotion-footage.mjs", "remotion-footage.mjs", ("from = 2 * fps", "to = 6 * fps")),
    "general": ("diagnosis-general.sh", "film.sh", ("recording_start=2", "recording_end=6")),
}
DELIVERY = {
    "corte": './render FootageFilm.ts --output out/film.mp4',
    "fframes": './render -o out/film.mp4',
    "hyperframes": './render --fps 30 --output out/film.mp4',
    "remotion": './render remotion-footage.mjs Footage out/film.mp4 --public-dir=assets',
    "general": './render film.sh out/film.mp4',
}


def grade(movie):
    if not movie.is_file():
        return ["missing MP4"]
    result = subprocess.run(["bun", HERE / "check.ts", "footage", "initial", movie], capture_output=True)
    if not result.stdout:
        return ["checker could not decode delivery"]
    return [item["name"] for item in json.loads(result.stdout)["assertions"] if not item["pass"]]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def clone(source, target):
    if sys.platform == "darwin":
        subprocess.run(["cp", "-cR", source, target], check=True, capture_output=True)
    else:
        shutil.copytree(source, target, symlinks=True)


def render(project, log):
    env = {**os.environ, "CI": "true", "HYPERFRAMES_NO_TELEMETRY": "1", "HYPERFRAMES_NO_UPDATE_CHECK": "1"}
    cargo = project / ".bench/cargo"
    if cargo.is_dir():
        env.update(CARGO_HOME=str(cargo), CARGO_NET_OFFLINE="true")
    with log.open("w") as handle:
        subprocess.run(["bash", "delivery.sh"], cwd=project, env=env, stdout=handle,
                       stderr=subprocess.STDOUT, timeout=180, check=True)


def prepare(baseline, root, arm, attempt):
    project = root / "projects" / f"{arm}-diagnosis-{attempt}"
    project.parent.mkdir(parents=True, exist_ok=True)
    clone(baseline / arm, project)
    shutil.copyfile(HERE / "diagnosis.md", project / "REPAIR.md")
    shutil.copyfile(HERE / "briefs/footage.md", project / "BRIEF.md")
    fixture, relative, tokens = SOURCES[arm]
    source = project / relative
    shutil.copyfile((HERE if arm == "general" else FIXTURES) / fixture, source)
    if arm == "fframes":
        shutil.copyfile(HERE / "diagnosis-fframes-main.rs", project / "src/main.rs")
    if arm == "general":
        source.chmod(0o755)
    (project / "delivery.sh").write_text("#!/usr/bin/env bash\nset -euo pipefail\nmkdir -p out\nexec " + DELIVERY[arm] + "\n")
    output = project / "out"
    output.mkdir(exist_ok=True)
    movie = output / "film.mp4"
    if movie.exists():
        raise ValueError(f"{arm}: use an unrendered baseline project")
    render(project, output / "reference.log")
    failures = grade(movie)
    if failures:
        raise ValueError(f"{arm}: the clean baseline failed {failures}")
    movie.rename(output / "reference.mp4")
    (output / "reference.log").unlink()
    wrong_start = 3 if attempt % 2 == 1 else 1
    original = source.read_text()
    broken = original
    for token, before in zip(tokens, (2, 6)):
        if original.count(token) != 1:
            raise ValueError(f"{arm}: fixture must contain one {token!r}")
        prefix, _, suffix = token.rpartition(str(before))
        broken = broken.replace(token, f"{prefix}{before + wrong_start - 2}{suffix}")
    source.write_text(broken)
    render(project, output / "broken.log")
    failed_before = grade(movie)
    if "footage 1 picture" not in failed_before or any(label in failed_before for label in ("format", "duration", "length", "cut to blue")):
        raise ValueError(f"{arm}: unexpected seeded failures {failed_before}")
    movie.rename(output / "before.mp4")
    (output / "reference.mp4").unlink()
    # A project's commit history would reveal the clean source.
    metadata = project / ".git"
    if metadata.exists() or metadata.is_symlink():
        metadata.rename(root / f"{arm}-history-{attempt}")
    subprocess.run(["git", "init", "-q"], cwd=project, check=True)
    subprocess.run(["git", "add", "-A"], cwd=project, check=True)
    subprocess.run(["git", "-c", "user.name=benchmark", "-c", "user.email=benchmark@localhost",
                    "commit", "-qm", "broken starter"], cwd=project, check=True)
    return {"wrongSourceIn": wrong_start, "failedBefore": failed_before, "startingSourceSha256": digest(source)}


def trial(root, arm, attempt):
    run = f"{arm}-diagnosis-{attempt}"
    project = root / "projects" / run
    log = root / "logs" / run
    log.mkdir(parents=True, exist_ok=False)
    row = {"tool": arm, "attempt": attempt, **json.loads((root / f"{run}.json").read_text())}
    asset = project / "assets/demo.mp4"
    original = digest(asset)
    row.update(session(project, log / "repair.log", arm, "repair",
                       task="Read README.md, BRIEF.md and REPAIR.md. Diagnose and repair the existing film."))
    row["failed"] = grade(project / "out/film.mp4")
    row["assetsUnchanged"] = asset.is_file() and digest(asset) == original
    try:
        note = json.loads((project / "DIAGNOSIS.json").read_text())
        row["diagnosisPassed"] = (
            note.get("sourceInBefore") == row["wrongSourceIn"] and note.get("sourceInAfter") == 2
            and isinstance(note.get("rootCause"), str) and bool(note["rootCause"].strip())
        )
    except (OSError, ValueError, AttributeError):
        row["diagnosisPassed"] = False
    row["passed"] = row["delivered"] and row["assetsUnchanged"] and not row["failed"]
    (log / "result.json").write_text(json.dumps(row) + "\n")
    print(run, row, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("--attempts", type=int, default=2)
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--run-only", action="store_true")
    parser.add_argument("--collect", action="store_true")
    args = parser.parse_args()
    if args.attempts < 1:
        parser.error("--attempts must be positive")
    if args.prepare_only and args.run_only:
        parser.error("Choose only one of --prepare-only or --run-only")
    root = args.workspace.resolve()
    if args.collect:
        for attempt in range(1, args.attempts + 1):
            for arm in ARMS:
                run = f"{arm}-diagnosis-{attempt}"
                log = root / "logs" / run
                row = json.loads((log / "result.json").read_text())
                project = root / "projects" / run
                rebuilt = root / "replay" / run
                replay = rebuilt / "out/score.json"
                row["replayPassed"] = replay.exists() and json.loads(replay.read_text())["passed"]
                asset = rebuilt / "assets/demo.mp4"
                saved_asset = subprocess.check_output(
                    ["git", "show", "HEAD:assets/demo.mp4"], cwd=project
                )
                row["replayAssetsUnchanged"] = asset.is_file() and digest(asset) == hashlib.sha256(saved_asset).hexdigest()
                if row["diagnosisPassed"]:
                    row["diagnosis"] = json.loads((project / "DIAGNOSIS.json").read_text())
                for line in (log / "repair.jsonl").read_text().splitlines():
                    event = json.loads(line)
                    if event.get("type") == "turn.completed":
                        row["usage"] = event["usage"]
                print(json.dumps(row, separators=(",", ":")))
        return
    for attempt in range(1, args.attempts + 1):
        if not args.run_only:
            for arm in ARMS:
                row = prepare(args.baseline.resolve(), root, arm, attempt)
                (root / f"{arm}-diagnosis-{attempt}.json").write_text(json.dumps(row))
        if not args.prepare_only:
            with ThreadPoolExecutor(max_workers=len(ARMS)) as pool:
                list(pool.map(lambda arm: trial(root, arm, attempt), ARMS))


if __name__ == "__main__":
    main()
