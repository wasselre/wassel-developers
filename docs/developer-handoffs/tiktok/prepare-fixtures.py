#!/usr/bin/env python3
"""Generate the public Wassel review icon and a fictional vertical video."""
import argparse
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory


def draw_floor_plan(path: Path) -> None:
    width, height = 900, 1600
    paper = (244, 240, 228)
    floor = (235, 222, 199)
    wall = (59, 59, 51)
    window = (122, 159, 163)
    outline = (143, 137, 124)
    pixels = bytearray(bytes(paper) * width * height)

    def rectangle(x, y, w, h, color):
        row = bytes(color) * w
        for yy in range(y, y + h):
            start = (yy * width + x) * 3
            pixels[start:start + len(row)] = row

    rectangle(136, 263, 628, 1074, (224, 217, 201))
    rectangle(150, 247, 600, 1074, wall)
    rectangle(170, 267, 560, 1034, floor)
    rectangle(440, 270, 14, 445, wall)
    rectangle(170, 706, 560, 15, wall)
    rectangle(170, 991, 250, 14, wall)
    rectangle(406, 712, 14, 294, wall)
    rectangle(420, 762, 310, 225, (215, 225, 216))
    rectangle(466, 267, 264, 439, (230, 214, 187))
    rectangle(181, 734, 212, 245, (210, 225, 222))
    rectangle(196, 267, 150, 5, window)
    rectangle(501, 247, 172, 20, window)
    rectangle(150, 401, 20, 155, window)
    rectangle(730, 1075, 20, 145, window)
    rectangle(256, 1301, 86, 20, paper)
    rectangle(206, 706, 76, 15, floor)
    rectangle(486, 706, 79, 15, floor)
    rectangle(410, 835, 10, 74, floor)
    rectangle(454, 1004, 230, 218, (222, 193, 157))
    rectangle(485, 1052, 168, 108, (197, 164, 128))
    rectangle(519, 1085, 98, 46, (233, 219, 198))
    rectangle(190, 1040, 105, 175, (189, 162, 134))
    rectangle(207, 1058, 69, 139, (220, 199, 176))
    for x, y in ((202, 296), (519, 319)):
        rectangle(x, y, 152, 218, outline)
        rectangle(x + 6, y + 6, 140, 206, (222, 201, 184))
        rectangle(x + 16, y + 16, 55, 45, (246, 238, 216))
        rectangle(x + 81, y + 16, 55, 45, (246, 238, 216))
    rectangle(530, 810, 124, 119, (181, 164, 130))
    rectangle(541, 821, 102, 97, (235, 220, 191))
    rectangle(212, 759, 120, 54, (234, 243, 238))
    rectangle(219, 899, 49, 57, (234, 243, 238))

    path.write_bytes(f"P6\n{width} {height}\n255\n".encode() + pixels)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        parser.error("Install FFmpeg with libx264 and put it on PATH.")
    root = Path(__file__).resolve().parents[3]
    source_icon = root / "public" / "assets" / "icon-512.png"
    if not source_icon.is_file():
        parser.error("The committed Wassel icon is missing from public/assets.")
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    icon = output / "wassel-app-icon.png"
    video = output / "tiktok-test-floor-plan.mp4"
    if icon.exists() or video.exists():
        parser.error("Choose a directory without either output file.")

    ffmpeg_options = [ffmpeg, "-nostdin", "-n", "-hide_banner", "-loglevel", "error"]
    with TemporaryDirectory(prefix="wassel-tiktok-fixtures-") as temp:
        frame = Path(temp) / "floor-plan.ppm"
        draw_floor_plan(frame)
        subprocess.run([
            *ffmpeg_options, "-i", str(source_icon), "-vf", "scale=1024:1024",
            "-frames:v", "1", str(icon),
        ], check=True)
        subprocess.run([
            *ffmpeg_options, "-i", str(frame),
            "-vf", "scale=1800:3200,zoompan=z='1.01+on*0.00028':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=240:s=720x1280:fps=30",
            "-frames:v", "240", "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", "-metadata", "title=Fictional apartment floor plan",
            str(video),
        ], check=True)

    print(icon)
    print(video)


if __name__ == "__main__":
    main()
