#!/bin/bash
set -euo pipefail
output=${1:?Pass a scratch directory for the simulator app}
root=$(cd -- "$(dirname -- "$0")" && pwd)
app="$output/SundayRollPlaybackProbe.app"
mkdir -p -- "$app"
sdk=$(xcrun --sdk appletvsimulator --show-sdk-path)
xcrun --sdk appletvsimulator swiftc -parse-as-library -target "$(uname -m)-apple-tvos17.0-simulator" \
  -sdk "$sdk" "$root/PlaybackProbe.swift" -o "$app/Probe"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key><string>SundayRoll Playback Probe</string>
  <key>CFBundleIdentifier</key><string>app.sundayroll.playback-probe</string>
  <key>CFBundleExecutable</key><string>Probe</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>AppleTVSimulator</string></array>
  <key>UIDeviceFamily</key><array><integer>3</integer></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>NSAppTransportSecurity</key><dict>
    <key>NSAllowsArbitraryLoads</key><true/>
  </dict>
</dict>
</plist>
PLIST
codesign --force --sign - "$app"
printf '%s\n' "$app"
