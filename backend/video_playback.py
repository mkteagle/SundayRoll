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
from threading import Lock
import time

import throttle
import video_preview

ROOT = Path(os.environ.get("KINDRED_PLAYBACK_CACHE", "/app/cache/video-playback"))
CACHE_BYTES = 20 * 1024**3
RESERVE_BYTES = 2 * 1024**3
# Keep a rendition available during playback even if another job fills the cache.
ACTIVE_SECONDS = 6 * 60 * 60
RETRY_SECONDS = 24 * 60 * 60
QUICK_SOURCE_BYTES = 128 * 1024**2
PREWARM_TIMEOUT = 90
_space_lock = Lock()
_reserved_space = {}
HDR_TRANSFERS = {"arib-std-b67", "smpte2084"}
HDR_TO_SDR = (
    "zscale=transfer=linear:npl=100,format=gbrpf32le,zscale=primaries=bt709,"
    "tonemap=mobius:desat=0,zscale=transfer=bt709:matrix=bt709:range=limited"
)
SDR_TAGS = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]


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
        try:
            os.utime(job, None)
            return
        except FileNotFoundError:
            pass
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
    if hdr:
        scale += f",{HDR_TO_SDR}"
    return [
        "ffmpeg", "-nostdin", "-v", "error", "-threads", "2", "-i", str(source),
        "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
        "-filter_threads", "2", "-vf", scale, *(SDR_TAGS if hdr else ()), "-fpsmax", "30",
        "-c:v", "libx264", "-preset", "veryfast", "-threads:v", "2", "-pix_fmt", "yuv420p",
        "-crf", "23", "-maxrate", "2400k", "-bufsize", "2400k", "-g", "60",
        "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", str(destination),
    ]


def hardware_command(source: Path, destination: Path, device: str, stream: dict) -> list[str] | None:
    if (stream.get("codec_name") not in ("h264", "hevc")
            or stream.get("sample_aspect_ratio") not in ("1:1", "0:1", "N/A", None)
            or any(item.get("rotation") for item in stream.get("side_data_list", []))):
        return None
    width, height = stream.get("width", 0), stream.get("height", 0)
    if min(width, height) < 2:
        return None
    bound_width, bound_height = (1280, 720) if width >= height else (720, 1280)
    scale = min(1, bound_width / width, bound_height / height)
    width, height = int(width * scale) // 2 * 2, int(height * scale) // 2 * 2
    if min(width, height) < 2:
        return None
    hdr = stream.get("color_transfer") in HDR_TRANSFERS
    filters = f"scale_vaapi=w={width}:h={height}:format={'p010' if hdr else 'nv12'}"
    if hdr:
        filters += f",hwdownload,format=p010le,{HDR_TO_SDR},format=nv12,hwupload"
    return [
        "ffmpeg", "-nostdin", "-v", "error", "-init_hw_device", f"vaapi=playback:{device}",
        "-filter_hw_device", "playback", "-hwaccel", "vaapi", "-hwaccel_output_format", "vaapi",
        "-noautorotate", "-i", str(source),
        "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
        "-filter_threads", "2", "-vf", filters, *(SDR_TAGS if hdr else ()), "-fpsmax", "30",
        "-c:v", "h264_vaapi", "-b:v", "1400k", "-maxrate", "2400k", "-bufsize", "2400k", "-g", "60",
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
    with _space_lock:
        if not make_room(required + sum(_reserved_space.values()), evict=evict):
            return
        _reserved_space[key] = required
    try:
        details = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "V:0", "-show_entries",
            "stream=codec_name,width,height,sample_aspect_ratio,color_transfer:stream_side_data=rotation",
            "-of", "json", str(source),
        ], text=True, timeout=30))
        stream = next(iter(details.get("streams") or ()), {})
        hdr = stream.get("color_transfer") in HDR_TRANSFERS

        with tempfile.TemporaryDirectory(dir=ROOT, suffix=".encoding") as staging:
            temporary = Path(staging) / "video.mp4"
            timeout = 3600 if evict else PREWARM_TIMEOUT
            device = os.environ.get("KINDRED_PLAYBACK_VAAPI_DEVICE")
            hardware = hardware_command(source, temporary, device, stream) if device else None
            if hardware:
                try:
                    video_preview.render(hardware, temporary, timeout=timeout)
                except (OSError, subprocess.SubprocessError, video_preview.VideoPreviewError):
                    temporary.unlink(missing_ok=True)
                    print("[playback] hardware encode unavailable for this file; using software", flush=True)
            if not temporary.is_file():
                video_preview.render(playback_command(source, temporary, hdr), temporary, timeout=timeout)
            if source_key(photo_id, source) != key:
                return
            if temporary.stat().st_size >= original_size:
                skipped.touch()
                return
            with _space_lock:
                temporary.replace(ROOT / f"{key}.mp4")
    finally:
        with _space_lock:
            _reserved_space.pop(key)


def pending(main, *, prewarm: bool):
    if prewarm:
        storage = main.LocalStorageProvider(main.PHOTO_STORAGE_ROOT)
        for row in main.db_query("""
            SELECT p.id::text AS photo_id, pc.provider_key
            FROM photos p
            JOIN photo_copies pc ON pc.photo_id=p.id AND pc.provider='nas' AND pc.status='available'
            WHERE p.media_kind='video' AND pc.byte_size <= %s
              AND (p.duration_seconds IS NULL OR p.duration_seconds <= %s)
            ORDER BY COALESCE(p.taken_at, '0001-01-01'::timestamptz) DESC, p.id DESC LIMIT 24
        """, (QUICK_SOURCE_BYTES, PREWARM_TIMEOUT)):
            source = storage.resolve_local_path(row["provider_key"])
            if source:
                try:
                    key = source_key(row["photo_id"], source)
                except FileNotFoundError:
                    continue
                yield row["photo_id"], source, key, False
        return

    jobs = [(job.stat().st_mtime_ns, job) for job in ROOT.glob("*.json")]
    for _, job in sorted(jobs, reverse=True):
        try:
            data = json.loads(job.read_text())
            yield data["photo_id"], Path(data["source"]), job.stem, True
        except (OSError, ValueError, TypeError, KeyError) as error:
            print(f"[playback] invalid job {job.stem}: {type(error).__name__}", flush=True)
            job.unlink(missing_ok=True)


async def encode(photo_id, source, key, requested):
    try:
        await asyncio.to_thread(prepare, photo_id, source, key, evict=requested)
    except (OSError, subprocess.SubprocessError, video_preview.VideoPreviewError) as error:
        marker = "skip" if requested else "prewarm-skip"
        (ROOT / f"{key}.{marker}").touch()
        print(f"[playback] {photo_id}: {type(error).__name__}", flush=True)
    finally:
        if requested:
            (ROOT / f"{key}.json").unlink(missing_ok=True)


async def run(main):
    """Reserve a playback slot for smaller requests while a large video encodes."""
    if not main.PHOTO_STORAGE_ROOT or os.environ.get("KINDRED_APP_REVIEW") == "1":
        return
    slots: dict[bool, tuple[str, asyncio.Task]] = {}
    next_prewarm = 0
    ROOT.mkdir(parents=True, exist_ok=True)
    for path in ROOT.glob("*.encoding"):
        shutil.rmtree(path)
    while True:
        try:
            for large, (_, task) in list(slots.items()):
                if task.done():
                    del slots[large]
                    task.result()
            for photo_id, source, key, requested in pending(main, prewarm=False):
                if any(key == active_key for active_key, _ in slots.values()):
                    continue
                if cached(key) or (ROOT / f"{key}.skip").exists():
                    (ROOT / f"{key}.json").unlink(missing_ok=True)
                    continue
                try:
                    large = source.stat().st_size > QUICK_SOURCE_BYTES
                except FileNotFoundError:
                    (ROOT / f"{key}.json").unlink(missing_ok=True)
                    continue
                if large in slots:
                    continue
                await throttle.wait_for_capacity()
                slots[large] = key, asyncio.create_task(encode(photo_id, source, key, requested))
                if len(slots) == 2:
                    break
            if time.monotonic() >= next_prewarm:
                next_prewarm = time.monotonic() + 300
                for pattern in ("*.skip", "*.prewarm-skip"):
                    for path in ROOT.glob(pattern):
                        if time.time() - path.stat().st_mtime >= RETRY_SECONDS:
                            path.unlink()
                if not slots:
                    for photo_id, source, key, requested in pending(main, prewarm=True):
                        if cached(key) or any((ROOT / f"{key}.{marker}").exists() for marker in ("skip", "prewarm-skip")):
                            continue
                        await throttle.wait_for_capacity()
                        slots[False] = key, asyncio.create_task(encode(photo_id, source, key, requested))
                        break
        except Exception as error:
            # A transient catalog/cache failure must not cancel the Flickr loops.
            print(f"[playback] queue unavailable: {type(error).__name__}", flush=True)
        await asyncio.sleep(10)
