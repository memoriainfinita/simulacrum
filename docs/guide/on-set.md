# On set

The PC with the editor is the **central** device. Phones, tablets and other PCs join it as **actors** (the device that is filmed) or as **operators** (a device that drives the scene). They connect directly over the local network, so all of them must be on the same Wi-Fi; nothing goes through a server.

Everything for the real devices is in one dialog: **Devices…** at the top of the editor, or **Project › Devices…**. It goes in the order of the shoot: the scene the devices follow, how to add a device, and the devices of the scene, each with where it stands and its next action. Without connecting anything, the editor already plays every device in its previews (see [Getting started](getting-started.md)).

## Pair a device

![Devices: the scene for the devices, the code for the device as a QR code, and the devices of the scene](img/pair.png)

1. **1. Code for the device**: a QR code and the same code as text, with **Copy code**.
2. On the phone, scan the QR code with the camera: it opens simulacrum and joins as actor. Without a camera, open simulacrum on it, paste the code in **The central's code** on Home, choose **Actor** or **Operator**, and **Join**.
3. The phone shows its own code, also as a QR code and as text.
4. **2. The device's code**: **Read with camera** reads that QR code, or paste the code; then **Connect**.

<p>
<img src="img/phone-answer.png" alt="The phone's answer, as a QR code and a code, waiting for the central to read it" width="260">
<img src="img/pair-connected.png" alt="Pair devices after connecting: the phone listed as actor, with its latency" width="520">
</p>

The dialog says what comes next and shows a fresh code for the next device. If the devices cannot see each other (a network that isolates its clients, an answer that took too long), both sides say why and what to do.

## Prepare the device

<p>
<img src="img/phone-device.png" alt="Which device are you? The devices of the scene, free or assigned" width="260">
<img src="img/phone-checks.png" alt="The checks of a phone: installed as an app, full screen, keep on, screen fit, fixed orientation, sound, persistent storage, calibration, works offline" width="260">
<img src="img/phone-ready.png" alt="The phone ready as Maya's phone, waiting for the central's scene" width="260">
</p>

On the device:

1. **Which device are you?**: choose its device in the scene.
2. **Checks**: what the shot needs from the device (full screen, keep the screen on, screen fit, fixed orientation, sound, persistent storage, works offline), each with its button. Calibration, with a camera in front, is optional. Installed as an app, the first **Back** does not leave full screen; installing needs the published site (https).
3. **Before shooting**: a list to go through by hand (do not disturb, notifications silenced, automatic brightness off, alarms off, battery charged).
4. Ready: the device says what it waits for: the scene, its activation, or nothing (**Ready: enter whenever you like, or wait for the operator to bring you in.**).

On a PC that joins as actor the checks are those of a PC: the pointer and keyboard lock, and no screen off or screen saver.

## Send the scene and make it active

![Devices: Scene 1 active, Maya's phone ready to enter, Leo's phone and the TV not connected and simulated in the editor](img/send.png)

Each row of the dialog says where its device stands and offers the next step: **Send** when it lacks the scene or has an earlier version, **Enter simulation** when it is ready, **Pair again** for one that was paired and went.

1. **Send** on a row, or **Send to all**. Each actor gets only its part of the scene (its screens, media and pack); each operator gets the whole project. **Send only what changed** skips the files a device already has. A device keeps what it got and plays it without the network.
2. **Activate Scene 1**, under **Scene for the devices**. The active scene is the one the connected devices follow: the one they play on entering and the one the Operator panel controls. It can also be activated from the scene menu at the top left. A device of the scene that is not connected goes on as a preview in the editor.
3. **Enter simulation** on the row of a device that is ready, or **Enter the simulation** on the device itself (full screen still needs a touch on the device).

## Drive the scene

![The Operator layout: Maya's phone in simulation on its lock screen, the previews on the Stage, the Operator panel and the Timeline](img/operator.png)

**Operator**, at the top of the editor, is the layout for the shoot. The **Operator** panel starts with the scene: with no device connected it is a rehearsal of the scene open in the editor, on the previews; with devices connected, the active scene. Under it, the notes of the take and the variables, each with what it does. Then the devices: connected or not, the screen each one is on, battery and latency. A button that cannot act says why under it. For the device selected:

- **Enter simulation** / **Leave the simulation**, **Restart take**, **Calibrate**, **Show slate** (the last two need the device in the simulation)
- **Fire**: launch one of the device's commands; a command goes to that device only
- **Image**: colour temperature and tracking mode
- **Variables**: change them live, on every device of the scene. The example drives its two big moments this way: **network up** off drops the call on both phones, **emergency alert** on brings up the alert on the phones and cuts the TV to bars

**Start**, **Stop** and **Restart** on the Timeline now run the real devices too. The preview of a device in simulation is what that device shows; one that is not connected keeps playing its flow in the preview.

<img src="img/phone-simulation.png" alt="The phone in simulation: Leo's message on the lock screen, full screen, with nothing of simulacrum's own on it" width="260">

On the actor's device there is nothing of simulacrum's own: only the emulated system. To leave, or restart the take, use the **hidden gesture**: hold a corner for 2 seconds (top right on a phone or tablet), or on a PC hold Ctrl+Alt+Shift for 2 seconds. Corner, length and keys are set per device in the Inspector.

## If the central goes

Every device keeps playing its flow if the link drops. If the central stops answering, the next operator in order (the first one paired) sees **Take control** and becomes the central, editor included; the others wait for it.

## A monitor on the same PC

**Open output window** in **Devices** opens a window of this browser that joins as actor by itself: drag it to the extended monitor and put it in full screen.
