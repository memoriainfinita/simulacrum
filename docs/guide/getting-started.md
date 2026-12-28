# Getting started

## Home

![Home: no projects yet, the example project and the Join a scene card](img/home.png)

Open https://memoriainfinita.github.io/simulacrum/ in Chrome on a PC. Home lists:

- **Recent**: the projects kept in this browser. Each card opens the project in the editor; **Play on this device** plays it at full screen here, and its menu (**Actions for…**) has the rest
- **New project**, **Open file** (a `.simulacrum` file) and **Import** (brings one or more `.simulacrum` files into the list without opening them)
- **Examples**: "This Is Not a Test", a scene with two phones and a TV: Leo texts his sister Maya, calls her, the network drops and an emergency alert takes over the phones and the TV. **Watch the demo** makes a copy with its media and plays back, by itself, a recorded rehearsal of the scene in the Operator layout: the actors typing and calling, the operator's switches. A notice at the top says what it is; at the end it offers **Watch again** and **Rehearse**, which leaves the scene at 00:00 to try it yourself. **Open as a copy** makes a copy in this browser and opens it; the example stays as it is. Its media are copied while the editor is already open, which shows how far it has got. **Play on this device** makes the copy and plays it at full screen here
- **Is this device joining a scene?** (**Join a scene** on a phone or a tablet): how a phone, a tablet or another PC joins a scene that is running on the central device: paste **The central's code**, choose **Actor** or **Operator**, and **Join** (see [On set](on-set.md)). On a phone or a tablet this card comes first

## The editor

![The editor with the example playing: the chat between the two phones and the TV on the stage, the map, the inspector and the timeline](img/editor.png)

Along the top:

- The scene (**Scene 1** in the example), the devices of the scene as tabs, and **+ Device**
- The layouts, **Scene**, **Editing** and **Operator**, each with a tip on what it is for; below 1440 px wide, a list
- **Devices…**: everything for the real devices (see [On set](on-set.md)); with devices connected it says how many
- **Undo**, **Redo** and **History**
- **Project**: Home, new, open, duplicate, export and import, trash, settings, and the shoot: **Devices…**, **Scene sheet…**, **Export clean video…**
- **Panels**: which panels are shown, the previews of each device, and the layouts (**Scene**, **Editing**, **Operator**, plus any saved with **Save current layout…**)

The panels: **Stage** (a live preview of every device, in rows where each takes the width its screen's shape asks), **Map**, **Screen**, **Inspector**, **Timeline**, **System**, **Operator**, **Takes**, **Media**, **Variables** and **Tracking**. Each can be moved, grouped with others or hidden from its tab's menu. The layout belongs to you, not to the project.

## Play the flow

On the **Timeline**, **Start** runs the scene clock and every preview on the Stage plays its flow: the time signals fire, messages arrive, overlays appear. **Stop** pauses it, **Restart** goes back to 00:00, and **Jump to** puts the previews at an instant (also by tapping the ruler).

Under each preview, while the clock runs, a line says what it waits for: a touch on an element (marked with a dashed outline), typing and Enter, a key, an operator's command or variable, a message, a medium ending. Nothing on the real devices shows it.

The **Operator** layout, with no device connected, is a rehearsal: its panel drives the previews. In the example, **Start**, then switch off **network up** and switch on **emergency alert**: the call drops and the alert takes over the phones and the TV.

Once the clock has started, the previews take touches and keys, as the device would: with the mouse, a tap, a long press (held) or a swipe (dragged) on a phone or a tablet, and clicks, the wheel and the pointer on a PC. Keys go to the preview you pressed last, which shows a ring; Tab leaves it. **Back**, above a phone or a tablet, is the system's Back button. At 00:00, before **Start**, they take nothing: each attempt begins at the take's initial state. While an attempt is recorded, what you do there goes into it (see [Timeline and takes](timeline-and-takes.md)).

To be the actor at full screen on one device, with no operator, use **Play on this device** on the project's card on Home: choose the scene and the device, go through the checks, and **Enter the simulation**. The clock starts on entering.

To go further:

- Change the screens and what they do: [Screens and flow](screens-and-flow.md)
- Shoot with real devices: [On set](on-set.md)
