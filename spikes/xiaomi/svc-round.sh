#!/bin/sh
# The services probe page in one browser ($1 = firefox | chrome): tap, turn, home, back, turn, tap, turn.
# The page writes every event; the system's rotation and screen hold are read alongside. Rotation put back.
S="$(cd "$(dirname "$0")" && pwd)/out"; mkdir -p "$S"
export MSYS_NO_PATHCONV=1
B=$1; [ "$B" = firefox ] && PKG=org.mozilla.firefox ACT=org.mozilla.firefox/.App || PKG=com.android.chrome ACT=com.android.chrome/com.google.android.apps.chrome.Main
locked() { adb shell dumpsys window | grep -q "isKeyguardShowing=true"; }
hold() { adb shell dumpsys window | grep -oE "mHoldScreenWindow=.*" | sed 's/Window{[0-9a-f]* u0 //'; }
plocks() { adb shell dumpsys power | grep -iE "SCREEN_(BRIGHT|DIM)_WAKE_LOCK|FULL_WAKE_LOCK" | grep -i "$PKG" | sed 's/^ *//' | head -3; }
rot() { adb shell dumpsys window displays | grep -oE "mRotation=[0-9]" | head -1; }
shot() { adb shell screencap -p /sdcard/sim-$1.png; adb pull /sdcard/sim-$1.png "$S/$1.png" >/dev/null 2>&1; adb shell rm /sdcard/sim-$1.png; }
tap_text() {
  adb shell rm -f /sdcard/sim-ui.xml; adb shell uiautomator dump /sdcard/sim-ui.xml >/dev/null 2>&1
  adb pull /sdcard/sim-ui.xml "$S/ui.xml" >/dev/null 2>&1; adb shell rm -f /sdcard/sim-ui.xml
  b=$(grep -oE "text=\"$1\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" "$S/ui.xml" | grep -oE "\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]" | head -1)
  [ -z "$b" ] && return 1
  set -- $(echo "$b" | tr '[],' '   ')
  adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )); echo "  tapped '$1'"
}
AUTO=$(adb shell settings get system accelerometer_rotation); USER=$(adb shell settings get system user_rotation)
restore() { adb shell settings put system user_rotation $USER; adb shell settings put system accelerometer_rotation $AUTO; }
trap restore EXIT
turn() { adb shell settings put system accelerometer_rotation 0; adb shell settings put system user_rotation 1; sleep 2.5; echo "  system turned: $(rot)"; restore; sleep 1.5; }

i=0; while locked; do i=$((i+1)); [ $i -gt 90 ] && { echo "still locked, giving up"; exit 1; }; sleep 2; done
adb reverse tcp:5190 tcp:5190 >/dev/null
echo "== $B"
adb shell "am start -a android.intent.action.VIEW -d 'http://localhost:5190/services?$B$(date +%s)' $PKG" >/dev/null; sleep 4
tap_text "Stay in Firefox"; sleep 2
adb shell input tap 540 540; sleep 6
echo "tap 1: hold=[$(hold)] power=[$(plocks)] $(rot)"; turn
adb shell input keyevent KEYCODE_HOME; sleep 2.5
adb shell am start -n $ACT >/dev/null 2>&1; sleep 4
echo "back: hold=[$(hold)] power=[$(plocks)] $(rot)"; turn
adb shell input tap 540 540; sleep 6
echo "tap 2: hold=[$(hold)] power=[$(plocks)] $(rot)"; turn
shot svc-$B
echo "rotation after: auto=$(adb shell settings get system accelerometer_rotation) user=$(adb shell settings get system user_rotation) $(rot)"
adb reverse --remove tcp:5190
