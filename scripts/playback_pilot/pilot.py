"""Prepare and serve a local, opt-in SundayRoll playback comparison."""

import argparse
import http.server
import json
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit


QUALITIES = ((720, 2600, 3000), (1080, 5200, 6000))
SEGMENT_SECONDS = 4
PROFILES = {"steady": (15, 15), "limited": (3.7, 3.7), "dip": (15, 3.7)}
MIME = {".mp4": "video/mp4", ".m4s": "video/iso.segment", ".m3u8": "application/vnd.apple.mpegurl"}


def ffmpeg(*args, cwd):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", *args], cwd=cwd, check=True)


def info(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_data", "-of", "json", str(path)
    ]))["streams"]


def encode(source, target, height, bitrate, maxrate, seconds, video):
    input_options = []
    video_filter = f"fps=30,scale=-2:{height},setsar=1"
    color_options = []
    if video.get("color_transfer") in ("arib-std-b67", "smpte2084"):
        # Use the Mac's VideoToolbox color conversion for 10-bit HDR inputs.
        width = round(video["width"] * height / video["height"] / 2) * 2
        input_options = ["-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld"]
        video_filter = (
            f"fps=30,scale_vt=w={width}:h={height}:color_matrix=bt709:"
            "color_primaries=bt709:color_transfer=bt709,hwdownload,format=p010le,format=yuv420p,setsar=1"
        )
        color_options = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
    ffmpeg(
        *input_options, "-i", str(source), "-t", str(seconds), "-map", "0:v:0", "-map", "0:a:0?",
        "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn",
        "-vf", video_filter, *color_options,
        "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
        "-profile:v", "high", "-level:v", "4.1", "-threads:v", "4",
        "-b:v", f"{bitrate}k", "-maxrate", f"{maxrate}k", "-bufsize", f"{2 * maxrate}k",
        "-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", str(target), cwd=target.parent,
    )


def package(source, destination):
    destination.mkdir()
    ffmpeg(
        "-i", str(source), "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy",
        "-f", "hls", "-hls_time", str(SEGMENT_SECONDS), "-hls_playlist_type", "vod",
        "-hls_segment_type", "fmp4", "-hls_flags", "independent_segments",
        "-hls_segment_filename", "part-%03d.m4s", "index.m3u8", cwd=destination,
    )
    streams = info(source)
    video = next(s for s in streams if s["codec_type"] == "video")
    header = re.search(r"^00000000:\s+([0-9a-f]{4})\s+([0-9a-f]{4})", video["extradata"], re.M)
    config = "".join(header.groups())
    assert config.startswith("01"), "Expected an AVC decoder configuration record"
    codecs = "avc1." + config[2:]
    if any(s["codec_type"] == "audio" for s in streams):
        codecs += ",mp4a.40.2"
    playlist = (destination / "index.m3u8").read_text()
    durations = [float(n) for n in re.findall(r"#EXTINF:([\d.]+)", playlist)]
    sizes = [(destination / name).stat().st_size for name in playlist.splitlines() if name and not name.startswith("#")]
    average = round(8 * sum(sizes) / sum(durations))
    # Bound the actual peak conservatively, including very short final segments.
    peak = round(8 * max(size / duration for size, duration in zip(sizes, durations)))
    return (
        f'#EXT-X-STREAM-INF:BANDWIDTH={peak},AVERAGE-BANDWIDTH={average},'
        f'RESOLUTION={video["width"]}x{video["height"]},FRAME-RATE=30.000,CODECS="{codecs}"\n'
        f"{destination.name}/index.m3u8"
    )


def prepare(inputs, root, seconds):
    root.mkdir(parents=True, exist_ok=True)
    for number, source in enumerate(inputs, 1):
        source = source.resolve(strict=True)
        clip = root / f"clip-{number}"
        if clip.exists():
            raise SystemExit(f"Already exists: {clip}")
        video = next(s for s in info(source) if s["codec_type"] == "video")
        rotation = int(next((s.get("rotation", 0) for s in video.get("side_data_list", []) if "rotation" in s), 0))
        if video["height"] < 1080 or video["width"] <= video["height"] or rotation % 180:
            raise SystemExit(f"Clip {number} needs a landscape source of at least 1080p")
        with TemporaryDirectory(dir=root) as staging:
            build = Path(staging) / "clip"
            build.mkdir()
            variants = []
            for height, bitrate, maxrate in QUALITIES:
                mp4 = build / "single-720p.mp4" if height == 720 else Path(staging) / "high.mp4"
                encode(source, mp4, height, bitrate, maxrate, seconds, video)
                variants.append(package(mp4, build / f"{height}p"))
            (build / "master.m3u8").write_text(
                "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n" + "\n".join(variants) + "\n"
            )
            build.rename(clip)
        mp4_size = (clip / "single-720p.mp4").stat().st_size
        hls_size = sum(p.stat().st_size for p in clip.rglob("*") if p.is_file()) - mp4_size
        print(f"{clip.name}: MP4 {mp4_size:,} bytes, HLS {hls_size:,} bytes", flush=True)


class Pacer:
    def __init__(self, profile):
        self.rates = PROFILES[profile]
        self.started = self.next_time = time.monotonic()
        self.lock = threading.Lock()

    def wait(self, size):
        with self.lock:
            now = time.monotonic()
            rate = self.rates[0 if now - self.started < 7 else 1]
            self.next_time = max(self.next_time, now) + size * 8 / (rate * 1_000_000)
            end = self.next_time
        time.sleep(max(0, end - time.monotonic()))


def byte_range(header, size):
    if not header:
        return 0, size - 1, 200
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
    if match:
        first, last = match.groups()
        if first:
            start, end = int(first), min(int(last), size - 1) if last else size - 1
        elif last and int(last):
            start, end = max(0, size - int(last)), size - 1
        else:
            raise ValueError("Empty range")
        if 0 <= start <= end < size:
            return start, end, 206
    raise ValueError("Invalid range")


def serve(root, port):
    paths = {}
    lock = threading.Lock()

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_HEAD(self):
            self.media(head=True)

        def do_GET(self):
            self.media()

        def media(self, head=False):
            match = re.fullmatch(
                r"/(steady|limited|dip)/([a-zA-Z0-9_-]+)/(clip-\d+)/"
                r"(single-720p\.mp4|master\.m3u8|(?:720p|1080p)/(?:index\.m3u8|init\.mp4|part-\d+\.m4s))",
                urlsplit(self.path).path,
            )
            if match is None:
                self.send_error(404)
                return
            profile, trial, clip, resource = match.groups()
            path = root / clip / resource
            if not path.is_file():
                self.send_error(404)
                return
            with path.open("rb") as source:
                size = path.stat().st_size
                try:
                    start, end, status = byte_range(self.headers.get("Range"), size)
                except ValueError:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                    return
                self.send_response(status)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(end - start + 1))
                self.send_header("Content-Type", MIME[path.suffix])
                self.send_header("Cache-Control", "no-store")
                if status == 206:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.end_headers()
                if head:
                    return
                if path.suffix == ".m3u8" or path.name == "init.mp4":
                    self.wfile.write(source.read(end - start + 1))
                    return
                with lock:
                    key = (profile, trial)
                    if key not in paths:
                        paths[key] = Pacer(profile)
                    pacer = paths[key]
                source.seek(start)
                remaining = end - start + 1
                try:
                    while remaining:
                        chunk = source.read(min(remaining, 32 * 1024))
                        if not chunk:
                            break
                        pacer.wait(len(chunk))
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass

    with http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"Pilot server listening at http://127.0.0.1:{server.server_port}", flush=True)
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    build = sub.add_parser("prepare")
    build.add_argument("root", type=Path)
    build.add_argument("inputs", type=Path, nargs="+")
    build.add_argument("--seconds", type=int, default=35)
    host = sub.add_parser("serve")
    host.add_argument("root", type=Path)
    host.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()
    if args.operation == "prepare":
        if any(shutil.which(executable) is None for executable in ("ffmpeg", "ffprobe")):
            parser.error("ffmpeg and ffprobe are required")
        prepare(args.inputs, args.root.resolve(), args.seconds)
    else:
        serve(args.root.resolve(), args.port)


if __name__ == "__main__":
    main()
