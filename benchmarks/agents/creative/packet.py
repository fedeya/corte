#!/usr/bin/env python3
"""Build a blind review packet from audited, eligible MP4 deliveries."""

import argparse
import csv
import json
from pathlib import Path
import random
import secrets
import subprocess


def blind(source, target):
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-i", source, "-map", "0:v:0", "-map", "0:a:0",
        "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1",
        "-c", "copy", "-movflags", "+faststart", target,
    ], check=True, timeout=120)
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", target, "-f", "null", "-",
    ], check=True, timeout=120)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("deliveries", type=Path, help="JSON array with brief, tool, attempt and paths to initial/revision")
    parser.add_argument("packet", type=Path, help="New directory to give raters")
    parser.add_argument("key", type=Path, help="New private JSON file outside the packet")
    args = parser.parse_args()
    packet, key = args.packet.resolve(), args.key.resolve()
    if key.is_relative_to(packet) or key.exists():
        parser.error("The ID key must be a new file outside the packet")
    deliveries = json.loads(args.deliveries.read_text())
    packet.mkdir(parents=True, exist_ok=False)
    clips = packet / "clips"
    clips.mkdir()
    ids = []
    private = {}
    for delivery in deliveries:
        code = secrets.token_hex(4)
        brief = delivery["brief"]
        events = [brief, code]
        for phase in ("initial", "revision"):
            source = delivery.get(phase)
            if source is not None:
                relative = f"clips/{code}-{phase}.mp4"
                blind(source, packet / relative)
                events.append(relative)
            else:
                events.append("")
        if any(events[2:]):
            ids.append(events)
        private[code] = delivery
    random.SystemRandom().shuffle(ids)
    with (packet / "clips.csv").open("x", newline="") as index:
        writer = csv.writer(index)
        writer.writerow(["brief", "clip_id", "initial", "revision"])
        writer.writerows(ids)
    with (packet / "ratings.csv").open("x", newline="") as ratings:
        csv.writer(ratings).writerow([
            "anonymous_rater", "brief", "phase", "clip_id",
            "publishable", "brief_adherence", "legibility", "motion_and_pacing", "audio", "finish",
        ])
    with (packet / "preferences.csv").open("x", newline="") as preferences:
        csv.writer(preferences).writerow([
            "anonymous_rater", "brief", "phase", "clip_a", "clip_b", "preference_or_tie",
        ])
    with key.open("x") as file:
        json.dump(private, file, indent=2)


if __name__ == "__main__":
    main()
