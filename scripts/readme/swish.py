"""The physics of the banner: a ball that touches the ring four times and falls through a net.

Nothing here draws. The net is knots joined by cords. It hangs in balance, so it is perfectly still until
something pushes it, and the only thing that can push it is the ball. A cord pulls but does not push, a cord
that slides along the ball is dragged by it, and whatever the ball does to the net the net does to the ball.
"""
import math

import numpy as np

FPS, SLOW, FRAMES = 30, 0.60, 206
PARTS = 4  # places noted within every frame, so that the camera can blur what moves
R, TUBE, BALL, G = 0.2286, 0.0085, 0.119, 9.81
CORD = 0.0031


# ---------------------------------------------------------------- the shot
def touch(phi, lean):
    """Centre of a ball resting against the ring at angle phi, leaning in by `lean` degrees."""
    phi, lean = math.radians(phi), math.radians(lean)
    out = np.array([math.cos(phi), math.sin(phi), 0])
    return out * R + (BALL + TUBE) * (np.array([0, 0, 1]) * math.cos(lean) - out * math.sin(lean))


HITS = [touch(-28, 8), touch(8, 12), touch(192, 16), touch(214, 34)]
AIR = [0.66, 0.46, 0.30]  # seconds between touches
START = 0.62  # seconds of flight before the first touch
LEAD = 0.30  # the empty ring, before anything arrives
ARRIVE = np.array([1.75, -0.55, 1.62])
TOUCHES = [LEAD + START + sum(AIR[:i]) for i in range(4)]
DROP = TOUCHES[3]
UP = np.array([0.0, 0.0, 1.0])


def arc(a, b, t, total):
    p = a + (b - a) * (t / total)
    p[2] += 0.5 * G * t * (total - t)
    return p


def flight(t):
    """Where the ball is until its last touch of the ring."""
    t -= LEAD
    if t < START:
        return arc(ARRIVE, HITS[0], t, START)
    t -= START
    for i, total in enumerate(AIR):
        if t < total:
            return arc(HITS[i], HITS[i + 1], t, total)
        t -= total
    return HITS[3].copy()


def leaving():
    """The last touch sends it up a little and in towards the middle."""
    inward = -HITS[3] * np.array([1, 1, 0])
    inward /= np.linalg.norm(inward)
    return inward * 0.50 + UP * 0.46


# ---------------------------------------------------------------- the net
AROUND, ROWS, DEPTH = 12, 8, 0.44


def net_rest():
    pts = np.zeros((ROWS, AROUND, 3))
    for j in range(ROWS):
        k = j / (ROWS - 1)
        r = 0.084 + (R - 0.084) * (1 - k) ** 1.55
        for i in range(AROUND):
            a = 2 * math.pi * (i + 0.5 * (j % 2)) / AROUND
            pts[j, i] = (r * math.cos(a), r * math.sin(a), -0.012 - DEPTH * k)
    return pts.reshape(-1, 3)


def net_links():
    out = []
    for j in range(ROWS - 1):
        for i in range(AROUND):
            for step in (0, 1):
                out.append((j * AROUND + i, (j + 1) * AROUND + (i + (j % 2) - step) % AROUND))
    return np.array(out)


LINKS = net_links()


def neighbours():
    """Knots that share a cord or sit side by side: cord is stiff enough to carry them along together."""
    side = [(j * AROUND + i, j * AROUND + (i + 1) % AROUND) for j in range(1, ROWS) for i in range(AROUND)]
    return np.array([*map(tuple, LINKS), *side])


def simulate():
    """Where the ball and every knot are, PARTS times a frame, and the moment they first touch."""
    home = net_rest()
    x, v = home.copy(), np.zeros_like(home)
    n_knots = len(x)
    mass = 0.0012  # kilograms for a knot and its share of cord
    heavy = 0.62
    a, b = LINKS.T
    long = np.linalg.norm(home[a] - home[b], axis=1)
    na, nb = neighbours().T
    free = np.arange(n_knots) >= AROUND
    row = np.arange(n_knots) // AROUND
    # where the ball can touch: every knot, and three places along every cord
    ends_a = np.concatenate([np.arange(n_knots), a, a, a])
    ends_b = np.concatenate([np.arange(n_knots), b, b, b])
    share = np.concatenate([np.zeros(n_knots), np.full(len(a), 0.25), np.full(len(a), 0.5), np.full(len(a), 0.75)])[:, None]

    PULL, GIVE, INNER = 420.0, 1.2, 0.045  # cord: stretching, folding, friction inside it
    TOGETHER, RUB = 0.34, 0.0045  # neighbours move together
    HANG = mass * 6.2**2  # gravity straightening it, like a pendulum
    AIR_DRAG = mass * 1.7
    PRESS, SOFT, GRIP = 600.0, 0.25, 0.6  # ball on cord: stiffness, damping, friction

    ball, speed = HITS[3].copy(), leaving()
    dt = 1 / 9000
    frames, first = [], None
    moving = False
    t = 0.0
    for f in range(FRAMES * PARTS):
        until = f * SLOW / FPS / PARTS
        while t < until:
            t += dt
            if t < DROP:
                continue
            speed[2] -= G * dt
            near = -0.75 < ball[2] < 0.13
            force = np.zeros_like(x)
            if near:
                p = x[ends_a] * (1 - share) + x[ends_b] * share
                d = p - ball
                gap = np.linalg.norm(d, axis=1)
                deep = BALL + CORD - gap
                hit = deep > 0
                if hit.any():
                    if first is None:
                        first = t
                    moving = True
                    out = d[hit] / gap[hit][:, None]
                    vp = (v[ends_a] * (1 - share) + v[ends_b] * share)[hit] - speed
                    away = (vp * out).sum(1)
                    press = np.clip(PRESS * deep[hit] - SOFT * away, 0, None)
                    slide = vp - out * away[:, None]
                    pace = np.linalg.norm(slide, axis=1)
                    push = out * press[:, None] - slide * (GRIP * press / (pace + 0.15))[:, None]
                    np.add.at(force, ends_a[hit], push * (1 - share[hit]))
                    np.add.at(force, ends_b[hit], push * share[hit])
                    speed -= push.sum(0) / heavy * dt
            ball = ball + speed * dt
            if not moving:
                continue
            d = x[b] - x[a]
            n = np.linalg.norm(d, axis=1)
            way = d / n[:, None]
            stretch = n - long
            closing = ((v[b] - v[a]) * way).sum(1)
            pull = np.where(stretch > 0, PULL, GIVE) * stretch + INNER * closing
            pull = way * pull[:, None]
            np.add.at(force, a, pull)
            np.add.at(force, b, -pull)
            u = x - home
            pull = TOGETHER * (u[nb] - u[na]) + RUB * (v[nb] - v[na])
            np.add.at(force, na, pull)
            np.add.at(force, nb, -pull)
            force -= HANG * u + AIR_DRAG * v
            v[free] += force[free] / mass * dt
            x[free] += v[free] * dt
        frames.append((ball.copy() if until >= DROP else flight(until), x.copy()))
    centres = np.array([c for c, _ in frames])
    knots = np.array([k for _, k in frames])
    # the last trace of sway is eased out, so that the end of the loop is the beginning
    tail = np.clip((np.arange(FRAMES * PARTS) / PARTS - (FRAMES - 34)) / 30, 0, 1)
    tail = (tail * tail * (3 - 2 * tail))[:, None, None]
    return centres, knots * (1 - tail) + home * tail, first


if __name__ == "__main__":
    c, k, first = simulate()
    moved = np.linalg.norm(k - k[0], axis=2).max(1) * 1000
    when = int(first / SLOW * FPS * PARTS)
    assert moved[: when + 1].max() == 0, "the net moved before anything touched it"
    ring = np.hypot(np.hypot(c[:, 0], c[:, 1]) - R, c[:, 2]) - BALL - TUBE
    assert ring.min() > -1e-3, "the ball went through the ring"
    print(f"touches at frame {first / SLOW * FPS:.1f}; still until then; moves {moved.max():.0f} mm at most")
