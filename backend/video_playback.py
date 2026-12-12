"""Prepare full-length, range-seekable playback copies outside the API process."""
from __future__ import annotations

import asyncio
from hashlib import sha256
from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile
import time

import throttle
import video_preview

ROOT = Path(os.environ.get("KINDRED_PLAYBACK_CACHE", "/app/cache/video-playback"))
CACHE_BYTES = 20 * 1024**3
RESERVE_BYTES = 2 * 1024**3
# Keep a rendition available during playback even if another job fills the cache.
ACTIVE_SECONDS = 6 * 60 * 60
RETRY_SECONDS = 24 * 60 * 60


def source_key(photo_id: str, source: Path) -> str:
    stat = source.stat()
    return sha256(f"v1\0{photo_id}\0{source}\0{stat.st_size}\0{stat.st_mtime_ns}\0{stat.st_ctime_ns}".encode()).hexdigest()


def cached(key: str, *, accessed: bool = False) -> Path | None:
    path = ROOT / f"{key}.mp4"
    try:
        stat = path.stat()
        if stat.st_size == 0:
            return None
        if accessed and time.time() - stat.st_atime > 60:
            os.utime(path, ns=(time.time_ns(), stat.st_mtime_ns))
    except FileNotFoundError:
        return None
    return path


def enqueue(photo_id: str, source: Path, key: str) -> None:
    """Publish the same job once, including across simultaneous range requests."""
    if (ROOT / f"{key}.skip").exists():
        return
    ROOT.mkdir(parents=True, exist_ok=True)
    job = ROOT / f"{key}.json"
    if job.exists():
        return
    with tempfile.NamedTemporaryFile(mode="w", dir=ROOT, suffix=".tmp") as handle:
        json.dump({"photo_id": photo_id, "source": str(source)}, handle)
        handle.flush()
        try:
            os.link(handle.name, job)
        except FileExistsError:
            pass


def playback_command(source: Path, destination: Path, hdr: bool) -> list[str]:
    # Fit landscape and portrait video without cropping or upscaling. FFmpeg
    # applies the source orientation before this filter.
    scale = (
        "scale=w='min(iw,if(gte(iw*sar,ih),1280,720))':"
        "h='min(ih,if(gte(iw*sar,ih),720,1280))':"
        "force_original_aspect_ratio=decrease:force_divisible_by=2"
    )
    color = []
    if hdr:
        scale += (
            ",zscale=transfer=linear:npl=100,format=gbrpf32le,zscale=primaries=bt709,"
            "tonemap=mobius:desat=0,zscale=transfer=bt709:matrix=bt709:range=limited"
        )
        color = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
    return [
        "ffmpeg", "-nostdin", "-v", "error", "-threads", "2", "-i", str(source),
        "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
        "-filter_threads", "2", "-vf", scale, *color, "-fpsmax", "30",
        "-c:v", "libx264", "-preset", "veryfast", "-threads:v", "2", "-pix_fmt", "yuv420p",
        "-crf", "23", "-maxrate", "2400k", "-bufsize", "2400k", "-g", "60",
        "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", str(destination),
    ]


def make_room(needed: int, *, evict: bool) -> bool:
    if needed > CACHE_BYTES:
        return False
    now = time.time()
    files = [(path.stat(), path) for path in ROOT.glob("*.mp4")]
    used = sum(stat.st_size for stat, _ in files)
    free = shutil.disk_usage(ROOT).free
    for stat, path in sorted(files, key=lambda entry: entry[0].st_atime):
        if used + needed <= CACHE_BYTES and free >= RESERVE_BYTES + needed:
            return True
        if not evict or now - path.stat().st_atime < ACTIVE_SECONDS:
            continue
        path.unlink()
        used -= stat.st_size
        free += stat.st_size
    return used + needed <= CACHE_BYTES and free >= RESERVE_BYTES + needed


def prepare(photo_id: str, source: Path, key: str, *, evict: bool = True) -> None:
    """Publish only a complete, smaller rendition of the current source."""
    skipped = ROOT / f"{key}.skip"
    if cached(key) or skipped.exists() or source_key(photo_id, source) != key:
        return
    original_size = source.stat().st_size
    duration = video_preview.probe_duration(source, timeout=30)
    if not duration:
        skipped.touch()
        return
    # Reserve space for the bitrate cap plus the MP4 index and faststart pass.
    required = int(duration * 340_000) + 2 * 1024**2
    if not make_room(required, evict=evict):
        return

    details = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "V:0", "-show_entries",
        "stream=color_transfer", "-of", "default=noprint_wrappers=1:nokey=1", str(source),
    ], text=True, timeout=30)
    hdr = details.strip() in {"arib-std-b67", "smpte2084"}

    with tempfile.TemporaryDirectory(dir=ROOT, suffix=".encoding") as staging:
        temporary = Path(staging) / "video.mp4"
        video_preview.render(playback_command(source, temporary, hdr), temporary, timeout=3600)
        if source_key(photo_id, source) != key:
            return
        if temporary.stat().st_size >= original_size:
            skipped.touch()
            return
        temporary.replace(ROOT / f"{key}.mp4")


def pending(main, *, prewarm: bool):
    for job in sorted(ROOT.glob("*.json"), key=lambda path: path.stat().st_mtime):
        try:
            data = json.loads(job.read_text())
            yield data["photo_id"], Path(data["source"]), job.stem, True
        except (ValueError, TypeError, KeyError) as error:
            print(f"[playback] invalid job {job.stem}: {type(error).__name__}", flush=True)
        finally:
            job.unlink(missing_ok=True)
    if prewarm:
        storage = main.LocalStorageProvider(main.PHOTO_STORAGE_ROOT)
        for row in main.db_query("""
            SELECT p.id::text AS photo_id, pc.provider_key
            FROM photos p
            JOIN photo_copies pc ON pc.photo_id=p.id AND pc.provider='nas' AND pc.status='available'
            WHERE p.media_kind='video'
            ORDER BY COALESCE(p.taken_at, '0001-01-01'::timestamptz) DESC, p.id DESC LIMIT 24
        """):
            source = storage.resolve_local_path(row["provider_key"])
            if source:
                try:
                    key = source_key(row["photo_id"], source)
                except FileNotFoundError:
                    continue
                yield row["photo_id"], source, key, False


async def run(main):
    """Run one low-priority encode at a time in the existing NAS video worker."""
    if not main.PHOTO_STORAGE_ROOT or os.environ.get("KINDRED_APP_REVIEW") == "1":
        return
    next_prewarm = 0
    while True:
        try:
            ROOT.mkdir(parents=True, exist_ok=True)
            prewarm = time.monotonic() >= next_prewarm
            if prewarm:
                next_prewarm = time.monotonic() + 300
                for path in ROOT.glob("*.skip"):
                    if time.time() - path.stat().st_mtime >= RETRY_SECONDS:
                        path.unlink()
                for path in ROOT.glob("*.encoding"):
                    shutil.rmtree(path)
            for photo_id, source, key, requested in pending(main, prewarm=prewarm):
                if not requested and any(ROOT.glob("*.json")):
                    break
                if cached(key) or (ROOT / f"{key}.skip").exists():
                    continue
                await throttle.wait_for_capacity()
                try:
                    await asyncio.to_thread(prepare, photo_id, source, key, evict=requested)
                except (OSError, subprocess.SubprocessError, video_preview.VideoPreviewError) as error:
                    (ROOT / f"{key}.skip").touch()
                    print(f"[playback] {photo_id}: {type(error).__name__}", flush=True)
        except Exception as error:
            # A transient catalog/cache failure must not cancel the Flickr loops.
            print(f"[playback] queue unavailable: {type(error).__name__}", flush=True)
        await asyncio.sleep(10)
