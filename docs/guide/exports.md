# Exports

## Clean video

![Export clean video: take and attempt, device, resolution, frames per second, format and audio](img/export-video.png)

The clean video is what one device showed in a recorded attempt, drawn again frame by frame: no slate, no tracking mode, no colour temperature and no calibration brightness. It is for post-production.

Open it from **Clean video…** on an attempt in the **Takes** panel, or from **Project › Export clean video…**. Choose:

- **Take** and attempt, and **Device**
- **Resolution**: the device's own, a larger one, or **Other**
- **Frames per second**: 24, 30 or 60
- **Format**: H.264 · MP4, VP9 · WebM, AV1 · WebM or ProRes · MOV
- **Audio**: none, AAC or Opus; with ProRes, none or PCM

Then **Export**, and **Download** when it is ready. The tab has to stay visible while it draws the frames. The first ProRes export downloads its encoder, about 2 MB, which then stays saved.

Only in Chrome, on a PC or on Android: the screens have to be drawn on a canvas.

## Scene sheet

**Project › Scene sheet…** makes a PDF of a scene, or of all of them, on A4 or Letter: the devices and the time of the fiction, the time signals, variables and messages, the takes with their notes, and thumbnails of the screens (those only in Chrome).

## The project file

Projects are saved in the browser as you work. **Project › Export .simulacrum** makes a file with everything: a ZIP with `project.json` (plain text, readable in git), the media and the system packs. **Open file** and **Import** on Home bring one back, on this or another computer.

What is deleted whole (scenes, screens, devices, media, imported packs) goes to the project's **Trash**, in the **Project** menu; it is neither sent to devices nor exported.
