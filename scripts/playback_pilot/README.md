# SundayRoll Apple TV playback pilot

This experiment compares a fast-start 720p MP4 with adaptive HLS at 720p and 1080p. The 720p video and audio are encoded once and remuxed into HLS, so the 720p picture and bitrate are the same in both modes. No files are generated for the library unless explicitly supplied. The original files are read-only inputs, and the production app, API, and video worker are unchanged.

## Run locally on a Mac

Use FFmpeg, ffprobe, Xcode, and a booted tvOS Simulator. Choose a few landscape clips with sources of at least 1080p and at least 22 seconds of video. Copy private clips into a scratch directory outside the repository. The pilot uses 30 fps H.264/AAC and brings HDR sources into SDR using VideoToolbox on the Mac. It does not evaluate HDR or 4K playback quality.

```bash
scratch=$(mktemp -d)
python3 scripts/playback_pilot/pilot.py prepare "$scratch/media" \
  /path/to/source-1.mov /path/to/source-2.mov /path/to/source-3.mp4
bash scripts/playback_pilot/build_probe.sh "$scratch"
xcrun simctl list devices booted
xcrun simctl install "$tvos_simulator_udid" "$scratch/SundayRollPlaybackProbe.app"
python3 scripts/playback_pilot/pilot.py serve "$scratch/media"
```

In a second terminal, run the paired trials with the same scratch path and simulator UDID.

```bash
python3 scripts/playback_pilot/compare.py "$tvos_simulator_udid" "$scratch/comparison"
```

The server binds to loopback and only serves the prepared pilot files. The probe reports when the playhead first advances, pauses in playhead progress of at least 250 ms, and the resolution played during the first 20 seconds. The default test runs both formats at 15 Mbps and 3.7 Mbps. Alternating the order across clips reduces the effect of the first run. Pass `--profiles dip` to try a speed drop after seven seconds. The result file is `comparison/results.jsonl`.

The local server caps throughput. It does not simulate Wi-Fi interference, packet loss, or production routing. A physical Apple TV and the hosted delivery path still need a separate check before any rollout. Stop the server and remove the scratch copies once no further runs are needed.
