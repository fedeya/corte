#!/usr/bin/env python3
"""Measure runtime variants and the cost of a localized source edit with and without caching."""

import argparse
import json
import os
from pathlib import Path
import random
import signal
import shutil
import subprocess
import time

from run import ACCENTS, SOURCE, TOOLS, render_command, validate

VARIANTS = ("#EF8354", "#74A4EA", "#DB82C5", "#80D76B", "#F0D263")
HERE = Path(__file__).resolve().parent
ENV = {**os.environ, "CI": "true", "HYPERFRAMES_NO_UPDATE_CHECK": "1", "HYPERFRAMES_NO_TELEMETRY": "1"}


def execute(command, project, log, env=ENV):
    started = time.monotonic()
    result = subprocess.run(command, cwd=project, env=env, capture_output=True, text=True, timeout=120)
    elapsed = round((time.monotonic() - started) * 1000)
    log.write_text(result.stdout + result.stderr)
    if result.returncode != 0:
        raise ValueError(f"exit {result.returncode}; see {log.name}")
    return elapsed, result.stdout


def prepare_variants(workspace, evidence):
    remotion = workspace / "remotion"
    bundle = evidence / "remotion-bundle"
    shutil.copyfile(HERE / "VariantFilm.ts", workspace / "corte/VariantFilm.ts")
    rust = (HERE / "fframes.rs").read_text().replace(
        'pub fn new(_: &FilmMedia, _: &str) -> Self {\n        Self { accent: "#EF8354".to_owned() }',
        'pub fn new(_: &FilmMedia, accent: &str) -> Self {\n        Self { accent: accent.to_owned() }',
    )
    (workspace / "fframes/src/lib.rs").write_text(rust)
    hyperframes = (HERE / "index.html").read_text().replace(
        '<html lang="en">',
        """<html lang="en" data-composition-variables='[{"id":"accent","type":"string","label":"Accent","default":"#EF8354"}]'>""",
    ).replace(
        'Math.round(time * video.fps)), "#EF8354")',
        'Math.round(time * video.fps)), window.__hyperframes?.getVariables().accent ?? "#EF8354")',
    )
    (workspace / "hyperframes/index.html").write_text(hyperframes)
    times = {}
    times["fframes"], _ = execute(
        ["cargo", "build", "--locked", "--release"], workspace / "fframes", evidence / "fframes-setup.log",
    )
    times["remotion"], _ = execute(
        ["node_modules/.bin/remotion", "bundle", "remotion.mjs", "--out-dir", bundle],
        remotion, evidence / "remotion-setup.log",
    )
    (evidence / "preparation.json").write_text(json.dumps(times) + "\n")
    return bundle


def variant_command(tool, output, accent, props, bundle):
    if tool == "corte":
        return ["./render", "VariantFilm.ts", "--silent", "--input", props, "--output", output, "--json"]
    if tool == "fframes":
        return ["./target/release/film", "render", "--title", accent, "-o", output]
    command = render_command(tool, output, "graphics")
    if tool == "hyperframes":
        return [*command, "--variables-file", props]
    command[1] = bundle
    return [*command, "--props", props]


def variants(workspace, evidence, blocks, record):
    bundle = prepare_variants(workspace, evidence)
    inputs = {}
    for accent in VARIANTS:
        props = evidence / f"{accent[1:]}.json"
        props.write_text(json.dumps({"accent": accent}) + "\n")
        inputs[accent] = props
    randomizer = random.Random(11661)
    for block in range(blocks + 1):
        for tool in randomizer.sample(TOOLS, len(TOOLS)):
            row = {"tool": tool, "case": "graphics", "phase": "variants", "block": block, "variants": []}
            for accent, props in inputs.items():
                output = evidence / f"{block}-{tool}-{accent[1:]}.mp4"
                command = variant_command(tool, output, accent, props, bundle)
                variant = {"accent": accent}
                try:
                    variant["renderMs"], _ = execute(command, workspace / tool, output.with_suffix(".log"))
                    variant.update(validate(str(output), accent))
                except (ValueError, OSError, subprocess.SubprocessError) as error:
                    variant["error"] = str(error)
                row["variants"].append(variant)
            row["passed"] = all("error" not in item for item in row["variants"])
            row["renderMs"] = sum(item.get("renderMs", 0) for item in row["variants"])
            record(row)


def family_rss(root):
    rows = subprocess.check_output(["ps", "-axo", "pid=,ppid=,rss="], text=True, timeout=3)
    children = {}
    sizes = {}
    for line in rows.splitlines():
        pid, parent, kib = map(int, line.split())
        children.setdefault(parent, []).append(pid)
        sizes[pid] = kib
    pending = [root]
    total = 0
    while pending:
        pid = pending.pop()
        total += sizes.get(pid, 0)
        pending.extend(children.get(pid, ()))
    return total


def with_memory_samples(command, project, env, output, errors, timeout):
    deadline = time.monotonic() + timeout
    peak = 0
    with subprocess.Popen(
        command, cwd=project, env=env, stdout=output, stderr=errors, stdin=subprocess.DEVNULL,
        start_new_session=True,
    ) as process:
        try:
            while process.poll() is None and time.monotonic() < deadline:
                peak = max(peak, family_rss(process.pid))
                try:
                    process.wait(timeout=0.125)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
    return process.returncode, peak


def browser_variants(workspace, evidence, blocks, record):
    project = workspace / "remotion"
    bundle = evidence / "remotion-bundle"
    script = project / "remotion-variant-batch.mjs"
    shutil.copyfile(HERE / script.name, script)
    prepared_ms, _ = execute(
        ["node_modules/.bin/remotion", "bundle", "remotion.mjs", "--out-dir", bundle],
        project, evidence / "remotion-setup.log",
    )
    randomizer = random.Random(11661)
    for block in range(blocks + 1):
        for mode in randomizer.sample(("restarted", "retained"), 2):
            directory = evidence / f"{block}-{mode}"
            directory.mkdir()
            row = {"tool": "remotion", "case": "graphics", "phase": mode, "block": block,
                   "bundleMs": prepared_ms, "variants": [], "peakFamilyRssKiB": 0}
            with (directory / "timings.jsonl").open("w") as output, (directory / "render.log").open("w") as log:
                started = time.monotonic()
                row["exit"], row["peakFamilyRssKiB"] = with_memory_samples(
                    ["node", script.name, mode, bundle, directory, *VARIANTS],
                    project, ENV, output, log, timeout=180,
                )
                row["renderMs"] = round((time.monotonic() - started) * 1000)
            timings = {}
            for line in (directory / "timings.jsonl").read_text().splitlines():
                if line.startswith('{"accent":'):
                    item = json.loads(line)
                    timings[item["accent"]] = item["renderMs"]
            for accent in VARIANTS:
                result = {"accent": accent}
                try:
                    result["renderMs"] = timings[accent]
                    result.update(validate(directory / f"{accent[1:]}.mp4", accent))
                except (KeyError, ValueError, OSError, subprocess.SubprocessError) as error:
                    result["error"] = str(error).replace(str(evidence), "<evidence>")
                row["variants"].append(result)
            row["passed"] = row["exit"] == 0 and all("error" not in item for item in row["variants"])
            record(row)


def incremental(workspace, evidence, blocks, record):
    project = workspace / "corte"
    source = project / "ClosingFilm.ts"
    original = (HERE / SOURCE["corte"]).read_text().replace(
        'rectangles(h.reads.time.frame, "#EF8354")',
        'rectangles(h.reads.time.frame, h.reads.time.frame < 240 ? "#EF8354" : "#EF8354")',
    )
    modified = original.replace(f': "{ACCENTS[0]}")', f': "{ACCENTS[1]}")')
    randomizer = random.Random(11661)
    for block in range(1, blocks + 1):
        seed = evidence / f"{block}-seed.mp4"
        env = {**ENV, "CORTE_CACHE": str(evidence / f"cache-{block}")}
        command = ["./render", source.name, "--silent", "--json", "--output"]
        source.write_text(original)
        elapsed, _ = execute([*command, seed, "--incremental"], project, seed.with_suffix(".log"), env)
        validate(str(seed), ACCENTS[0])
        record({"tool": "corte", "case": "graphics", "phase": "seed-cache", "block": block, "renderMs": elapsed, "passed": True})
        for phase in randomizer.sample(("full-edit", "incremental-edit"), 2):
            source.write_text(original)
            output = evidence / f"{block}-{phase}.mp4"
            row = {"tool": "corte", "case": "graphics", "phase": phase, "block": block}
            args = [*command, output]
            if phase == "incremental-edit":
                args.append("--incremental")
            try:
                started = time.monotonic()
                source.write_text(modified)
                _, stdout = execute(args, project, output.with_suffix(".log"), env)
                row["renderMs"] = round((time.monotonic() - started) * 1000)
                row.update(validate(str(output), *ACCENTS))
                row["incremental"] = json.loads(stdout).get("incremental")
            except (ValueError, OSError, subprocess.SubprocessError) as error:
                row["error"] = str(error)
            row["passed"] = "error" not in row
            record(row)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path, help="disposable graphics projects created by setup.sh")
    parser.add_argument("evidence", type=Path)
    parser.add_argument("case", choices=("variants", "incremental", "browser-variants"))
    parser.add_argument("--blocks", type=int, default=6)
    args = parser.parse_args()
    if args.blocks < 1:
        parser.error("--blocks must be positive")
    evidence = args.evidence.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    with (evidence / "trials.jsonl").open("w", buffering=1) as log:
        def record(row):
            log.write(json.dumps(row) + "\n")
            print(row["tool"], row["phase"], row["block"], row["renderMs"] if row["passed"] else "failed", flush=True)

        measure = {"variants": variants, "incremental": incremental, "browser-variants": browser_variants}[args.case]
        measure(args.workspace.resolve(), evidence, args.blocks, record)


if __name__ == "__main__":
    main()
