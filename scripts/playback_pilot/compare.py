"""Run paired MP4/HLS trials in the SundayRoll tvOS playback probe."""

import argparse
import json
import subprocess
import time
from pathlib import Path


APP = "app.sundayroll.playback-probe"
FILES = {"mp4": "single-720p.mp4", "hls": "master.m3u8"}


def run_trial(device, base, profile, clip, media):
    token = f"{clip}-{media}-{time.time_ns()}"
    url = f"{base}/{profile}/{token}/{clip}/{FILES[media]}"
    container = subprocess.check_output(
        ["xcrun", "simctl", "get_app_container", device, APP, "data"], text=True
    ).strip()
    result_file = Path(container) / "Documents" / f"result-{token}.json"
    subprocess.run(["xcrun", "simctl", "launch", "--terminate-running-process",
                    device, APP, url], check=True, stdout=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 62
        while time.monotonic() < deadline:
            if result_file.exists():
                result = json.loads(result_file.read_text())
                return {"profile": profile, "clip": clip, "media": media, **result}
            time.sleep(0.25)
        return {"profile": profile, "clip": clip, "media": media,
                "result": "missing-probe-output"}
    finally:
        subprocess.run(["xcrun", "simctl", "terminate", device, APP],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device")
    parser.add_argument("output", type=Path)
    parser.add_argument("--base", default="http://127.0.0.1:8787")
    parser.add_argument("--profiles", nargs="+", choices=("steady", "limited", "dip"), default=["steady", "limited"])
    parser.add_argument("--clips", nargs="+", default=["clip-1", "clip-2", "clip-3"])
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True)
    with (output / "results.jsonl").open("w") as report:
        for profile in args.profiles:
            for index, clip in enumerate(args.clips):
                # Alternate which format goes first between consecutive clips.
                order = ("hls", "mp4") if index % 2 else ("mp4", "hls")
                for media in order:
                    entry = run_trial(args.device, args.base, profile, clip, media)
                    line = json.dumps(entry, sort_keys=True)
                    print(line, flush=True)
                    report.write(line + "\n")
                    report.flush()


if __name__ == "__main__":
    main()
