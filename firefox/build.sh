#!/bin/sh
# Packs the add-on into planner-firefox.zip (upload it to addons.mozilla.org › "On your own" to sign).
cd "$(dirname "$0")/src" && rm -f ../planner-firefox.zip && zip -q -r ../planner-firefox.zip . -x '.*' && echo "built firefox/planner-firefox.zip"
