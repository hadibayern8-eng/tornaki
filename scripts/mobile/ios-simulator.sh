#!/usr/bin/env bash
# iOS Simulator setup for the manual iOS smoke workflow (.github/workflows/ios-simulator.yml).
# macOS only. Every wait is bounded. Subcommands:
#   boot             create and boot "$SIMULATOR_DEVICE" on "$SIMULATOR_RUNTIME"; UDID in $OUT/simulator-udid
#   install-expo-go  download Expo Go $EXPO_GO_VERSION (simulator build), verify $EXPO_GO_SHA256, install
#   collect          final screenshot and the simulator's recent Expo Go log lines
#   cleanup          shut down and delete the simulator
set -euo pipefail

OUT="${OUT:-.local/ci}"
mkdir -p "$OUT"
UDID_FILE="$OUT/simulator-udid"

# Runs a command in the background and fails if it is still running after $1 seconds.
bounded() {
  local seconds=$1
  shift
  "$@" &
  local pid=$!
  local waited=0
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$seconds" ]; then
      kill "$pid" 2>/dev/null || true
      echo "Timed out after ${seconds}s: $*" >&2
      return 1
    fi
    sleep 2
    waited=$((waited + 2))
  done
  wait "$pid"
}

# Prints the identifier of the first entry in `simctl list <kind> -j` whose name matches exactly.
identifier() {
  xcrun simctl list "$1" -j | node -e '
    const [kind, name] = process.argv.slice(1);
    const list = JSON.parse(require("fs").readFileSync(0, "utf8"))[kind];
    const hit = list.find((entry) => entry.name === name && entry.isAvailable !== false);
    if (!hit) { console.error(`No available ${kind} named "${name}"`); process.exit(1); }
    console.log(hit.identifier);
  ' "$1" "$2"
}

case "${1:-}" in
  boot)
    runtime=$(identifier runtimes "$SIMULATOR_RUNTIME")
    devicetype=$(identifier devicetypes "$SIMULATOR_DEVICE")
    udid=$(xcrun simctl create "Tornaki smoke" "$devicetype" "$runtime")
    echo "$udid" >"$UDID_FILE"
    echo "Simulator $udid: $SIMULATOR_DEVICE, $SIMULATOR_RUNTIME ($runtime)"
    xcrun simctl boot "$udid"
    bounded 300 xcrun simctl bootstatus "$udid" -b
    ;;
  install-expo-go)
    udid=$(cat "$UDID_FILE")
    archive="$OUT/Expo-Go-$EXPO_GO_VERSION.tar.gz"
    curl -fsSL --retry 3 -o "$archive" \
      "https://github.com/expo/expo-go-releases/releases/download/Expo-Go-$EXPO_GO_VERSION/Expo-Go-$EXPO_GO_VERSION.tar.gz"
    echo "$EXPO_GO_SHA256  $archive" | shasum -a 256 -c -
    # The archive holds the contents of the .app bundle at its root.
    app="$OUT/ExpoGo.app"
    rm -rf "$app" && mkdir -p "$app"
    tar -xzf "$archive" -C "$app"
    bounded 180 xcrun simctl install "$udid" "$app"
    xcrun simctl get_app_container "$udid" host.exp.Exponent >/dev/null
    rm -rf "$app" "$archive"
    # Informational: the version Expo currently recommends for this SDK.
    curl -fsS https://api.expo.dev/v2/versions/latest |
      node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")).data.sdkVersions["58.0.0"]; console.log(`Expo recommends Expo Go ${s.iosClientVersion} for SDK 58; installed ${process.argv[1]}`)' \
        "$EXPO_GO_VERSION" || true
    ;;
  collect)
    udid=$(cat "$UDID_FILE" 2>/dev/null || true)
    [ -n "$udid" ] || exit 0
    xcrun simctl io "$udid" screenshot "$OUT/final-screen.png" || true
    bounded 120 sh -c "xcrun simctl spawn '$udid' log show --last 20m --style compact \
      --predicate 'process == \"Expo Go\"' > '$OUT/expo-go.log'" || true
    ;;
  cleanup)
    udid=$(cat "$UDID_FILE" 2>/dev/null || true)
    [ -n "$udid" ] || exit 0
    xcrun simctl shutdown "$udid" || true
    xcrun simctl delete "$udid" || true
    ;;
  *)
    echo "usage: $0 boot|install-expo-go|collect|cleanup" >&2
    exit 2
    ;;
esac
