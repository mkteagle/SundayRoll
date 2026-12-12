import asyncio
import json
import shutil
import subprocess
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest

import video_playback

PHOTO = "deadbeef-0000-4000-8000-deadbeef0000"
URL = f"/photos/{PHOTO}/local?variant=original"
TOKEN = "test+session"


def test_hardware_rendition_preserves_portrait_geometry_and_tone_maps_hdr(tmp_path):
    original = tmp_path / "original.mov"
    destination = tmp_path / "original.mp4"
    stream = {"width": 1728, "height": 2304, "codec_name": "hevc", "color_transfer": "arib-std-b67"}
    command = video_playback.hardware_command(original, destination, "/dev/dri/renderD128", stream)
    assert command is not None and "h264_vaapi" in command
    filters = command[command.index("-vf") + 1]
    assert filters.startswith("scale_vaapi=w=720:h=960:format=p010,")
    assert video_playback.HDR_TO_SDR in filters
    assert command[command.index("-color_trc") + 1] == "bt709"

    stream["side_data_list"] = [{"rotation": 90}]
    assert video_playback.hardware_command(original, destination, "/dev/dri/renderD128", stream) is None


def test_small_playback_request_starts_while_a_large_encode_is_running(tmp_path, monkeypatch):
    cache = tmp_path / "playback"
    large, small = tmp_path / "large.mov", tmp_path / "small.mov"
    large.write_bytes(b"x" * 80)
    small.write_bytes(b"x" * 32)
    monkeypatch.setattr(video_playback, "ROOT", cache)
    monkeypatch.setattr(video_playback, "QUICK_SOURCE_BYTES", 64)

    async def exercise():
        large_started, small_started = asyncio.Event(), asyncio.Event()

        async def wait_for_capacity():
            pass

        async def encode(_photo_id, source, _key, _requested):
            if source == large:
                large_started.set()
                await asyncio.Future()
            else:
                await large_started.wait()
                small_started.set()

        monkeypatch.setattr(video_playback, "encode", encode)
        monkeypatch.setattr(video_playback.throttle, "wait_for_capacity", wait_for_capacity)
        large_key = video_playback.source_key(PHOTO, large)
        small_key = video_playback.source_key(PHOTO, small)
        video_playback.enqueue(PHOTO, small, small_key)
        video_playback.enqueue(PHOTO, large, large_key)
        worker = asyncio.create_task(video_playback.run(SimpleNamespace(PHOTO_STORAGE_ROOT=str(tmp_path))))
        try:
            await asyncio.wait_for(small_started.wait(), timeout=1)
            assert (cache / f"{large_key}.json").exists()
        finally:
            worker.cancel()
            with pytest.raises(asyncio.CancelledError):
                await worker

    asyncio.run(exercise())


@pytest.fixture
def library(tmp_path, monkeypatch):
    import main

    original = tmp_path / "original.mov"
    cache = tmp_path / "cache"
    cache.mkdir()
    monkeypatch.setattr(video_playback, "ROOT", cache)
    monkeypatch.setattr(video_playback, "RESERVE_BYTES", 0)
    monkeypatch.setattr(main, "PHOTO_STORAGE_ROOT", str(tmp_path))
    monkeypatch.setattr(main, "APP_REVIEW_READ_ONLY", False)
    monkeypatch.setattr(main, "db_query", lambda *_: [{
        "provider_key": original.name, "original_filename": "home.mov", "media_type": "video/quicktime",
    }])
    monkeypatch.setattr(main, "validate_session",
                        lambda token: {"user_id": "member"} if token == TOKEN else None)
    return TestClient(main.app), original, cache


@pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="FFmpeg required")
def test_playback_copy_preserves_audio_and_seeking_and_pins_the_representation(library, monkeypatch):
    client, original, cache = library
    monkeypatch.setenv("KINDRED_PLAYBACK_VAAPI_DEVICE", str(cache / "missing-render-device"))
    subprocess.run([
        "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30:duration=3",
        "-f", "lavfi", "-i", "sine=duration=3", "-c:v", "libx264", "-preset", "ultrafast",
        "-threads", "2", "-crf", "13", "-c:a", "aac", str(original),
    ], check=True, timeout=45)
    original_bytes = original.read_bytes()

    headers = {"Range": "bytes=0-31"}
    auto = URL + "&playback=auto"
    signed = auto + "&session_token=test%2Bsession"
    assert client.get(auto, headers=headers).status_code == 401
    assert not list(cache.iterdir())
    miss = client.get(signed, headers=headers, follow_redirects=False)
    assert miss.status_code == 307
    assert miss.headers["location"] == "?variant=original&session_token=test%2Bsession"
    key = video_playback.source_key(PHOTO, original)
    client.get(signed, headers=headers, follow_redirects=False)
    assert list(cache.glob("*.json")) == [cache / f"{key}.json"]

    job = video_playback.pending(None, prewarm=False)
    [(photo_id, source, pending_key, requested)] = list(job)
    assert (photo_id, source, pending_key, requested) == (PHOTO, original.resolve(), key, True)
    video_playback.prepare(photo_id, source, pending_key)
    rendition = video_playback.cached(key)
    assert rendition is not None
    assert rendition.stat().st_size < len(original_bytes)
    assert original.read_bytes() == original_bytes
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(rendition),
    ]))
    assert [(stream["codec_name"], stream.get("height")) for stream in probe["streams"]] == [
        ("h264", 720), ("aac", None),
    ]
    assert float(probe["format"]["duration"]) == pytest.approx(3, abs=0.1)
    rendition_bytes = rendition.read_bytes()
    assert rendition_bytes.index(b"moov") < rendition_bytes.index(b"mdat")

    original_range = client.get(URL.partition("?")[0] + miss.headers["location"], headers=headers)
    assert original_range.status_code == 206
    assert original_range.content == original_bytes[:32]
    hit = client.get(signed, headers=headers)
    assert hit.history[0].status_code == 307
    assert hit.url.params["playback"] == key
    assert hit.status_code == 206
    assert hit.headers["content-type"] == "video/mp4"
    assert hit.headers["content-range"] == f"bytes 0-31/{len(rendition_bytes)}"
    assert hit.content == rendition_bytes[:32]
    seek = client.get(str(hit.url), headers={"Range": "bytes=8192-8223"})
    assert seek.content == rendition_bytes[8192:8224]

    with original.open("ab") as handle:
        handle.write(b"replaced")
    assert client.get(str(hit.url), headers=headers).status_code == 404
    assert client.get(signed, headers=headers).content == original_bytes[:32]
