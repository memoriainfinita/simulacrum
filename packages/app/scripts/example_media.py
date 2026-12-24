# SPDX-License-Identifier: GPL-3.0-or-later
"""Generates the media of the test fixture "La llamada de Marta" (core/fixtures/v1),
the built-in example until 2026-12-24.

Everything is synthesised here, so the example carries no third-party
material: a ring tone and a notice sound from sine waves, a portrait drawn
with shapes, and a short video from ffmpeg's test pattern.

Needs ffmpeg on PATH and Pillow. Run from anywhere:
    python -I packages/app/scripts/example_media.py
"""
import pathlib
import subprocess
import sys

from PIL import Image, ImageDraw

OUT = pathlib.Path(__file__).resolve().parents[2] / "core" / "fixtures" / "v1" / "assets"


def ffmpeg(*args: str) -> None:
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args]
    subprocess.run(cmd, check=True)


def ring(path: pathlib.Path) -> None:
    # Two 2 s cycles: 440 + 480 Hz for 1 s, then 1 s of silence. 4 s in all.
    expr = "0.25*(sin(2*PI*440*t)+sin(2*PI*480*t))*lt(mod(t,2),1)"
    ffmpeg("-f", "lavfi", "-i", f"aevalsrc='{expr}':s=48000:d=4", "-c:a", "libopus", "-b:a", "64k", str(path))


def ping(path: pathlib.Path) -> None:
    # 0.5 s: 880 Hz with an exponential decay.
    expr = "0.5*sin(2*PI*880*t)*exp(-8*t)"
    ffmpeg("-f", "lavfi", "-i", f"aevalsrc='{expr}':s=48000:d=0.5", "-c:a", "libopus", "-b:a", "64k", str(path))


def portrait(path: pathlib.Path) -> None:
    size = 400
    img = Image.new("RGB", (size, size), (58, 74, 120))
    d = ImageDraw.Draw(img)
    for i in range(size):
        # Soft vertical gradient.
        c = (58 + i * 30 // size, 74 + i * 20 // size, 120 + i * 40 // size)
        d.line([(0, i), (size, i)], fill=c)
    d.ellipse([130, 80, 270, 220], fill=(226, 196, 170))  # head
    d.pieslice([60, 240, 340, 520], 180, 360, fill=(169, 74, 74))  # shoulders
    d.chord([118, 60, 282, 170], 180, 360, fill=(60, 40, 34))  # hair
    img.save(path, optimize=True)


def clip(path: pathlib.Path) -> None:
    # 3 s, 320x240, 30 fps, VP9 with a 660 Hz tone in Opus.
    ffmpeg(
        "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30:duration=3",
        "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=3",
        "-c:v", "libvpx-vp9", "-b:v", "300k", "-deadline", "good", "-row-mt", "1",
        "-c:a", "libopus", "-b:a", "48k", "-shortest", str(path),
    )


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    ring(OUT / "tono.ogg")
    ping(OUT / "aviso.ogg")
    portrait(OUT / "marta.png")
    clip(OUT / "clip.webm")
    for f in sorted(OUT.iterdir()):
        print(f"{f.name}\t{f.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
