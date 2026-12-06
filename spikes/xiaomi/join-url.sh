#!/bin/sh
# Opens the join page with the PC's offer in the address ($1 = firefox | chrome), as actor, then waits for the answer code.
S="$(cd "$(dirname "$0")" && pwd)/out"; mkdir -p "$S"
export MSYS_NO_PATHCONV=1
[ "$1" = firefox ] && PKG=org.mozilla.firefox || PKG=com.android.chrome
OFFER=$(cat "${2:-$S/offer.txt}")
echo "open $(date +%H:%M:%S)"
adb shell "am start -a android.intent.action.VIEW -d 'http://localhost:5182/?join&as=actor&mute#$OFFER' $PKG" >/dev/null
sh "$(dirname "$0")/grab-answer.sh"
