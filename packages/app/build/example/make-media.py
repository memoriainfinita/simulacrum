# SPDX-License-Identifier: GPL-3.0-or-later
"""Makes the media of the built-in example, "This Is Not a Test".

Everything is drawn or synthesised here: no third-party footage, sound or
logo. Text is set in Inter (SIL Open Font License), the font the app bundles.
The emergency service, the TV channel and the programme are made up.

Needs Python 3 with Pillow and NumPy, and ffmpeg (libvpx-vp9, libopus) on
the PATH. Run from anywhere:

    python packages/app/build/example/make-media.py

It writes into packages/app/public/example/assets/ and prints each file's
duration in microseconds, for the project file.
"""
from __future__ import annotations

import math
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent
OUT = APP / "public" / "example" / "assets"
FONT = APP / "public" / "fonts" / "inter" / "Inter.ttf"
RATE = 48_000


def font(size: int, weight: int = 400) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(str(FONT), size)
    # Inter is variable: set each axis by name (optical size follows the size, within its range).
    values = []
    for axis in f.get_variation_axes():
        name = axis["name"].decode() if isinstance(axis["name"], bytes) else axis["name"]
        value = weight if name == "Weight" else min(axis["maximum"], max(axis["minimum"], size)) if name == "Optical size" else axis["default"]
        values.append(value)
    f.set_variation_by_axes(values)
    return f


def centred(draw: ImageDraw.ImageDraw, y: int, text: str, f: ImageFont.FreeTypeFont, fill, width: int) -> None:
    w = draw.textlength(text, font=f)
    draw.text(((width - w) / 2, y), text, font=f, fill=fill)


# ------------------------------------------------------------------ images

def avatar(name: str, letter: str, colour: tuple[int, int, int]) -> None:
    size = 512
    img = Image.new("RGB", (size, size), colour)
    d = ImageDraw.Draw(img)
    f = font(260, 600)
    box = d.textbbox((0, 0), letter, font=f)
    d.text(((size - (box[2] - box[0])) / 2 - box[0], (size - (box[3] - box[1])) / 2 - box[1]), letter, font=f, fill=(255, 255, 255))
    img.save(OUT / f"{name}.png", optimize=True)


def test_card() -> None:
    """Colour bars: the generic broadcast pattern, with the made-up channel's name."""
    W, H = 1920, 1080
    img = Image.new("RGB", (W, H), (0, 0, 0))
    d = ImageDraw.Draw(img)
    top = [(192, 192, 192), (192, 192, 0), (0, 192, 192), (0, 192, 0), (192, 0, 192), (192, 0, 0), (0, 0, 192)]
    mid = [(0, 0, 192), (19, 19, 19), (192, 0, 192), (19, 19, 19), (0, 192, 192), (19, 19, 19), (192, 192, 192)]
    bw = W / 7
    for i, c in enumerate(top):
        d.rectangle([round(i * bw), 0, round((i + 1) * bw), round(H * 0.67)], fill=c)
    for i, c in enumerate(mid):
        d.rectangle([round(i * bw), round(H * 0.67), round((i + 1) * bw), round(H * 0.75)], fill=c)
    low = [(0, 33, 76), (255, 255, 255), (50, 0, 106), (19, 19, 19), (9, 9, 9), (19, 19, 19), (29, 29, 29), (19, 19, 19)]
    widths = [1.25, 1.25, 1.25, 1.25, 1 / 3, 1 / 3, 1 / 3, 1]
    x = 0.0
    for c, w in zip(low, widths):
        d.rectangle([round(x * bw), round(H * 0.75), round((x + w) * bw), H], fill=c)
        x += w
    # The channel's caption, as stations put over their bars.
    d.rectangle([W / 2 - 360, 420, W / 2 + 360, 600], fill=(0, 0, 0))
    centred(d, 440, "CHANNEL 7", font(84, 700), (255, 255, 255), W)
    centred(d, 540, "PLEASE STAND BY", font(40, 500), (220, 220, 220), W)
    img.save(OUT / "bars.png", optimize=True)


def emergency_card() -> None:
    """The emergency broadcast the TV cuts to. The service is made up."""
    W, H = 1920, 1080
    img = Image.new("RGB", (W, H), (10, 10, 12))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 170], fill=(176, 18, 24))
    centred(d, 48, "EMERGENCY BROADCAST", font(76, 800), (255, 255, 255), W)
    # A plain warning sign: a triangle with an exclamation mark.
    cx, cy, r = W / 2, 370, 130
    tri = [(cx, cy - r), (cx + r * math.sin(math.radians(60)) * 1.15, cy + r * 0.75), (cx - r * math.sin(math.radians(60)) * 1.15, cy + r * 0.75)]
    d.polygon(tri, outline=(255, 196, 0), width=14)
    centred(d, cy - 70, "!", font(150, 800), (255, 196, 0), W)
    centred(d, 560, "THIS IS NOT A TEST", font(96, 800), (255, 196, 0), W)
    centred(d, 700, "Civil Alert Network", font(44, 600), (235, 235, 235), W)
    lines = [
        "Remain indoors. Close all doors and windows.",
        "Do not use your phone unless it is an emergency.",
        "Keep this channel on for further instructions.",
    ]
    for i, line in enumerate(lines):
        centred(d, 790 + i * 62, line, font(44), (210, 210, 210), W)
    img.save(OUT / "emergency.png", optimize=True)


def show_frames(tmp: Path) -> None:
    """A late-night programme: a slow sea of colour with the channel's bug and a caption."""
    W, H, fps, seconds = 1920, 1080, 25, 8
    n = fps * seconds
    yy, xx = np.mgrid[0:H:4, 0:W:4].astype(np.float32)
    title, sub, bug = font(72, 700), font(40, 400), font(34, 700)
    for k in range(n):
        t = k / n * 2 * math.pi
        # Loops exactly: every term is a whole number of turns over the clip.
        v = np.sin(xx / 260 + t) + np.sin(yy / 190 - t) + np.sin((xx + yy) / 340 + 2 * t)
        r = 20 + 25 * (1 + np.sin(v + t))
        g = 40 + 35 * (1 + np.sin(v * 0.8 + 1.2))
        b = 90 + 60 * (1 + np.sin(v * 0.6 + 2.1))
        small = np.dstack([r, g, b]).clip(0, 255).astype(np.uint8)
        img = Image.fromarray(small, "RGB").resize((W, H), Image.BILINEAR)
        d = ImageDraw.Draw(img, "RGBA")
        d.rectangle([0, 820, W, 960], fill=(0, 0, 0, 150))
        d.text((110, 836), "Night Waters", font=title, fill=(255, 255, 255))
        d.text((112, 916), "The ocean after dark", font=sub, fill=(220, 220, 220))
        d.text((W - 220, 60), "CH 7", font=bug, fill=(255, 255, 255, 200))
        img.save(tmp / f"f{k:04d}.png")


# ------------------------------------------------------------------ sounds

def write_wav(path: Path, samples: np.ndarray) -> None:
    pcm = (np.clip(samples, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())


def tone(freqs: list[float], seconds: float, level: float = 0.5, attack: float = 0.005, release: float = 0.02) -> np.ndarray:
    t = np.arange(int(seconds * RATE)) / RATE
    s = sum(np.sin(2 * np.pi * f * t) for f in freqs) / len(freqs)
    env = np.minimum(1, np.minimum(t / attack, (seconds - t) / release)).clip(0, 1)
    return s * env * level


def bell(freq: float, seconds: float, level: float = 0.5) -> np.ndarray:
    """A soft struck note: a few partials that die away."""
    t = np.arange(int(seconds * RATE)) / RATE
    s = np.sin(2 * np.pi * freq * t) + 0.4 * np.sin(2 * np.pi * freq * 2 * t) * np.exp(-t * 6) + 0.2 * np.sin(2 * np.pi * freq * 3.01 * t) * np.exp(-t * 9)
    env = np.exp(-t * 4) * np.minimum(1, t / 0.004)
    return s * env * level / 1.6


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(seconds * RATE))


def sounds(tmp: Path) -> dict[str, np.ndarray]:
    notes = [659.25, 783.99, 987.77, 783.99]
    ring_bar = np.concatenate([bell(f, 0.22) for f in notes] + [silence(0.12)] + [bell(f, 0.22) for f in notes])
    ring = np.concatenate([ring_bar, silence(4.0 - len(ring_bar) / RATE)])
    ping = np.concatenate([bell(880, 0.14, 0.45), bell(1318.5, 0.36, 0.45)])
    # Two tones together, on and off, as alert receivers sound.
    burst = tone([853, 960], 0.5, 0.55, 0.01, 0.01)
    alert = np.concatenate([burst, silence(0.25)] * 4 + [silence(1.0)])
    test = tone([1000], 6.0, 0.3, 0.02, 0.02)
    beep = tone([425], 0.2, 0.4, 0.005, 0.01)
    ended = np.concatenate([beep, silence(0.15), beep, silence(0.15), beep])
    return {"ring": ring, "ping": ping, "alert": alert, "test-tone": test, "call-ended": ended}


# ------------------------------------------------------------------ main

def run(*args: str) -> None:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


def duration_us(path: Path) -> int:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], check=True, capture_output=True, text=True)
    return round(float(out.stdout.strip()) * 1_000_000)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    avatar("leo", "L", (46, 108, 180))
    avatar("maya", "M", (196, 84, 120))
    test_card()
    emergency_card()
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        for name, samples in sounds(tmp).items():
            wav = tmp / f"{name}.wav"
            write_wav(wav, samples)
            run("-i", str(wav), "-c:a", "libopus", "-b:a", "64k", str(OUT / f"{name}.ogg"))
        show_frames(tmp)
        run("-framerate", "25", "-i", str(tmp / "f%04d.png"), "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "40", "-row-mt", "1", "-pix_fmt", "yuv420p", "-an", str(OUT / "show.webm"))
    for f in sorted(OUT.iterdir()):
        extra = f" {duration_us(f)} us" if f.suffix in (".ogg", ".webm") else ""
        print(f"{f.name} {f.stat().st_size} bytes{extra}")


if __name__ == "__main__":
    main()
