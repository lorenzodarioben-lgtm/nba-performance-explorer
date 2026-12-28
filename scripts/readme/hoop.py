"""The banner: a ball that hits the rim four times and drops, as it did on 12 May 2019.

python hoop.py <out> night|day [first] [last] [step] [samples] [percent]

The ball follows real gravity between four points where it touches the ring. The net is a small
cloth simulation that the ball pushes through. Needs the `bpy` module (Blender 4.5) and numpy.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

OUT, WHEN = sys.argv[1], sys.argv[2]
FIRST, LAST, STEP, SPP, PCT = [
    int(v) for v in (sys.argv[3:] + ["0", "147", "1", "48", "100"][len(sys.argv) - 3 :])
]
NIGHT = WHEN == "night"
FPS, SLOW, FRAMES = 20, 0.62, 148
R, TUBE, BALL, G = 0.2286, 0.0085, 0.119, 9.81
rng = np.random.default_rng(81)


# ---------------------------------------------------------------- the shot
def touch(phi, lean):
    """Centre of a ball resting against the ring at angle phi, leaning in by `lean` degrees."""
    phi, lean = math.radians(phi), math.radians(lean)
    out = np.array([math.cos(phi), math.sin(phi), 0])
    return out * R + (BALL + TUBE) * (np.array([0, 0, 1]) * math.cos(lean) - out * math.sin(lean))


HITS = [touch(-28, 8), touch(8, 12), touch(192, 16), touch(214, 34)]
AIR = [0.66, 0.46, 0.30]  # seconds between touches
START = 0.62  # seconds of flight before the first touch
LEAD = 0.35  # the empty ring, before anything arrives
ARRIVE = np.array([1.75, -0.55, 1.62])
DROP = LEAD + START + sum(AIR)


def arc(a, b, t, total):
    p = a + (b - a) * (t / total)
    p[2] += 0.5 * G * t * (total - t)
    return p


def ball_at(t):
    if t < LEAD:
        return ARRIVE + np.array([3, -1, 2.0])
    t -= LEAD
    if t < START:
        return arc(ARRIVE, HITS[0], t, START)
    t -= START
    for i, total in enumerate(AIR):
        if t < total:
            return arc(HITS[i], HITS[i + 1], t, total)
        t -= total
    a = HITS[3]
    inward = -a * np.array([1, 1, 0])
    inward /= np.linalg.norm(inward)
    k = 1 - math.exp(-t * 4.2)
    p = a + inward * 0.15 * k
    vz, z = 0.42, a[2]  # the net takes some speed away while the ball is inside it
    dt = 0.002
    for _ in range(int(t / dt)):
        drag = 7.5 if -0.42 < z < -0.02 else 0.0
        vz += (-G - drag * vz) * dt
        z += vz * dt
    p[2] = z
    return p


# ---------------------------------------------------------------- the net
AROUND, ROWS = 12, 8
DEPTH = 0.43


def net_rest():
    pts = np.zeros((ROWS, AROUND, 3))
    for j in range(ROWS):
        k = j / (ROWS - 1)
        r = R * (1 - 0.46 * k**0.72) + (0.008 if j == ROWS - 1 else 0)
        for i in range(AROUND):
            a = 2 * math.pi * (i + 0.5 * (j % 2)) / AROUND
            pts[j, i] = (r * math.cos(a), r * math.sin(a), -0.012 - DEPTH * k)
    return pts


def net_links():
    out = []
    for j in range(ROWS - 1):
        for i in range(AROUND):
            a = j * AROUND + i
            shift = 0 if j % 2 == 0 else 1
            out.append((a, (j + 1) * AROUND + (i + shift) % AROUND))
            out.append((a, (j + 1) * AROUND + (i + shift - 1) % AROUND))
    return np.array(out)


LINKS = net_links()


def simulate():
    x = net_rest().reshape(-1, 3)
    home, prev = x.copy(), x.copy()
    rest = np.linalg.norm(x[LINKS[:, 0]] - x[LINKS[:, 1]], axis=1)
    pinned = np.arange(len(x)) < AROUND
    hoops = [(j * AROUND + i, j * AROUND + (i + 1) % AROUND) for j in range(1, ROWS) for i in range(AROUND)]
    hoops = np.array(hoops)
    hoop_rest = np.linalg.norm(home[hoops[:, 0]] - home[hoops[:, 1]], axis=1)
    sub, frames = 24, []
    dt = SLOW / FPS / sub
    hang = []
    for f in range(-160, FRAMES):  # it hangs still until the ball arrives
        if f == 0:
            x = np.mean(hang[-60:], axis=0)
            home, prev = x.copy(), x.copy()
        elif f < 0:
            hang.append(x.copy())
        if 0 <= f < int((DROP + 0.03) / SLOW * FPS):
            frames.append(x.copy())
            continue
        for s in range(sub):
            t = (f + s / sub) * SLOW / FPS
            c = ball_at(max(t, 0))
            v = (x - prev) * 0.982
            prev = x.copy()
            x = x + v
            x[:, 2] -= G * dt * dt
            x += (home - x) * 0.004  # stiffness of the cord
            for _ in range(7):
                d = x[LINKS[:, 1]] - x[LINKS[:, 0]]
                n = np.linalg.norm(d, axis=1)
                push = (d / n[:, None]) * ((n - rest) * 0.5)[:, None]
                np.add.at(x, LINKS[:, 0], push * 0.9)
                np.add.at(x, LINKS[:, 1], -push * 0.9)
                d = x[hoops[:, 1]] - x[hoops[:, 0]]
                n = np.linalg.norm(d, axis=1)
                slack = np.clip(n - hoop_rest * 1.75, 0, None) + np.clip(n - hoop_rest * 0.8, None, 0)
                push = (d / n[:, None]) * (slack * 0.3)[:, None]
                np.add.at(x, hoops[:, 0], push)
                np.add.at(x, hoops[:, 1], -push)
                d = x - c
                n = np.linalg.norm(d, axis=1)
                hit = n < BALL + 0.006
                x[hit] = c + d[hit] / n[hit][:, None] * (BALL + 0.006)
                x[pinned] = home[pinned]
        if f >= 0:
            rest_again = np.clip((f - FRAMES + 34) / 30, 0, 1)
            rest_again = rest_again * rest_again * (3 - 2 * rest_again)
            frames.append(x * (1 - rest_again) + home * rest_again)
    return frames


# ---------------------------------------------------------------- materials
def material(name, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, emit=None, power=0.0, **more):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = power
    for k, v in more.items():
        b.inputs[k.replace("_", " ")].default_value = v
    return m


def ball_texture():
    w, h = 4096, 2048
    lon = (np.arange(w) + 0.5) / w * 2 * np.pi - np.pi
    lat = (np.arange(h) + 0.5) / h * np.pi - np.pi / 2
    lon, lat = np.meshgrid(lon, lat)
    x, y, z = np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)
    loop = 0.53 + 0.34 * z * z
    away = np.minimum.reduce([np.abs(x), np.abs(z), np.abs(np.abs(x) - loop) / 1.12])
    seam = np.clip((0.034 - away) / 0.008, 0, 1)
    seam = seam * seam * (3 - 2 * seam)
    img = bpy.data.images.new("seams", w, h, float_buffer=False, is_data=True)
    px = np.ones((h, w, 4), np.float32)
    px[..., :3] = seam[..., None]
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img


def ball_material():
    m = material("ball", (0.60, 0.155, 0.032), 0.52)
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Coat Weight"].default_value = 0.12
    b.inputs["Coat Roughness"].default_value = 0.35
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = ball_texture()
    tex.interpolation = "Cubic"
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (0.60, 0.150, 0.030, 1)
    mix.inputs["B"].default_value = (0.012, 0.010, 0.010, 1)
    nt.links.new(tex.outputs["Color"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], b.inputs["Base Color"])
    where = nt.nodes.new("ShaderNodeTexCoord")
    grain = nt.nodes.new("ShaderNodeTexVoronoi")
    grain.inputs["Scale"].default_value = 330
    nt.links.new(where.outputs["Object"], grain.inputs["Vector"])
    pebble = nt.nodes.new("ShaderNodeBump")
    pebble.invert = True
    pebble.inputs["Strength"].default_value = 0.34
    pebble.inputs["Distance"].default_value = 0.0012
    nt.links.new(grain.outputs["Distance"], pebble.inputs["Height"])
    groove = nt.nodes.new("ShaderNodeBump")
    groove.invert = True
    groove.inputs["Strength"].default_value = 0.8
    groove.inputs["Distance"].default_value = 0.004
    nt.links.new(tex.outputs["Color"], groove.inputs["Height"])
    nt.links.new(pebble.outputs["Normal"], groove.inputs["Normal"])
    nt.links.new(groove.outputs["Normal"], b.inputs["Normal"])
    return m


# ---------------------------------------------------------------- building blocks
def add(obj, mat=None):
    if mat:
        obj.data.materials.clear()
        obj.data.materials.append(mat)
    return obj


def box(name, at, size, mat, bevel=0.0, spin=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at, rotation=(0, 0, spin))
    o = bpy.context.object
    o.name, o.scale = name, size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = o.modifiers.new("b", "BEVEL")
        mod.width, mod.segments = bevel, 3
    return add(o, mat)


def cloud(name, points, base, mats):
    """Instances of one small mesh on many points, split over several materials."""
    pick = rng.integers(0, len(mats), len(points))
    for k, mat in enumerate(mats):
        mine = points[pick == k]
        if not len(mine):
            continue
        mesh = bpy.data.meshes.new(f"{name}{k}")
        mesh.from_pydata([tuple(p) for p in mine], [], [])
        holder = bpy.data.objects.new(f"{name}{k}", mesh)
        bpy.context.collection.objects.link(holder)
        child = base.copy()
        child.data = base.data.copy()
        bpy.context.collection.objects.link(child)
        add(child, mat)
        child.parent = holder
        holder.instance_type = "VERTS"
    base.hide_render = True


def small(kind="ico", r=0.1):
    if kind == "ico":
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r)
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=r)
    bpy.ops.object.shade_smooth()
    return bpy.context.object


SEG = {"0": "abcdef", ".": ""}


# ---------------------------------------------------------------- the basket
def basket():
    white = material("white", (0.86, 0.86, 0.84), 0.35)
    orange = material("rim", (0.80, 0.10, 0.012), 0.28, 0.2, Coat_Weight=0.6, Coat_Roughness=0.12)
    steel = material("steel", (0.10, 0.10, 0.11), 0.4, 0.8)
    face = 0.381
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=TUBE, major_segments=160, minor_segments=24)
    ring = bpy.context.object
    bpy.ops.object.shade_smooth()
    add(ring, orange)
    parts = [ring]
    parts.append(box("neck", (0, R + 0.075, -0.012), (0.15, 0.16, 0.016), orange, 0.004))
    parts.append(box("plate", (0, face - 0.012, -0.055), (0.17, 0.018, 0.15), orange, 0.006))
    for side in (-1, 1):
        a = Vector((side * 0.10, R - 0.02, -0.006))
        b = Vector((side * 0.06, face - 0.02, -0.105))
        bpy.ops.mesh.primitive_cylinder_add(radius=0.0065, depth=(b - a).length, location=(a + b) / 2)
        o = bpy.context.object
        o.rotation_mode = "QUATERNION"
        o.rotation_quaternion = (b - a).to_track_quat("Z", "Y")
        parts.append(add(o, orange))
    for i in range(AROUND):
        a = 2 * math.pi * i / AROUND
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.0085, minor_radius=0.0022, major_segments=16, minor_segments=8,
            location=(R * math.cos(a), R * math.sin(a), -0.0125), rotation=(math.pi / 2, 0, a),
        )
        parts.append(add(bpy.context.object, orange))
    hinge = bpy.data.objects.new("hinge", None)
    bpy.context.collection.objects.link(hinge)
    hinge.location = (0, face, -0.05)
    bpy.context.view_layer.update()
    for p in parts:
        p.parent = hinge
        p.matrix_parent_inverse = hinge.matrix_world.inverted()

    wide, tall, low = 1.83, 1.07, -0.15
    mid = low + tall / 2
    if NIGHT:
        glass = material("glass", (0.93, 0.97, 1.0), 0.02, 0, Transmission_Weight=1.0, IOR=1.12)
        glass.node_tree.nodes["Principled BSDF"].inputs["Specular IOR Level"].default_value = 0.7
        box("board", (0, face + 0.012, mid), (wide, 0.018, tall), glass, 0.003)
        paint = material("paint", (0.9, 0.9, 0.9), 0.5, emit=(1, 0.95, 0.92), power=0.10)
    else:
        board = material("board", (0.80, 0.79, 0.75), 0.55)
        nt = board.node_tree
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 6
        noise.inputs["Detail"].default_value = 9
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.30, 0.62
        ramp.color_ramp.elements[0].color = (0.60, 0.57, 0.50, 1)
        ramp.color_ramp.elements[1].color = (0.84, 0.83, 0.79, 1)
        where = nt.nodes.new("ShaderNodeTexCoord")
        nt.links.new(where.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])
        box("board", (0, face + 0.018, mid), (wide, 0.034, tall), board, 0.006)
        paint = material("paint", (0.62, 0.07, 0.02), 0.55)
    y = face + 0.0005

    def frame(cx, cz, w, h, t, mat, depth=0.004):
        box("f", (cx, y, cz + h / 2 - t / 2), (w, depth, t), mat)
        box("f", (cx, y, cz - h / 2 + t / 2), (w, depth, t), mat)
        box("f", (cx - w / 2 + t / 2, y, cz), (t, depth, h - 2 * t), mat)
        box("f", (cx + w / 2 - t / 2, y, cz), (t, depth, h - 2 * t), mat)

    frame(0, low + 0.15 + 0.229, 0.61, 0.457, 0.05, paint)
    frame(0, mid, wide, tall, 0.05 if NIGHT else 0.065, paint)
    if NIGHT:
        led = material("led", (0.1, 0, 0), 0.4, emit=(1.0, 0.006, 0.004), power=2.6)
        s = 0.014
        for cx, cz, w, h in [(0, mid + tall / 2, wide, s), (0, mid - tall / 2, wide, s), (-wide / 2, mid, s, tall), (wide / 2, mid, s, tall)]:
            box("led", (cx, face - 0.004, cz), (w, 0.016, h), led)
        # the clock above the board: 0.0
        top = mid + tall / 2 + 0.29
        box("clock", (0, face + 0.07, top), (0.66, 0.10, 0.37), material("case", (0.012, 0.012, 0.014), 0.45), 0.012)
        box("post", (0, face + 0.09, top - 0.24), (0.07, 0.05, 0.14), steel)
        lit = material("digit", (0.1, 0, 0), 0.4, emit=(1.0, 0.012, 0.006), power=3.2)
        w, h, t = 0.15, 0.27, 0.032
        for cx in (-0.14, 0.15):
            for name, dx, dz, sx, sz in [
                ("a", 0, h / 2, w - t, t), ("d", 0, -h / 2, w - t, t),
                ("b", w / 2, h / 4, t, h / 2 - t * 0.7), ("c", w / 2, -h / 4, t, h / 2 - t * 0.7),
                ("e", -w / 2, -h / 4, t, h / 2 - t * 0.7), ("f", -w / 2, h / 4, t, h / 2 - t * 0.7),
            ]:
                box(name, (cx + dx, face + 0.018, top + dz), (sx, 0.006, sz), lit, 0.004)
        box("dot", (0.005, face + 0.018, top - h / 2), (t, 0.006, t), lit, 0.004)
        box("arm", (0, face + 0.55, -0.02), (0.10, 0.95, 0.08), steel, 0.02)
    else:
        box("pole", (0, face + 0.6, -1.4), (0.12, 0.12, 4.2), steel, 0.03)
        box("arm", (0, face + 0.3, 0.3), (0.08, 0.6, 0.08), steel, 0.01)
    return hinge


def net_object(points):
    cord = material("cord", (0.86, 0.85, 0.82), 0.75, Subsurface_Weight=0.1)
    curve = bpy.data.curves.new("net", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth, curve.bevel_resolution, curve.resolution_u = 0.0031, 2, 6
    # each cord runs from the ring to the hem, zigzagging; two families cross at the knots
    lines = []
    for way in (0, 1):
        for i in range(AROUND):
            idx, at = [i], i
            for j in range(ROWS - 1):
                shift = (0 if j % 2 == 0 else 1) - (1 if (j % 2 == 0) == (way == 1) else 0)
                at = (at + shift) % AROUND
                idx.append((j + 1) * AROUND + at)
            lines.append(idx)
    for idx in lines:
        s = curve.splines.new("POLY")
        s.points.add(len(idx) - 1)
    obj = bpy.data.objects.new("net", curve)
    bpy.context.collection.objects.link(obj)
    add(obj, cord)
    knots = small("ico", 0.0052)
    add(knots, cord)
    mesh = bpy.data.meshes.new("knots")
    mesh.from_pydata([tuple(p) for p in points[AROUND:]], [], [])
    holder = bpy.data.objects.new("knots", mesh)
    bpy.context.collection.objects.link(holder)
    knots.parent = holder
    holder.instance_type = "VERTS"

    def pose(p):
        for s, idx in zip(curve.splines, lines):
            s.points.foreach_set("co", np.c_[p[idx], np.ones(len(idx))].ravel())
        curve.update_tag()
        mesh.vertices.foreach_set("co", p[AROUND:].ravel())
        mesh.update()

    return pose


# ---------------------------------------------------------------- two places
def area(at, target, size, power, color):
    data = bpy.data.lights.new("area", "AREA")
    data.size, data.energy, data.color = size, power, color
    o = bpy.data.objects.new("area", data)
    o.location = at
    o.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(o)
    return o


def arena():
    world = bpy.data.worlds.new("w")
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.006, 0.007, 0.011, 1)
    # stands: rows of people, seen only as soft colour
    seats, faces = [], []
    for row in range(26):
        dist, high = 13 + row * 0.85, -2.6 + row * 0.52 + (2.2 if row > 13 else 0)
        for x in np.arange(-22, 24, 0.52):
            if rng.random() < 0.06:
                continue
            p = (x + rng.normal(0, 0.07), dist + abs(x) ** 1.7 * -0.012, high + rng.normal(0, 0.05))
            seats.append(p)
            faces.append((p[0], p[1] - 0.05, p[2] + 0.36))
    shirts = [(0.42, 0.02, 0.03), (0.42, 0.02, 0.03), (0.02, 0.02, 0.03), (0.35, 0.34, 0.33), (0.03, 0.06, 0.20), (0.12, 0.10, 0.09)]
    cloud("shirt", np.array(seats), small("ico", 0.24), [material(f"s{i}", c, 0.9) for i, c in enumerate(shirts)])
    skins = [(0.52, 0.30, 0.20), (0.30, 0.15, 0.09), (0.62, 0.40, 0.29), (0.14, 0.07, 0.045)]
    cloud("face", np.array(faces), small("ico", 0.13), [material(f"k{i}", c, 0.8) for i, c in enumerate(skins)])
    box("wall", (0, 40, 6), (90, 0.5, 40), material("wall", (0.02, 0.02, 0.026), 0.9))
    # phones held up
    up = np.array(faces)[rng.choice(len(faces), 170, replace=False)] + [0, -0.2, 0.25]
    cloud("phone", up, small("ico", 0.035), [material("ph", emit=(0.72, 0.86, 1.0), power=26), material("ph2", emit=(1, 0.74, 0.42), power=22)])
    # the ribbon board between the tiers
    red = material("ribbon", emit=(1.0, 0.010, 0.006), power=0.62)
    pale = material("ribbon2", emit=(1.0, 0.72, 0.50), power=0.42)
    x = -24.0
    while x < 26:
        w = float(rng.choice([1.2, 2.2, 3.4]))
        box("rb", (x + w / 2, 23.6, 6.3), (w - 0.12, 0.1, 0.7), red if rng.random() < 0.68 else pale)
        x += w
    area((0, 14, 13), (0, 19, 0), 9, 620, (1.0, 0.66, 0.50))
    area((-2.6, -3.2, 4.4), (0, 0, 0.1), 0.9, 190, (1.0, 0.95, 0.88))
    area((3.6, 1.2, 2.6), (0, 0, 0.0), 0.7, 130, (1.0, 0.50, 0.36))
    area((-3.4, 2.6, 1.6), (0, 0, 0.1), 0.8, 95, (0.52, 0.68, 1.0))
    area((0.4, -2.2, -2.4), (0, 0, 0), 1.6, 22, (1.0, 0.70, 0.42))


def driveway():
    world = bpy.data.worlds.new("w")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "NISHITA"
    sky.sun_elevation, sky.sun_rotation = math.radians(12), math.radians(228)
    sky.sun_intensity, sky.sun_size = 0.42, math.radians(1.4)
    sky.air_density, sky.dust_density, sky.ozone_density = 1.1, 1.6, 1.4
    nt.links.new(sky.outputs[0], nt.nodes["Background"].inputs[0])
    nt.nodes["Background"].inputs[1].default_value = 0.20
    leaves = []
    for cx in np.arange(-24, 27, 1.5):  # a ragged line of trees, many small crowns
        far = 19 + 5 * abs(math.sin(cx * 1.7))
        top = 0.9 + 1.5 * math.sin(cx * 0.55 + 1.3) + 1.1 * math.sin(cx * 1.9) + (1.6 if cx > 7 else 0)
        for _ in range(7):
            r = rng.uniform(0.9, 1.9)
            d = rng.normal(size=(330, 3))
            d /= np.linalg.norm(d, axis=1)[:, None]
            at = [cx + rng.normal(0, 1.1), far + rng.normal(0, 1), top - rng.uniform(0, 4.2)]
            leaves.append(d * r * rng.uniform(0.5, 1.12, (330, 1)) + at)
    leaf = [material(f"l{i}", c, 0.75) for i, c in enumerate([(0.030, 0.075, 0.018), (0.050, 0.110, 0.022), (0.085, 0.150, 0.030), (0.15, 0.16, 0.035)])]
    cloud("leaf", np.concatenate(leaves), small("ico", 0.2), leaf)
    # the house the basket stands beside
    wall = material("house", (0.70, 0.55, 0.42), 0.85)
    roof = material("roof", (0.24, 0.075, 0.05), 0.8)
    box("house", (-9.5, 15.5, -1.2), (8.5, 5, 3.1), wall)
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(-9.5, 15.5 + side * 1.55, 1.3), rotation=(side * -0.55, 0, 0))
        o = bpy.context.object
        o.scale = (9.6, 3.9, 0.18)
        add(o, roof)
    box("garage", (-10.4, 12.95, -1.5), (3.4, 0.1, 2.2), material("door", (0.86, 0.85, 0.80), 0.6))
    box("window", (-7.2, 12.95, -0.9), (1.3, 0.1, 1.0), material("pane", (0.12, 0.18, 0.24), 0.1))
    box("ground", (0, 10, -3.95), (80, 60, 0.1), material("ground", (0.30, 0.29, 0.27), 0.9))
    area((-3.0, -3.6, 1.0), (0, 0, 0), 2.4, 30, (1.0, 0.86, 0.70))


# ---------------------------------------------------------------- the picture
def main():
    os.makedirs(OUT, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    hinge = basket()
    net = simulate()
    pose = net_object(net[0])
    bpy.ops.mesh.primitive_uv_sphere_add(segments=160, ring_count=80, radius=BALL)
    ball = bpy.context.object
    bpy.ops.object.shade_smooth()
    add(ball, ball_material())
    ball.rotation_mode = "XYZ"
    arena() if NIGHT else driveway()

    cam = bpy.data.cameras.new("cam")
    eye = bpy.data.objects.new("cam", cam)
    bpy.context.collection.objects.link(eye)
    eye.location = (-1.65, -3.0, -0.22)
    look = Vector((-0.72, 0.0, 0.315))
    eye.rotation_euler = (look - eye.location).to_track_quat("-Z", "Y").to_euler()
    cam.lens, cam.sensor_width = 39, 36
    cam.dof.use_dof = True
    cam.dof.focus_distance = (Vector((0, -0.12, 0)) - eye.location).length
    cam.dof.aperture_fstop, cam.dof.aperture_blades = (0.62 if NIGHT else 0.55), 0
    scene.camera = eye

    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "OPTIX"
    c = scene.cycles
    c.device, c.samples, c.use_adaptive_sampling = "GPU", SPP, True
    c.adaptive_threshold, c.use_denoising, c.denoiser = 0.02, True, "OPENIMAGEDENOISE"
    c.denoising_input_passes, c.denoising_use_gpu = "RGB_ALBEDO_NORMAL", True
    c.max_bounces, c.transmission_bounces, c.transparent_max_bounces = 7, 6, 8
    c.sample_clamp_indirect, c.caustics_refractive, c.caustics_reflective = 4, False, False
    scene.render.use_persistent_data = True
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    scene.render.resolution_percentage = PCT
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.45 if NIGHT else -1.0
    scene.render.image_settings.file_format = "PNG"

    hits = [LEAD + START + sum(AIR[:i]) for i in range(4)]
    for f in range(FIRST, LAST + 1, STEP):
        t = f * SLOW / FPS
        p = ball_at(t)
        ball.location = p
        # it leaves the hand with backspin, and every touch takes some away
        turn, spin, last = 0.0, -11.0, LEAD
        for k, h in enumerate([*hits, 99]):
            turn += spin * (min(t, h) - last if t > last else 0)
            last = min(max(t, last), h)
            spin = [4.5, -3.0, 2.2, -5.0, 0][k]
        ball.rotation_euler = (0.5 + turn * 0.25, 0.35 + turn, 0.8)
        ball.hide_render = bool(t < LEAD or p[2] < -2.2)
        shake = sum(0.011 * w * math.exp(-(t - h) * 9) * math.sin((t - h) * 62) for h, w in zip(hits, (1, 0.7, 0.45, 0.3)) if t > h)
        hinge.rotation_euler = (shake, 0, 0)
        tilt = net[min(f, len(net) - 1)].copy()
        away = 0.381 - tilt[:, 1]
        tilt[:, 2] += -away * math.sin(shake)
        pose(tilt)
        scene.render.filepath = os.path.join(OUT, f"{WHEN}-{f:04d}.png")
        bpy.ops.render.render(write_still=True)
        print("frame", f, flush=True)


main()
