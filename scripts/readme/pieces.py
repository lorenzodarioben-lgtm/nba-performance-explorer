"""Cuts the rendered floor and ball into the small pictures the drawings carry: python pieces.py <work>"""
import sys
from pathlib import Path

from PIL import Image

work = Path(sys.argv[1])
out = work / "pieces"
out.mkdir(exist_ok=True)
floor = Image.open(work / "strip/floor.png").convert("RGB")
floor.crop((0, 300, 1600, 352)).save(out / "edge.webp", quality=62, method=6)
floor.save(out / "floor.webp", quality=55, method=6)
size = 96
sheet = Image.new("RGBA", (size * 16, size))
for f in range(16):
    sheet.paste(Image.open(work / f"ball/{f:02d}.png").resize((size, size), Image.LANCZOS), (f * size, 0))
sheet.save(out / "ball.webp", quality=72, method=6)
for p in out.iterdir():
    print(p.name, p.stat().st_size)
