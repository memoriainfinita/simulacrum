# On set

The PC with the editor is the **central** device. Phones, tablets and other PCs join it as **actors** (the device that is filmed) or as **operators** (a device that drives the scene). They connect directly over the local network, so all of them must be on the same Wi-Fi; nothing goes through a server.

## Pair a device

![Pair devices: the offer as a QR code and as a code, and the answer field](img/pair.png)

1. In the editor, **Project › Pair devices…** shows the offer: a QR code and the same offer as a code, with **Copy code**.
2. On the phone, scan the QR code with the camera. It opens simulacrum and joins as actor. Without a camera, paste the code in **Join a scene** on Home and choose **As actor** or **As operator**.
3. The phone shows its answer, also as a QR code and a code.
4. Back on the PC, **Read with camera** reads that QR code, or paste the code in **Device's code**; then **Connect**.

<p>
<img src="img/phone-answer.png" alt="The phone's answer, as a QR code and a code, waiting for the central to read it" width="260">
<img src="img/pair-connected.png" alt="Pair devices after connecting: the phone listed as actor, with its latency" width="520">
</p>

The dialog lists the paired devices with their latency and shows a fresh offer for the next one. If the devices cannot see each other (a network that isolates its clients, an answer that took too long), both sides say why and what to do.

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
4. Ready: the device waits for the central's scene.

On a PC that joins as actor the checks are those of a PC: the pointer and keyboard lock, and no screen off or screen saver.

## Send the scene and make it active

![Send to devices: Scene 1 sent to Maya's phone; Leo's phone and the TV offline](img/send.png)

1. **Project › Send to devices…**, then **Send to all**. Each actor gets only its part of the scene (its screens, media and pack); each operator gets the whole project. **Send only what changed** skips the files a device already has. A device keeps what it got and plays it without the network.
2. In the scene menu at the top left, **Activate** the scene. If a device of the scene is missing, **Activate anyway** lets it go on as a preview in the editor.
3. On the device, **Enter the simulation**; or from the **Operator** panel, **Enter simulation** for a device that is on Ready (full screen still needs a touch on the device).

## Drive the scene

![The Operator layout: Maya's phone in simulation on its lock screen, the previews on the Stage, the Operator panel and the Timeline](img/operator.png)

**Panels › Operator** is the layout for the shoot. The **Operator** panel lists the devices of the active scene: connected or not, the screen each one is on, battery and latency. For the device selected:

- **Enter simulation** / **Leave the simulation**, **Restart take**, **Calibrate**, **Show slate**
- **Fire**: launch one of the device's commands; a command goes to that device only
- **Image**: colour temperature and tracking mode
- **Variables**: change them live, on every device of the scene. The example drives its two big moments this way: **network up** off drops the call on both phones, **emergency alert** on brings up the alert on the phones and cuts the TV to bars

**Start**, **Stop** and **Restart** on the Timeline now run the real devices too. The preview of a device in simulation is what that device shows; one that is not connected keeps playing its flow in the preview.

<img src="img/phone-simulation.png" alt="The phone in simulation: Leo's message on the lock screen, full screen, with nothing of simulacrum's own on it" width="260">

On the actor's device there is nothing of simulacrum's own: only the emulated system. To leave, or restart the take, use the **hidden gesture**: hold a corner for 2 seconds (top right on a phone or tablet), or on a PC hold Ctrl+Alt+Shift for 2 seconds. Corner, length and keys are set per device in the Inspector.

## If the central goes

Every device keeps playing its flow if the link drops. If the central stops answering, the next operator in order (the first one paired) sees **Take control** and becomes the central, editor included; the others wait for it.

## A monitor on the same PC

**Open output window** in **Pair devices** opens a window of this browser that joins as actor by itself: drag it to the extended monitor and put it in full screen.
