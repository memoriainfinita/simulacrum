# Timeline and takes

## Timeline

![The Timeline a few seconds in: the clock with the time of the fiction, Start, Stop, Restart, the take, Jump to, and a lane per device and one for variables](img/timeline.png)

The **Timeline** runs the scene clock. Under the clock is the time of the fiction at that instant (11:47 PM in the example); tap the clock to type an exact instant. **Start**, **Stop** and **Restart** run every preview together; **Jump to** and the ruler move them to an instant. Keyboard, with the focus on the panel: **K** starts and stops the clock, **G** goes to **Jump to**.

Each device has a lane with the screens it shows and when, and the variables have one of their own:

- The diamonds are scene-time signals: rules whose event is an instant of the scene. Drag one to move it, or select it to open its rule. **+ Signal** adds one at the clock's instant, on the device being edited
- The screens on a lane are worked out from the flow and cannot be edited there. One that waits for the actor ends in "until a touch"
- The thin bar under a lane shows the sounds playing

## Takes

![The Takes panel: the attempts of Take 1, with Record what the actor does on and attempt 1 marked Editor](img/takes.png)

The **Takes** panel (open it from **Panels**) lists the takes of the scene; **+ Take** adds one. Each take has:

- A name and a planned length. On a device the operator sees the length beside the clock, and the time past it in amber
- An initial state: the screen each device starts on and the value of each variable. **Use the current state** takes what the previews show at the clock's instant
- Notes, for the script supervisor and continuity: they go in the scene sheet, and on the Timeline (**Notes**, beside the take) and the Operator panel while it plays

The take the clock runs is the one chosen on the Timeline.

## Attempts

With **Record what the actor does** on, each **Start** from 00:00 records an attempt at the take, numbered, with what you do on the previews. "Kept as attempt 1" shows on the Timeline while it lasts, and says what the attempt is for; **Stop** pauses the clock and **Restart** closes the attempt. Each attempt is marked **Editor** (recorded in the editor) or **Device** (recorded on a real device that played it whole from 00:00).

For each attempt:

- **Replay** plays it back in the previews, up to where it ended
- **Download** gives the log of one device, as text
- **Clean video…** exports the video of one device in that attempt (see [Exports](exports.md))

The example comes with one attempt at **Take 1**, recorded in the editor: **Replay** it in **Takes** to see the whole scene play without touching anything.

If the flow changed since an attempt was recorded, it says so: the replay, or the video, may not match what was shot.
