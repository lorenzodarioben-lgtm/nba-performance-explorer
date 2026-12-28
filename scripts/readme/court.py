"""The hardwood: the court in 3D for the two shot pictures, a strip of floor and a rolling ball.

python court.py <work> seasons|game|strip|ball [first] [last] [step] [samples] [percent]

One unit is one foot. The basket stands at the origin and the court runs away along +y, as in the
shot archive (which counts tenths of a foot). Facing the basket, the archive's right is this scene's
-x, so every x is turned round once, here. Reads <work>/facts/*.json.
"""
import json
import math
import os
import shutil
import sys

import bpy
import numpy as np
from mathutils import Vector

WORK, MODE = sys.argv[1], sys.argv[2]
FIRST, LAST, STEP, SPP, PCT = [
    int(v) for v in (sys.argv[3:] + ["0", "999", "1", "40", "100"][len(sys.argv) - 3 :])
]
OUT = os.path.join(WORK, MODE)


def fact(name):
    with open(os.path.join(WORK, "facts", name + ".json"), encoding="utf8") as f:
        return json.load(f)


def material(name, color, rough=0.5, emit=None, power=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.12
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = power
    return m


def maple():
    """Narrow maple boards, each its own shade, under a coat of varnish."""
    m = material("maple", (0.6, 0.36, 0.17), 0.42, coat=0.75)
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Coat Roughness"].default_value = 0.085
    where = nt.nodes.new("ShaderNodeNewGeometry")
    boards = nt.nodes.new("ShaderNodeTexBrick")
    boards.offset, boards.offset_frequency = 0.37, 2
    boards.inputs["Color1"].default_value = (0.0, 0.0, 0.0, 1)
    boards.inputs["Color2"].default_value = (1.0, 1.0, 1.0, 1)
    boards.inputs["Mortar"].default_value = (0.0, 0.0, 0.0, 1)
    for k, v in {"Scale": 1, "Mortar Size": 0.006, "Bias": 0, "Brick Width": 4.6, "Row Height": 0.28}.items():
        boards.inputs[k].default_value = v
    nt.links.new(where.outputs["Position"], boards.inputs["Vector"])
    stretch = nt.nodes.new("ShaderNodeMapping")
    stretch.inputs["Scale"].default_value = (0.35, 9, 1)
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value, grain.inputs["Detail"].default_value = 1.6, 8
    nt.links.new(where.outputs["Position"], stretch.inputs["Vector"])
    nt.links.new(stretch.outputs["Vector"], grain.inputs["Vector"])
    shade = nt.nodes.new("ShaderNodeMath")
    shade.operation = "MULTIPLY_ADD"
    shade.inputs[1].default_value = 0.55
    nt.links.new(boards.outputs["Color"], shade.inputs[0])
    nt.links.new(grain.outputs["Fac"], shade.inputs[2])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[0].color = 0.28, (0.40, 0.20, 0.080, 1)
    ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 1.05, (0.72, 0.46, 0.235, 1)
    nt.links.new(shade.outputs[0], ramp.inputs["Fac"])
    seam = nt.nodes.new("ShaderNodeMix")
    seam.data_type = "RGBA"
    seam.inputs["B"].default_value = (0.13, 0.06, 0.025, 1)
    nt.links.new(boards.outputs["Fac"], seam.inputs["Factor"])
    nt.links.new(ramp.outputs["Color"], seam.inputs["A"])
    nt.links.new(seam.outputs["Result"], b.inputs["Base Color"])
    return m


def slab(name, points, mat, z=0.0, tall=0.0):
    mesh = bpy.data.meshes.new(name)
    n = len(points)
    if tall:
        v = [(x, y, z) for x, y in points] + [(x, y, z + tall) for x, y in points]
        f = [tuple(range(n))[::-1], tuple(range(n, 2 * n))] + [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
    else:
        v, f = [(x, y, z) for x, y in points], [tuple(range(n))]
    mesh.from_pydata(v, [], f)
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    mesh.materials.append(mat)
    return o


def rect(x0, y0, x1, y1, mat, z):
    return slab("r", [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], mat, z)


def ribbon(points, width, mat, z):
    """A painted line of constant width along a path."""
    p = np.array(points, float)
    d = np.gradient(p, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    side = np.c_[-d[:, 1], d[:, 0]] * width / 2
    v = [(*a, z) for a in p + side] + [(*a, z) for a in p - side]
    n = len(p)
    mesh = bpy.data.meshes.new("line")
    mesh.from_pydata(v, [], [(i, i + 1, i + 1 + n, i + n) for i in range(n - 1)])
    o = bpy.data.objects.new("line", mesh)
    bpy.context.collection.objects.link(o)
    mesh.materials.append(mat)


def around(r, a0, a1, n=120, cx=0.0, cy=0.0):
    return [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in np.linspace(a0, a1, n)]


BASE = -5.25


def court(paint_key=True):
    white = material("line", (0.82, 0.79, 0.72), 0.45, coat=0.5)
    red = material("key", (0.42, 0.018, 0.014), 0.42, coat=0.7)
    dark = material("apron", (0.016, 0.016, 0.019), 0.4, coat=0.7)
    slab("floor", [(-60, -40), (60, -40), (60, 90), (-60, 90)], maple(), 0)
    # the painted border round the playing floor
    for x0, y0, x1, y1 in [(-60, -40, 60, BASE - 0.17), (-60, -40, -25.17, 90), (25.17, -40, 60, 90)]:
        rect(x0, y0, x1, y1, dark, 0.004)
    if paint_key:
        rect(-8, BASE, 8, 13.75, red, 0.006)
    z, w = 0.012, 0.17
    ribbon([(-25, BASE), (25, BASE)], w * 1.4, white, z)
    for s in (-1, 1):
        ribbon([(25 * s, BASE - 0.1), (25 * s, 60)], w * 1.4, white, z)
        ribbon([(8 * s, BASE), (8 * s, 13.83)], w, white, z)
        ribbon([(22 * s, BASE), (22 * s, 8.95)], w, white, z)
    ribbon([(-8, 13.75), (8, 13.75)], w, white, z)
    ribbon(around(6, 0, 180, cy=13.75), w, white, z)
    for a in range(180, 360, 24):
        ribbon(around(6, a + 3, a + 15, 12, cy=13.75), w, white, z)
    ribbon(around(4, 0, 180), w, white, z)
    edge = math.degrees(math.asin(8.95 / 23.75))
    ribbon(around(23.75, edge, 180 - edge, 240), w, white, z)
    ribbon([(-25, 41.75), (25, 41.75)], w, white, z)
    ribbon(around(6, 180, 360, cy=41.75), w, white, z)


def hoop():
    orange = material("rim", (0.75, 0.09, 0.01), 0.3, coat=0.6)
    glass = material("glass", (0.85, 0.90, 0.95), 0.05, coat=0.4)
    b = glass.node_tree.nodes["Principled BSDF"]
    b.inputs["Alpha"].default_value = 0.20
    paint = material("paint", (0.85, 0.85, 0.85), 0.4)
    steel = material("steel", (0.03, 0.03, 0.035), 0.4)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.75, minor_radius=0.045, location=(0, 0, 10), major_segments=64)
    bpy.ops.object.shade_smooth()
    bpy.context.object.data.materials.append(orange)

    def bar(at, size, mat):
        bpy.ops.mesh.primitive_cube_add(size=1, location=at)
        bpy.context.object.scale = size
        bpy.context.object.data.materials.append(mat)

    y = -1.25
    bar((0, y - 0.05, 11.25), (6, 0.08, 3.5), glass)
    for cx, cz, w, h in [(0, 11.25, 6, 3.5), (0, 10.75, 2, 1.5)]:
        for s in (-1, 1):
            bar((cx, y, cz + s * (h / 2 - 0.08)), (w, 0.05, 0.16), paint)
            bar((cx + s * (w / 2 - 0.08), y, cz), (0.16, 0.05, h), paint)
    bar((0, -0.95, 9.95), (0.4, 0.7, 0.12), orange)
    bar((0, -4.1, 10.9), (0.35, 5.6, 0.35), steel)
    bar((0, -7.0, 5.4), (0.7, 0.7, 11), steel)
    cord = material("cord", (0.8, 0.79, 0.76), 0.8)
    curve = bpy.data.curves.new("net", "CURVE")
    curve.dimensions, curve.bevel_depth = "3D", 0.014
    for way in (-1, 1):
        for i in range(12):
            s = curve.splines.new("POLY")
            s.points.add(6)
            for j in range(7):
                k = j / 6
                r, a = 0.75 * (1 - 0.45 * k**0.7), 2 * math.pi * (i + way * j * 0.5) / 12
                s.points[j].co = (r * math.cos(a), r * math.sin(a), 9.96 - 1.45 * k, 1)
    o = bpy.data.objects.new("net", curve)
    bpy.context.collection.objects.link(o)
    curve.materials.append(cord)


def area(at, target, size, power, color):
    data = bpy.data.lights.new("area", "AREA")
    data.size, data.energy, data.color = size, power, color
    o = bpy.data.objects.new("area", data)
    o.location = at
    o.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(o)


def light(key=1.0):
    world = bpy.data.worlds.new("w")
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.055, 0.07, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.35
    area((-16, 6, 44), (0, 14, 0), 9, 21000 * key, (1.0, 0.93, 0.84))
    area((26, -14, 26), (0, 12, 0), 8, 7500 * key, (1.0, 0.66, 0.46))
    area((-30, 40, 22), (0, 14, 2), 12, 6000 * key, (0.62, 0.76, 1.0))


def camera(at, target, lens, ortho=None, fstop=None, focus=None):
    cam = bpy.data.cameras.new("cam")
    eye = bpy.data.objects.new("cam", cam)
    bpy.context.collection.objects.link(eye)
    eye.location = at
    eye.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    cam.lens, cam.clip_end = lens, 500
    if ortho:
        cam.type, cam.ortho_scale = "ORTHO", ortho
    if fstop:
        cam.dof.use_dof, cam.dof.aperture_fstop = True, fstop
        cam.dof.focus_distance = (Vector(focus) - Vector(at)).length
    bpy.context.scene.camera = eye
    return eye


def engine(w, h, clear=False, look="AgX - Medium High Contrast", exposure=0.0):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "OPTIX"
    c = scene.cycles
    c.device, c.samples, c.use_adaptive_sampling, c.adaptive_threshold = "GPU", SPP, True, 0.02
    c.use_denoising, c.denoiser, c.denoising_input_passes = True, "OPENIMAGEDENOISE", "RGB_ALBEDO_NORMAL"
    c.denoising_use_gpu, c.max_bounces, c.sample_clamp_indirect = True, 6, 5
    c.caustics_reflective = c.caustics_refractive = False
    r = scene.render
    r.use_persistent_data, r.film_transparent = True, clear
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, PCT
    r.image_settings.file_format, r.image_settings.color_mode = "PNG", "RGBA" if clear else "RGB"
    scene.view_settings.view_transform, scene.view_settings.look = "AgX", look
    scene.view_settings.exposure = exposure


def shoot(name):
    bpy.context.scene.render.filepath = os.path.join(OUT, name)
    bpy.ops.render.render(write_still=True)
    print("shot", name, flush=True)


def ease(k):
    return k * k * (3 - 2 * k)


def film(frames, pose):
    """Thirty pictures a second. A moment that comes back is copied, not taken again."""
    with open(os.path.join(OUT, "frames.json"), "w") as f:
        json.dump(frames, f)
    taken = {}
    for f in range(FIRST, min(LAST, len(frames) - 1) + 1, STEP):
        name, at = f"{f:04d}.png", round(frames[f], 6)
        if at in taken:
            shutil.copy(os.path.join(OUT, taken[at]), os.path.join(OUT, name))
            continue
        pose(at)
        shoot(name)
        taken[at] = name


def flowing(rows):
    """A smooth way through every row that never overshoots one, so growth does not jerk at each season."""
    step = np.diff(rows, axis=0)
    turn = step[1:] * step[:-1] > 0
    slope = np.zeros_like(rows)
    with np.errstate(divide="ignore", invalid="ignore"):
        slope[1:-1] = np.where(turn, 2 * step[1:] * step[:-1] / (step[1:] + step[:-1]), 0)

    def at(t):
        i = min(int(t), len(rows) - 2)
        k = t - i
        return (
            rows[i] * (2 * k**3 - 3 * k**2 + 1) + slope[i] * (k**3 - 2 * k**2 + k)
            + rows[i + 1] * (3 * k**2 - 2 * k**3) + slope[i + 1] * (k**3 - k**2)
        )

    return at


# ---------------------------------------------------------------- thirty seasons
def seasons():
    data = fact("grids")
    flat, step, grids = data["flat"] / 10, data["step"] / 10, data["grids"]
    keys = sorted(set().union(*grids))
    heights = np.array([[g.get(k, [0, 0]) for k in keys] for g in grids]) * 100 * 6.0  # 6 ft for each 1%
    court()
    hoop()
    light()
    ink = material("two", (0.022, 0.024, 0.030), 0.30, coat=0.5)
    red = material("three", (0.62, 0.026, 0.012), 0.34, coat=0.5)
    r = flat / math.sqrt(3) * 0.90
    columns = []
    for k in keys:
        q, j = map(int, k.split(","))
        x, y = -(q + (j & 1) / 2) * flat, j * step
        ring = [(r * math.sin(a), r * math.cos(a)) for a in np.arange(6) * math.pi / 3]
        pair = []
        for mat in (ink, red):
            o = slab("c", ring, mat, 0, 1)
            o.location = (x, y, 0)
            bevel = o.modifiers.new("b", "BEVEL")
            bevel.width, bevel.segments = 0.07, 2
            pair.append(o)
        columns.append(pair)
    camera((-29, 66, 47), (5.8, 10.2, 3.0), 36)
    engine(1600, 900)
    hold, each, last, back = 16, 7, 1, 27
    frames = [0.0] * hold
    for i in range(len(grids) - 1):
        frames += [i + (n + 1) / each for n in range(each)]
    frames += [float(len(grids) - 1)] * last
    frames += [(len(grids) - 1) * (1 - ease((n + 1) / back)) for n in range(back)]
    height = flowing(heights)

    def pose(at):
        for (two, three), (a, b) in zip(columns, height(at)):
            two.hide_render, three.hide_render = bool(a < 0.03), bool(b < 0.03)
            two.scale.z = max(a, 0.01)
            three.scale.z = max(b, 0.01)
            three.location.z = 0.0 if a < 0.03 else a

    film(frames, pose)


# ---------------------------------------------------------------- one night, 39 attempts
def game():
    shots = fact("kawhi")
    court()
    hoop()
    light(0.62)
    red = material("make", (0.75, 0.03, 0.012), 0.3, emit=(1.0, 0.03, 0.01), power=0.55)
    miss = material("miss", (0.42, 0.42, 0.44), 0.5)
    last = material("last", (1, 0.9, 0.7), 0.3, emit=(1.0, 0.66, 0.24), power=3.2)
    rng = np.random.default_rng(2019)
    arcs = []
    for n, s in enumerate(shots):
        a = np.array([-s["x"] / 10, s["y"] / 10, 0.05])
        far = math.hypot(a[0], a[1])
        if far < 1.5:  # recorded at the rim itself
            turn = 2.4 * n
            a[:2] = [1.6 * math.cos(turn), 1.6 + 1.0 * abs(math.sin(turn))]
        end = np.array([0, 0, 10.0])
        if not s["made"]:  # it comes off the ring; which way is not recorded
            turn = rng.uniform(0, 2 * math.pi)
            end = np.array([0.72 * math.cos(turn), 0.72 * math.sin(turn), 10.15])
        peak = 12.6 + 0.16 * far + (3.0 if n == len(shots) - 1 else 0)
        curve = bpy.data.curves.new("arc", "CURVE")
        curve.dimensions, curve.use_fill_caps = "3D", True
        curve.bevel_depth, curve.bevel_resolution = (0.15 if n == len(shots) - 1 else 0.095 if s["made"] else 0.042), 3
        sp = curve.splines.new("POLY")
        steps = 48
        sp.points.add(steps)
        # a parabola through the spot, the peak and the ring
        up, down = math.sqrt(peak - 0.05), math.sqrt(peak - end[2])
        for i in range(steps + 1):
            k = i / steps
            t = -up + (up + down) * k
            p = a + (end - a) * k
            sp.points[i].co = (p[0], p[1], peak - t * t, 1)
        mat = last if n == len(shots) - 1 else red if s["made"] else miss
        curve.materials.append(mat)
        o = bpy.data.objects.new("arc", curve)
        bpy.context.collection.objects.link(o)
        bpy.ops.mesh.primitive_cylinder_add(radius=0.42 if n == len(shots) - 1 else 0.30, depth=0.07, location=(a[0], a[1], 0.05), vertices=40)
        dot = bpy.context.object
        dot.data.materials.append(mat)
        arcs.append((curve, o, dot))
    camera((-26, 49, 17), (-5.2, 6.0, 7.7), 35.5)
    engine(1600, 900, exposure=-0.1)
    each, wait, final, rest = 5, 10, 24, 1
    frames = [0.0] * wait + [i / each for i in range(1, 38 * each + 1)] + [38.0] * 14
    frames += [38 + (i + 1) / final for i in range(final)] + [39.0] * rest

    def pose(at):
        for n, (curve, *parts) in enumerate(arcs):
            k = min(max(at - n, 0), 1)
            for p in parts:
                p.hide_render = bool(k <= 0)
            curve.bevel_factor_end = max(k, 0.001)

    film(frames, pose)


# ---------------------------------------------------------------- pieces for the drawn pictures
def strip():
    """The front edge of the floor, for the dividers and the panels that lie on wood."""
    world = bpy.data.worlds.new("w")  # an even sky and no lamps, so nothing is mirrored in the varnish
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (1.0, 0.95, 0.88, 1)
    slab("floor", [(-60, -40), (60, -40), (60, 90), (-60, 90)], maple(), 0)
    camera((0, 10, 40), (0, 10.001, 0), 50, ortho=44)
    engine(1600, 900, exposure=-0.1)
    shoot("floor.png")


def ball():
    sys.argv = [sys.argv[0], WORK, "night"]
    from importlib import util

    where = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hoop.py")
    text = open(where, encoding="utf8").read().rsplit("\nmain()", 1)[0]
    spec = util.spec_from_loader("hoop", loader=None)
    mod = util.module_from_spec(spec)
    mod.__file__ = where
    exec(compile(text, where, "exec"), mod.__dict__)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=160, ring_count=80, radius=1)
    o = bpy.context.object
    bpy.ops.object.shade_smooth()
    mat = mod.ball_material()
    for node in mat.node_tree.nodes:
        if node.type == "TEX_VORONOI":
            node.inputs["Scale"].default_value = 42
        if node.type == "BUMP":
            node.inputs["Distance"].default_value *= 6
    o.data.materials.append(mat)
    world = bpy.data.worlds.new("w")
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.2, 0.2, 0.24, 1)
    area((-4, -5, 7), (0, 0, 0), 3, 900, (1.0, 0.95, 0.88))
    area((6, -1, 1), (0, 0, 0), 3, 260, (1.0, 0.5, 0.34))
    area((0, 3, 5), (0, 0, 0), 3, 500, (0.7, 0.8, 1.0))
    camera((0, -10, 0), (0, 0, 0), 50, ortho=2.04)
    engine(220, 220, clear=True, exposure=0.2)
    for f in range(16):
        o.rotation_mode = "XYZ"
        o.rotation_euler = (0.35, f / 16 * 2 * math.pi, 0.5)
        shoot(f"{f:02d}.png")


os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
{"seasons": seasons, "game": game, "strip": strip, "ball": ball}[MODE]()
