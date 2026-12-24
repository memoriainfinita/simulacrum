# Screens and flow

A scene has devices; each device has screens; rules say what moves from one screen to another. Choose the device to edit with its tab at the top of the editor.

## Devices

**+ Device** adds one: a phone, a tablet, a PC (with keyboard and mouse; **Touch screen** adds the touch events) or a monitor. Each type has its usual resolutions, and width and height stay free. The **Inspector** shows the device being edited: name, type, size, its system pack and, under **Simulation**, the hidden gesture (see [On set](on-set.md)), what a touch where nothing is defined does (nothing, a discreet flash or a vibration) and scripted typing.

## Map

![The Map of Maya's phone: Lock screen, Chat, the call screens and Emergency alert, and Any screen](img/map.png)

The **Map** shows the device's screens and the links between them. **+ Screen** adds one; **−**, **+** and **Fit** zoom. A link comes from a rule: the event on it, and **Go to** the screen it points at. **Any screen** is where the device's own rules start: they apply on whatever screen it is on.

Select a screen to edit it in the **Inspector**: its name, its kind (**Normal**, or **Overlay**: shown over the current screen, like an alert), the start screen, and its rules.

## Screen

![The Screen panel on Chat: Build and Over an image, the elements, Show zones and Safe areas](img/screen.png)

The **Screen** panel edits one screen, chosen in its list (**+** adds one). Two ways to make it:

- **Build**: place elements (**Image**, **Text**, **Button**, **Field**, **List**, **Conversation**, **Video**, **Shape**, **Touch zone** and **Component**) and set them in the Inspector: frame, contents, style from the pack's roles or your own value, and rules
- **Over an image**: import a screenshot and draw touch zones on it, each with its event, its target and its visual response

**Layers** lists the elements. **Show zones** marks where something can be touched; **Safe areas** marks what the device's own bars and corners cover.

## Rules

Each rule is **When** (an event), an optional **If** (a variable, or being on a screen) and **Then** (actions). **+ Rule** adds one to a screen, an element or the device.

- Events: tap, double tap, long press, swipe (up, down, left, right), back; on a PC, click, double click, right click, wheel, pointer enters, pointer leaves and key; text sent; at a scene instant; after some time on a screen; a command from the operator; a variable that changes; a message that arrives
- Actions: go to a screen (with the pack's transition or another), back, close the overlay, set or add to a variable, if, send a message to another device, a notification, play a sound or a video, stop the sound, vibrate, switch the theme, set the brightness

The editor only offers the events of the device's type. Vibrate does nothing on a PC or a monitor, and the editor says so.

## System

![The System panel: the four built-in packs and the components](img/system.png)

A system pack is the look of the emulated system: colour, type, shape and motion by role, and components by role (status bar, navigation, app icon, notification, dialog, keyboard, call, lock screen; on a PC, window, menu, desktop, taskbar and cursor). Four come built in, **Dark phone**, **Light phone**, **Dark desktop** and **Angular console**, each for the device types it names. A pack may carry its name in other languages (`localizedNames`); the built-in ones show theirs in the interface's language. **Import** adds a pack from a file: a pack is only data, and any executable file in it is refused.

## Media and Variables

- **Media**: the images, videos, sounds and fonts of the project, with filters, search, where each one is used, replace and delete. Drop files on it to import them
- **Variables**: the scene's variables (yes or no, number, text or option), their value at the start of each take, and the messages devices send each other
