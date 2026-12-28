"""Lays the lettering over the rendered frames and writes the moving pictures: AVIF, which is
small enough for thirty frames a second, and a still for everything that cannot or should not play it.

python compose.py <work> night|day|seasons|game|film
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

work, mode = Path(sys.argv[1]), sys.argv[2]
media = Path(__file__).resolve().parents[2] / "docs/media"
# Every picture is unpacked whole on the reader's computer. Films that change all over are kept nearer the size
# that GitHub shows them at, about 860 wide, and cost no more to play than they have to.
SIZE = {"film": (1024, 576), "seasons": (1120, 630), "game": (1120, 630)}.get(mode, (1280, 720))
TICK = 33  # milliseconds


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
    glow[int(SIZE[1] * 0.78) :, : SIZE[0] // 2] = 0  # not the lamp's reflection in the floor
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


def save(name, frames, quality, still, last, hold=0):
    """Pictures that repeat become one that lasts longer, so a pause costs nothing to play."""
    kept, lasting = [], []
    for f, a in enumerate(frames):
        if f == still:
            a.save(media / f"{name}-still.webp", quality=82, method=6)
        if kept and a.tobytes() == kept[-1].tobytes():
            lasting[-1] += TICK
        else:
            kept.append(a)
            lasting.append(TICK)
        if f == still:
            lasting[-1] += hold
    lasting[-1] += last
    kept[0].save(media / f"{name}.avif", save_all=True, append_images=kept[1:], duration=lasting, quality=quality, speed=3, subsampling="4:2:0")
    print(name, len(kept), "pictures,", round(sum(lasting) / 1000, 1), "seconds")
    for p in (f"{name}.avif", f"{name}-still.webp"):
        print(p, round((media / p).stat().st_size / 1024), "kB")


def banner():
    order = json.loads((work / "overlay/banner/order.json").read_text())
    pick = order[:2] if mode == "night" else order[2:]
    layers = [layer("banner", n) for n in pick]
    plan = json.loads((work / f"hoop/{mode}.json").read_text())
    through = plan["through"]
    empty = picture(work / f"hoop/{mode}-0000.png")
    rng = np.random.default_rng(7)
    flashes = [(rng.integers(20, 1260), rng.integers(90, 700), through + rng.integers(0, 20)) for _ in range(60)]

    def frames():
        for f, box in enumerate(plan["boxes"]):
            a = empty.copy()
            if box:  # only the part that changes was rendered
                part = np.asarray(Image.open(work / f"hoop/{mode}-{f:04d}.png").convert("RGB")).astype(np.float32)
                h, w = part.shape[:2]
                x, y = min(round(box[0] * SIZE[0]), SIZE[0] - w), max(SIZE[1] - round(box[1] * SIZE[1]) - h, 0)
                a[y : y + h, x : x + w] = part
            if mode == "night":
                a = redder(a)
                burst = Image.new("L", SIZE)
                for x, y, t in flashes:  # the building takes its picture when the ball goes in
                    if 0 <= f - t < 4 and not (504 < x < 1168 and 120 < y < 688):
                        ImageDraw.Draw(burst).ellipse((x - 9, y - 9, x + 9, y + 9), fill=(255, 190, 110, 45)[f - t])
                a = a + np.asarray(burst.filter(ImageFilter.GaussianBlur(3)))[..., None].astype(np.float32) * 1.5
            ink, alpha = layers[f >= through]
            yield a * (1 - alpha) + ink * alpha

    save(f"banner-{mode}", steady(frames(), 6), 66, 92, 2000)


def film_over(name, quality, limit, still, last, hold=0):
    order = json.loads((work / "overlay" / name / "order.json").read_text())

    def frames():
        for f, words in enumerate(order):
            ink, alpha = layer(name, words)
            a = picture(work / name / f"{f:04d}.png")
            yield (golden(a) if name == "game" else a) * (1 - alpha) + ink * alpha

    save(name, steady(frames(), limit), quality, still % len(order), last, hold)


def film():
    rooms = [("shots", 560, 1500), ("bracket", 740, 1280), ("race", 480, 760), ("series", 560, 1450), ("compare", 560, 900), ("record", 520, 1330), ("outlook", 60, 1000)]
    order = json.loads((work / "overlay/film/order.json").read_text())
    each, turn = 64, 12
    views = []
    for (room, top, foot), words in zip(rooms, order):
        photo = Image.open(work / f"rooms/{room}.png").convert("RGB")
        ink, alpha = layer("film", words)
        shots = []
        for k in range(each):
            t = min(max((k - 16) / 28, 0), 1)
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
                p = (k + 1) / (turn + 1)
                x = int(SIZE[0] * p**2 * (3 - 2 * p))
                a = shots[each - turn + k].copy() * (1 - 0.5 * k / turn)
                a[:, SIZE[0] - x :] = views[i + 1][0][:, :x]
                a[:, max(SIZE[0] - x - 8, 0) : SIZE[0] - x] = (239, 68, 68)
                out.append(a)
    save("film", (Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)) for a in out), 55, 40, 300)


if mode in ("night", "day"):
    banner()
elif mode == "film":
    film()
else:
    film_over(mode, **{"seasons": dict(quality=60, limit=5, still=219, last=0, hold=900), "game": dict(quality=62, limit=5, still=-1, last=2400)}[mode])
