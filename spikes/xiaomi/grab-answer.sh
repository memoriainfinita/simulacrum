#!/bin/sh
# Polls the phone's screen until the join page shows its answer code; writes it to answer.txt with the time seen.
S="$(cd "$(dirname "$0")" && pwd)/out"; mkdir -p "$S"
export MSYS_NO_PATHCONV=1
rm -f "$S/answer.txt"
i=0
while [ $i -lt 240 ]; do
  i=$((i+1))
  adb shell rm -f /sdcard/sim-ui.xml
  adb shell uiautomator dump /sdcard/sim-ui.xml >/dev/null 2>&1
  adb pull /sdcard/sim-ui.xml "$S/ui.xml" >/dev/null 2>&1
  code=$(grep -oE 'text="[A-Za-z0-9_~.-]{200,}"' "$S/ui.xml" | head -1 | sed 's/^text="//; s/"$//')
  if [ -n "$code" ]; then
    printf '%s' "$code" > "$S/answer.txt"
    echo "answer seen at $(date +%H:%M:%S), ${#code} chars"
    exit 0
  fi
  grep -q "Could not connect" "$S/ui.xml" && { echo "failed screen at $(date +%H:%M:%S)"; exit 1; }
  sleep 0.5
done
echo "no answer after polling"; exit 1
