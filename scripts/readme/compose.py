"""Lays the lettering over the rendered frames and writes the moving pictures.

python compose.py <work> night|day|seasons|game|film
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

work, mode = Path(sys.argv[1]), sys.argv[2]
media = Path(__file__).resolve().parents[2] / "docs/media"
SIZE = {"night": (1600, 900), "day": (1600, 900), "film": (960, 540)}.get(mode, (1280, 720))


def layer(folder, name):
    a = np.asarray(Image.open(work / "overlay" / folder / name).convert("RGBA").resize(SIZE, Image.LANCZOS)).astype(np.float32)
    return a[..., :3], a[..., 3:] / 255


def picture(path):
    return np.asarray(Image.open(path).convert("RGB").resize(SIZE, Image.LANCZOS)).astype(np.float32)


def redder(a):
    """The lamps clip towards pink in the render. Real red lamps do not."""
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    pink = np.clip((r - g - 30) / 50, 0, 1) * np.clip((r - 170) / 50, 0, 1) * np.clip((44 - np.abs(g - b)) / 14, 0, 1)
    out = a.copy()
    out[..., 1] = g * (1 - 0.62 * pink)
    out[..., 2] = b * (1 - 0.62 * pink)
    return out


def golden(a):
    """The last arc glows so brightly that it renders as cream; this gives it back its color."""
    glow = np.clip((a[..., 0] - 222) / 18, 0, 1) * np.clip((a[..., 1] - 196) / 20, 0, 1)
    glow[600:, :620] = 0  # not the lamp's reflection in the floor
    return a * (1 - glow[..., None] * np.array([0.02, 0.2, 0.66], np.float32))


def steady(frames, limit):
    """Keeps a pixel as it was until it really changes, so grain neither shimmers nor costs bytes."""
    last = None
    for a in frames:
        a = np.clip(a, 0, 255)
        if last is not None:
            moved = (np.abs(a - last).max(-1) > limit).astype(np.uint8) * 255
            moved = np.asarray(Image.fromarray(moved).filter(ImageFilter.MedianFilter(3)).filter(ImageFilter.MaxFilter(5))) > 0
            a = np.where(moved[..., None], a, last)
        last = a
        yield Image.fromarray(a.astype(np.uint8))


def save(name, frames, durations, quality, still):
    frames = list(frames)
    frames[0].save(media / f"{name}.webp", save_all=True, append_images=frames[1:], duration=durations, loop=0, quality=quality, method=4, kmin=30, kmax=120)
    frames[still].save(media / f"{name}-still.webp", quality=82, method=6)
    for p in (f"{name}.webp", f"{name}-still.webp"):
        print(p, round((media / p).stat().st_size / 1024), "kB")


def banner():
    order = json.loads((work / "overlay/banner/order.json").read_text())
    pick = order[:2] if mode == "night" else order[2:]
    layers = [layer("banner", n) for n in pick]
    rng = np.random.default_rng(7)
    flashes = [(rng.integers(20, 1580), rng.integers(110, 880), rng.integers(92, 140)) for _ in range(90)]

    def frames():
        for f in range(148):
            a = picture(work / f"hoop/{mode}-{f:04d}.png")
            if mode == "night":
                a = redder(a)
                burst = Image.new("L", SIZE)
                for x, y, t in flashes:  # the building takes its picture when the ball goes in
                    if 0 <= f - t < 3 and not (630 < x < 1460 and 150 < y < 860):
                        ImageDraw.Draw(burst).ellipse((x - 11, y - 11, x + 11, y + 11), fill=(255, 170, 70)[f - t])
                a = a + np.asarray(burst.filter(ImageFilter.GaussianBlur(4)))[..., None].astype(np.float32) * 1.5
            ink, alpha = layers[f >= 92]
            yield a * (1 - alpha) + ink * alpha

    durations = [50] * 147 + [700]
    save(f"banner-{mode}", steady(frames(), 7), durations, 74, 60)


def film_over(name, quality, limit, still, last):
    order = json.loads((work / "overlay" / name / "order.json").read_text())

    def frames():
        for f, words in enumerate(order):
            ink, alpha = layer(name, words)
            a = picture(work / name / f"{f:04d}.png")
            yield (golden(a) if name == "game" else a) * (1 - alpha) + ink * alpha

    save(name, steady(frames(), limit), [55] * (len(order) - 1) + [last], quality, still)


def film():
    rooms = [("shots", 560, 1500), ("bracket", 740, 1280), ("race", 480, 760), ("series", 560, 1450), ("compare", 560, 900), ("record", 520, 1330), ("outlook", 60, 1000)]
    order = json.loads((work / "overlay/film/order.json").read_text())
    each, turn = 22, 5
    views = []
    for (room, top, foot), words in zip(rooms, order):
        photo = Image.open(work / f"rooms/{room}.png").convert("RGB")
        ink, alpha = layer("film", words)
        shots = []
        for k in range(each):
            t = min(max((k - 4) / (each - 8), 0), 1)
            t = t * t * (3 - 2 * t)
            y = top + (foot - top) * t
            a = np.asarray(photo.resize(SIZE, Image.LANCZOS, box=(0, y, 1920, y + 1080))).astype(np.float32)
            shots.append(a * (1 - alpha) + ink * alpha)
        views.append(shots)
    out = []
    for i, shots in enumerate(views):
        out += shots[: each - turn] if i < len(views) - 1 else shots
        if i < len(views) - 1:
            for k in range(turn):  # the next room slides over the last
                x = int(SIZE[0] * (1 - (1 - (k + 1) / (turn + 1)) ** 3))
                a = shots[each - turn + k].copy() * (1 - 0.5 * k / turn)
                a[:, SIZE[0] - x :] = views[i + 1][0][:, :x]
                a[:, max(SIZE[0] - x - 6, 0) : SIZE[0] - x] = (239, 68, 68)
                out.append(a)
    save("film", (Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)) for a in out), 95, 66, 12)


if mode in ("night", "day"):
    banner()
elif mode == "film":
    film()
else:
    film_over(mode, **{"seasons": dict(quality=72, limit=5, still=140, last=900), "game": dict(quality=72, limit=5, still=-1, last=2400)}[mode])
