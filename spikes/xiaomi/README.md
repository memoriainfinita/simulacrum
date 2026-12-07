# Xiaomi drafts (2026-12-06)

Hand-run helpers from the Firefox for Android session. Not part of the e2e suite. Outputs go to `out/` (ignored).

- `probe-server.mjs`: serves `probe/index.html` (API list), `probe/services.html` (full screen, orientation and wake lock event log) and `probe/answer.html` (answers a pairing offer from `#<code>` like the app and logs ICE, DTLS and channel states with in-page times; `?hold` keeps the central's candidates back, `?offer` makes the offer instead and takes the answer from `/mailbox`) on 127.0.0.1:5190. Needs `adb reverse tcp:5190 tcp:5190`.
- `svc-round.sh firefox|chrome`: opens `/services` on the phone, taps, turns the screen through the system, goes Home and back, and reads the screen hold and power locks. Puts the rotation settings back.
- `join-url.sh firefox|chrome [offer-file]`: opens `?join&as=actor&mute#<offer>` on `localhost:5182` (`adb reverse tcp:5182 tcp:5181`), then runs `grab-answer.sh`. The offer comes from the central's pairing dialog (`[data-code]`), saved to `out/offer.txt` by default.
- `grab-answer.sh`: polls `uiautomator dump` until the join page shows its answer code, writes it to `out/answer.txt`; stops on "Could not connect".
- `decode-sdp.mjs <code-file>`: prints the candidate and ICE lines of a pairing code.
- `ui.mjs`: lists what is on the phone's screen by `uiautomator dump`; `ui.mjs tap "<exact text>"` taps the one node with that text or description; `ui.mjs key BACK`. Drives other apps (the Android file picker) without blind taps. A file pushed by `adb push` into Download cannot be read when picked from the Downloads root; pick it through the picker's search.
