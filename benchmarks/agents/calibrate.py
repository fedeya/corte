#!/usr/bin/env python3
"""Run a common Codex brief on five isolated, preinstalled benchmark projects."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import signal
import subprocess
import time

ARMS = {
    "corte": "corte",
    "fframes": "fframes",
    "hyperframes": "HyperFrames",
    "remotion": "Remotion",
    "general": "general-purpose tools without a video framework",
}
REPO = Path(__file__).resolve().parents[2]
HERE = REPO / "benchmarks" / "agents"
BUDGET = 480


def session(project, log, arm, phase, task=None):
    task = task or (
        "Read README.md and BRIEF.md, and make the editable film."
        if phase == "initial"
        else "Read README.md, BRIEF.md and REVISION.md, and apply the revision to the editable film."
    )
    prompt = (
        f"You are working on a film with {ARMS[arm]}. Work only in {project}. {task} "
        "Use only local docs and installed tools. Do not access the internet, other projects, "
        "agents or skills; do not edit supplied assets or ./render. "
        "Leave editable source and a runnable delivery.sh at the project root. "
        "Running bash delivery.sh must call ./render and make out/film.mp4 from source. "
        "Render and inspect the result before finishing."
    )
    env = {"CI": "true"}
    if arm == "fframes" and (project / ".bench/cargo").is_dir():
        env.update(CARGO_HOME=str(project / ".bench/cargo"), CARGO_NET_OFFLINE="true")
    if arm == "hyperframes":
        hf = project / "node_modules/.bin/hyperframes"
        browser = subprocess.check_output(
            [hf, "browser", "path"], text=True, cwd=project,
            env={**os.environ, "HYPERFRAMES_NO_TELEMETRY": "1", "HYPERFRAMES_NO_UPDATE_CHECK": "1"},
        ).strip()
        env.update(
            HYPERFRAMES_NO_TELEMETRY="1", HYPERFRAMES_NO_UPDATE_CHECK="1", HYPERFRAMES_RENDER_LOCK="off",
            HYPERFRAMES_CACHE_DIR=str(project / ".bench/hyperframes"), HYPERFRAMES_BROWSER_PATH=browser,
        )
    args = [
        "codex", "exec", "--ignore-user-config", "--ephemeral", "--enable", "skip_host_skill_discovery",
        "--disable", "plugins", "--disable", "apps", "--disable", "multi_agent", "--sandbox", "workspace-write",
        "--json", "--color", "never", "-c", 'approval_policy="never"', "-c", 'web_search="disabled"',
        "-c", "project_doc_max_bytes=0", "-c", "cloud.skills.enabled=false", "-c", "skills.bundled.enabled=false",
        "-c", "sandbox_workspace_write.network_access=true", "-c", 'shell_environment_policy.inherit="core"',
        "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"',
    ]
    for key, value in env.items():
        args.extend(("-c", f"shell_environment_policy.set.{key}={json.dumps(value)}"))
    started = time.monotonic_ns()
    with log.with_suffix(".jsonl").open("w") as output, log.with_suffix(".stderr").open("w") as error:
        with subprocess.Popen([*args, prompt], cwd=project, stdin=subprocess.DEVNULL, stdout=output,
                              stderr=error, start_new_session=True) as process:
            try:
                code = process.wait(timeout=BUDGET)
                status = "completed" if code == 0 else "runner_failed"
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                code, status = None, "timeout"
    delivered = (project / "out/film.mp4").is_file() and (project / "delivery.sh").is_file()
    return {
        "status": status, "code": code, "ms": (time.monotonic_ns() - started) // 1_000_000,
        "delivered": delivered,
    }


def run(root, arm, brief, iteration):
    name = f"{arm}-{brief}-{iteration}"
    project = root / "projects" / name
    logs = root / "logs" / name
    logs.mkdir()
    initial = project / "out/film.mp4"
    if not (project / "BRIEF.md").is_file() or initial.exists():
        (logs / "initial.json").write_text(json.dumps({
            "status": "missing_or_used_project", "delivered": False, "passed": False,
        }))
        return
    for phase in ("initial", "revision"):
        row = session(project, logs / f"{phase}.log", arm, phase)
        if row["delivered"]:
            command = (["python3", HERE / "caption_mix.py", "check", phase, initial] if brief == "captions"
                       else ["bun", HERE / "check.ts", brief, phase, initial])
            checker = subprocess.run(command, capture_output=True)
            (logs / f"{phase}-checks.json").write_bytes(checker.stdout)
            row["passed"] = checker.returncode == 0
        else:
            row["passed"] = False
        (logs / f"{phase}.json").write_text(json.dumps(row))
        print(name, phase, row, flush=True)
        if phase == "initial":
            if not row["passed"]:
                break
            subprocess.run([HERE / "revise.sh", brief, project], cwd=REPO, check=True)
            initial.rename(project / "out/delivered-original.mp4")


def collect(root, brief, iterations):
    """Write the planned attempts, including skipped phases and rebuild failures."""
    for iteration in range(1, iterations + 1):
        plan = json.loads((root / f"planned-{brief}-{iteration}.json").read_text())
        for name in plan:
            arm, _, _ = name.split("-")
            logs = root / "logs" / name
            for phase in ("initial", "revision"):
                status = logs / f"{phase}.json"
                checks = logs / f"{phase}-checks.json"
                replay = root / "replay" / f"{name}-{phase}" / "out/score.json"
                events = logs / f"{phase}.jsonl"
                row = {"brief": brief, "tool": arm, "phase": phase, "attempt": iteration, "passed": False}
                if status.exists():
                    row.update(json.loads(status.read_text()))
                else:
                    initial = logs / "initial.json"
                    blocked = phase == "revision" and initial.exists() and not json.loads(initial.read_text()).get("passed")
                    row.update(status="skipped_after_invalid_initial" if blocked else "missing", delivered=False, passed=False)
                row["replayPassed"] = replay.exists() and json.loads(replay.read_text())["passed"]
                assertions = json.loads(checks.read_text())["assertions"] if checks.exists() and checks.stat().st_size else []
                row["failed"] = [item["name"] for item in assertions if not item["pass"]]
                if brief == "captions":
                    row["checks"] = assertions
                if events.exists():
                    shell_calls = 0
                    for line in events.read_text().splitlines():
                        event = json.loads(line)
                        if event["type"] == "turn.completed":
                            row["usage"] = event["usage"]
                        if event["type"] == "item.completed" and event["item"]["type"] == "command_execution":
                            shell_calls += 1
                    row["shellCalls"] = shell_calls
                print(json.dumps(row, separators=(",", ":")))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("brief", choices=("dialogue", "beat", "footage", "captions"))
    parser.add_argument("--iteration", type=int, default=1)
    parser.add_argument("--collect", action="store_true", help="Print recorded trials from iteration 1 through --iteration")
    args = parser.parse_args()
    root = args.workspace.resolve()
    if args.iteration < 1:
        parser.error("--iteration must be positive")
    if args.collect:
        collect(root, args.brief, args.iteration)
        return
    (root / "logs").mkdir(exist_ok=True)
    plan = [f"{arm}-{args.brief}-{args.iteration}" for arm in ARMS]
    with (root / f"planned-{args.brief}-{args.iteration}.json").open("x") as file:
        json.dump(plan, file)
    with ThreadPoolExecutor(max_workers=len(ARMS)) as pool:
        list(pool.map(lambda arm: run(root, arm, args.brief, args.iteration), ARMS))


if __name__ == "__main__":
    main()
