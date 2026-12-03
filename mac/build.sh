#!/bin/bash
# Builds "Planner Menu" (the menu bar helper), puts it in your Applications
# folder and opens it. Run it again any time to rebuild after a change.
# Needs Apple's free command line tools (xcode-select --install). No Apple
# developer account, no fees: apps you build on your own Mac just run.
set -euo pipefail
cd "$(dirname "$0")"

if ! xcrun --find swiftc >/dev/null 2>&1; then
  echo "Apple's command line tools aren't installed yet."
  echo "Run:  xcode-select --install"
  echo "then run ./build.sh again."
  exit 1
fi

APP="build/Planner Menu.app"
rm -rf build
mkdir -p "$APP/Contents/MacOS"
echo "Building Planner Menu…"
xcrun swiftc -O -parse-as-library -swift-version 5 \
  -target "$(uname -m)-apple-macos12.0" \
  -framework AppKit \
  PlannerMenu/*.swift -o "$APP/Contents/MacOS/PlannerMenu"
cp Info.plist "$APP/Contents/Info.plist"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true

DEST="$HOME/Applications"
mkdir -p "$DEST"
pkill -x PlannerMenu 2>/dev/null || true
sleep 0.5
rm -rf "$DEST/Planner Menu.app"
cp -R "$APP" "$DEST/"
open "$DEST/Planner Menu.app"
echo "Done. Look for the calendar icon in your menu bar (top right)."
