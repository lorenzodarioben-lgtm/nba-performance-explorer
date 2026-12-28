"""Cuts one telling part out of each photographed room, for the door cards: python crops.py <work>"""
import sys
from pathlib import Path

from PIL import Image

Image.MAX_IMAGE_PIXELS = None
work = Path(sys.argv[1])
out = work / "crops"
out.mkdir(exist_ok=True)
# left, top and width on the photograph, which is 1920 wide; every crop is 16:11
PARTS = {
    "shots": (656, 846, 1180),
    "race": (52, 780, 1130),
    "bracket": (560, 1560, 960),
    "record": (890, 1740, 980),
    "eras": (730, 880, 1140),
    "series": (900, 1360, 960),
    "compare": (920, 990, 940),
    "outlook": (46, 420, 1010),
    "track": (40, 560, 900),
}
for name, (left, top, wide) in PARTS.items():
    photo = Image.open(work / f"rooms/{name}.png").convert("RGB")
    photo.crop((left, top, left + wide, top + wide * 11 // 16)).resize((720, 495), Image.LANCZOS).save(out / f"{name}.webp", quality=74, method=6)
