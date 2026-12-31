"""Builds what stands outside the study windows, and calculates its light.

    python art/garden.py CACHE_FOLDER YEAR OUT_FOLDER [SAMPLES]      (Blender as a Python module, plus scikit-image)

1926: two flower beds of bare earth, lit by the windows. 2026: the lawn, a dead stick, and the elm with a tin in its fork.
Blender's axes: x points away from the house, z is up, and 0 is the floor of the study.
"""
import json
import math
import os
import pathlib
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image
from skimage.measure import marching_cubes

CACHE, YEAR, OUT = pathlib.Path(sys.argv[1]).resolve(), sys.argv[2], os.path.abspath(sys.argv[3])
SAMPLES = int((sys.argv[4:] or [64])[0])
OLD = YEAR == '2026'
WALL, GROUND = 3.0, -.35              # the outer face of the house, and the lawn
WINDOWS = {'desk': -1.15, 'fire': 1.35}
SEED = (4.2, .1)                      # where a seed goes in: x, and y from the middle of the window
FORK = np.array([4.5, 1.5, 2.35])
CLIMB = np.array([[3.0, 1.35, 1.55], [3.45, 1.2, 2.5], [3.85, 1.15, 3.1]])     # the way up, kept clear of branches
rng = np.random.default_rng(1926)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
objects = {}


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


# ---------- materials ----------

def material(name, diff, nor=None, rough=.8, clip=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not clip
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = rough
    t = nt.nodes.new('ShaderNodeTexImage')
    t.image = bpy.data.images.load(str(diff))
    nt.links.new(t.outputs[0], b.inputs['Base Color'])
    if clip:
        nt.links.new(t.outputs[1], b.inputs['Alpha'])
    if nor:
        n, nm = nt.nodes.new('ShaderNodeTexImage'), nt.nodes.new('ShaderNodeNormalMap')
        n.image = bpy.data.images.load(str(nor))
        n.image.colorspace_settings.name = 'Non-Color'
        nt.links.new(n.outputs[0], nm.inputs['Color'])
        nt.links.new(nm.outputs[0], b.inputs['Normal'])
    return m


scan = lambda n, k: CACHE / 'textures' / n / f'{k}.jpg'
made = lambda n: CACHE / 'made' / n
M = {
    'bark': material('bark', scan('bark_brown_02', 'diff'), scan('bark_brown_02', 'nor'), .85),
    'soil': material('soil', scan('farm_soil', 'diff'), scan('farm_soil', 'nor'), .9),
    'lawn': material('lawn', scan('forest_leaves_02', 'diff'), scan('forest_leaves_02', 'nor'), .9),
    'brick': material('brick', scan('brick_wall_04', 'diff'), scan('brick_wall_04', 'nor'), .9),
    'leaves': material('leaves', made('leaves.png'), None, .6, clip=True),
    'tin': material('tin', made('tin.jpg'), None, .6),
}


def mesh(name, verts, faces, uv, mat, smooth=True):
    """`uv` holds one pair for every corner of every face."""
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(verts, float).tolist(), [], np.asarray(faces).tolist() if not isinstance(faces, list) else faces)
    me.materials.append(M[mat])
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.validate()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    objects[name] = o
    return o


def noise(p, size, seed=0):
    """Smooth noise at points in space, between -1 and 1."""
    p = np.asarray(p, float) / size + 100 + seed * 17.3
    i = np.floor(p).astype(np.int64)
    f = p - i
    f = f * f * (3 - 2 * f)
    total = 0
    for c in np.ndindex(*(2,) * p.shape[-1]):
        k = i + c
        h = sum(k[..., d] * q for d, q in zip(range(p.shape[-1]), (374761393, 668265263, 2147483647))) + seed * 144269
        h = (h ^ (h >> 13)) * 1274126177
        h = ((h ^ (h >> 16)) & 0xffff) / 32767.5 - 1
        total = total + h * np.prod([f[..., d] if c[d] else 1 - f[..., d] for d in range(p.shape[-1])], 0)
    return total


# ---------- the ground ----------

def height(x, y):
    p = np.stack([x, y], -1)
    return GROUND + .05 * noise(p, 1.7) + .018 * noise(p, .42, 1) + .008 * noise(p, .13, 2)


def grid(name, xs, ys, z, mat, tile):
    x, y = np.meshgrid(xs, ys, indexing='ij')
    v = np.stack([x, y, z(x, y)], -1).reshape(-1, 3)
    n, m = len(xs), len(ys)
    a = (np.arange(n - 1)[:, None] * m + np.arange(m - 1)).ravel()
    f = np.stack([a, a + m, a + m + 1, a + 1], -1)
    # Turned and bent a little, so that the eye finds no repeating pattern.
    q = v[:, :2]
    q = np.stack([q[:, 0] * .8 + q[:, 1] * .6, q[:, 1] * .8 - q[:, 0] * .6], 1) / tile
    q = q + .22 * np.stack([noise(v[:, :2], 1.5, 21), noise(v[:, :2], 1.5, 22)], 1) + .5 * np.stack([noise(v[:, :2], 5.1, 23), noise(v[:, :2], 5.1, 24)], 1)
    return mesh(name, v, f, q[f], mat)


def spread(near, far, first, grow):
    out, step = [near], first
    while out[-1] < far:
        out.append(out[-1] + step)
        step *= grow
    return np.array(out)


def bed_depth(x, y, c):
    """How far a point lies inside the bed under a window: a half round against the wall, with a ragged edge."""
    p = np.stack([x, y], -1)
    r = (np.clip(x - WALL, 0, None) / 1.95) ** 2.6 + (np.abs(y - c) / 1.04) ** 2.6
    return (1 - r) * .55 + .1 * noise(p, .3, 5) + .07 * noise(p, .09, 6)


def ground():
    side = spread(1.8, 11, .06, 1.06)
    ys = np.concatenate([-side[::-1], np.arange(-1.74, 1.8, .06), side])
    grid('lawn', spread(WALL, 15, .045, 1.032), ys, height, 'lawn', 2.3)
    if OLD:
        return
    for bed, c in WINDOWS.items():
        def z(x, y, c=c):
            p = np.stack([x, y], -1)
            deep = np.clip(bed_depth(x, y, c) / .3, 0, 1) ** .7
            clods = .07 * np.abs(noise(p, .19, 3)) + .035 * np.abs(noise(p, .08, 4)) + .01 * noise(p, .03, 7)
            return height(x, y) + .006 + deep * (.03 + clods)
        grid(f'bed_{bed}', np.arange(WALL, 5.05, .02), np.arange(c - 1.1, c + 1.12, .02), z, 'soil', .8)
        # The little heap over a planted seed.
        sx, sy = SEED[0], c + SEED[1]
        r, a = np.meshgrid(np.linspace(0, 1, 14), np.linspace(0, 2 * np.pi, 41)[:-1], indexing='ij')
        x, y = sx + .13 * r * np.cos(a), sy + .13 * r * np.sin(a)
        p = np.stack([x, y], -1)
        top = z(x, y) - .016 * r ** 3 + (1 - r ** 2) * (.05 * np.exp(-(r / .6) ** 2) + .02 * np.abs(noise(p, .035, 8)) + .008 * noise(p, .014, 9))
        v = np.stack([x, y, top], -1).reshape(-1, 3)
        f = [(i * 40 + j, (i + 1) * 40 + j, (i + 1) * 40 + (j + 1) % 40, i * 40 + (j + 1) % 40) for i in range(13) for j in range(40)]
        mesh(f'heap_{bed}', v, f, [v[k][:2] / .8 for q in f for k in q], 'soil')
    # The last leaves of the old elm.
    places = []
    while len(places) < 420:
        x, y = WALL + .1 + 3.4 * rng.random() ** 1.3, rng.uniform(-3.2, 3.2)
        c = min(WINDOWS.values(), key=lambda w: abs(w - y))
        if math.hypot(x - SEED[0], y - c - SEED[1]) < .22:
            continue
        x_, y_ = np.array(x), np.array(y)
        inside = float(np.clip(bed_depth(x_, y_, c) / .3, 0, 1)) ** .7
        p = np.stack([x_, y_], -1)
        up = float(height(x_, y_)) + .012 + inside * (.03 + float(.07 * np.abs(noise(p, .19, 3)) + .035 * np.abs(noise(p, .08, 4))))
        a = rng.uniform(0, 2 * math.pi)
        places.append((np.array([x, y, up]), unit([math.cos(a), math.sin(a), rng.normal(0, .15)]), np.array([rng.normal(0, .3), rng.normal(0, .3), 1]), rng.uniform(.05, .09)))
    leaf_mesh('litter', places)


def plinth():
    """The foot of the wall under the windows, seen when you lean out."""
    ys, zs = np.array([-9, 9.]), np.array([-.6, .94])
    v = [(WALL, y, z) for y in ys for z in zs]
    f = [(0, 2, 3, 1)]
    mesh('plinth', v, f, [(v[k][1] / 1.6, v[k][2] / 1.6) for q in f for k in q], 'brick', smooth=False)


# ---------- the elm ----------

class Branch:
    def __init__(self, points, radii, depth):
        self.p, self.r, self.depth = np.asarray(points, float), np.asarray(radii, float), depth
        steps = np.linalg.norm(np.diff(self.p, axis=0), axis=1)
        self.along = np.concatenate([[0], np.cumsum(steps)])
        self.thick = float(self.r.mean())
        self.turns = max(1, round(2 * math.pi * self.thick / .95))         # how often the bark goes round


def curve(points, radii, step=.12):
    """A smooth line through a few points."""
    p = np.asarray(points, float)
    full = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out, r = [], []
    for i in range(len(p) - 1):
        a, b, c, d = full[i:i + 4]
        n = max(2, int(np.linalg.norm(c - b) / step))
        for t in np.arange(n) / n:
            out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
            r.append(radii[i] + (radii[i + 1] - radii[i]) * t)
    return np.array(out + [p[-1]]), np.array(r + [radii[-1]])


def clear_of_way(p, room):
    """Branches stay out of the house, and out of the way of whoever climbs."""
    p = np.atleast_2d(p)
    if (p[:, 0] < WALL + .12).any():
        return False
    way = np.vstack([CLIMB, FORK + [0, 0, .3]])
    for a, b in zip(way, way[1:]):
        t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)[:, None]
        if (np.linalg.norm(p - a - t * (b - a), axis=1) < room).any():
            return False
    return True


def elm():
    branches = [Branch(*curve([(4.52, 1.5, -.75), (4.5, 1.5, 0), (4.47, 1.52, 1.1), FORK - [0, 0, .35], FORK], [.52, .43, .37, .36, .34]), 0)]
    for k in range(8):                                                       # roots
        a = k * math.pi / 4 + rng.uniform(-.25, .25)
        d = np.array([math.cos(a), math.sin(a), 0])
        q = np.array([-d[1], d[0], 0]) * rng.uniform(-.25, .25)
        reach = rng.uniform(.95, 1.45) if d[0] > -.3 else rng.uniform(.75, .95)
        base = np.array([4.52, 1.5, 0])
        branches.append(Branch(*curve([base + d * .2 + [0, 0, .32], base + d * .46 + [0, 0, -.12], base + d * .75 + q * .6 + [0, 0, -.36], base + d * reach + q + [0, 0, -.52]], [.17, .15, .1, .05]), 0))
    limbs = [
        ([FORK - [0, 0, .25], FORK + [.3, .12, .4], FORK + [.75, .2, 1.35], FORK + [1.1, .7, 2.7], FORK + [1.3, 1.1, 4.6]], [.27, .23, .18, .13, .05]),
        ([FORK - [0, 0, .25], FORK + [-.1, .36, .42], FORK + [-.3, .95, 1.4], FORK + [-.2, 1.7, 2.7], FORK + [.3, 2.3, 4.4]], [.25, .21, .165, .11, .04]),
        ([FORK - [0, 0, .25], FORK + [.12, -.38, .42], FORK + [.1, -1.0, 1.25], FORK + [-.2, -1.75, 2.4], FORK + [-.1, -2.3, 4.2]], [.24, .2, .155, .1, .04]),
        ([(4.45, 1.4, 1.15), (4.25, 1.0, 1.42), (3.95, .4, 1.75), (3.8, -.4, 2.1), (3.9, -1.3, 2.55), (4.1, -2.3, 3.2)], [.17, .145, .12, .1, .07, .03]),
        ([(4.55, 1.6, 1.5), (4.9, 1.9, 1.8), (5.5, 2.4, 2.2), (6.2, 2.7, 2.8)], [.15, .12, .08, .03]),
    ]
    grown = [Branch(*curve(p, r), 1) for p, r in limbs]
    queue = list(grown)
    while queue:
        b = queue.pop()
        branches.append(b)
        if b.depth >= 4:
            continue
        length = b.along[-1]
        count = int(length * (3.2, 5, 8.5)[b.depth - 1]) + 1
        for t in np.sort(rng.uniform(.22, .99, count)):
            i = min(int(t * (len(b.p) - 1)), len(b.p) - 2)
            ahead = unit(b.p[i + 1] - b.p[i])
            aside = unit(np.cross(ahead, rng.normal(size=3)))
            lean = rng.uniform(.55, 1.15)
            d = unit(ahead * math.cos(lean) + aside * math.sin(lean) + [0, 0, .12])
            long = length * rng.uniform(.28, .5) * (1.15 - .6 * t)
            r = min(b.r[i] * .62, .003 + long * .021)
            if long < .1:
                continue
            n = max(4, int(long / .09))
            pts, here, bend = [b.p[i]], b.p[i], d
            for _ in range(n):
                bend = unit(bend + rng.normal(scale=.13, size=3) + [0, 0, (.05, .03, -.03)[b.depth - 1]])
                here = here + bend * long / n
                pts.append(here)
            if not clear_of_way(pts, .42) or here[2] < GROUND + 1.2:
                continue
            queue.append(Branch(pts, np.linspace(r, max(.0025, r * .18), n + 1), b.depth + 1))
    return branches


def segments(branches):
    a, b, ra, rb, who, at = [], [], [], [], [], []
    for k, br in enumerate(branches):
        for i in range(len(br.p) - 1):
            a.append(br.p[i]); b.append(br.p[i + 1]); ra.append(br.r[i]); rb.append(br.r[i + 1]); who.append(k); at.append(br.along[i])      # noqa: E702
    return tuple(map(np.array, (a, b, ra, rb, who, at)))


def bark_place(points, segs, branches):
    """Which branch a point of the surface belongs to, and where on the bark it lies: around, along, and an axis to unwrap from."""
    a, b, ra, rb, who, at = segs
    d = b - a
    l2 = (d * d).sum(1)
    inner = (who == 0) & (a[:, 2] > FORK[2] - .42)
    best = np.empty(len(points), int)
    share = np.empty(len(points))
    for s in range(0, len(points), 4000):
        p = points[s:s + 4000, None]
        t = np.clip(((p - a) * d).sum(-1) / l2, 0, 1)
        far = np.linalg.norm(p - a - t[..., None] * d, axis=-1) - (ra + (rb - ra) * t)
        far[:, inner] = 9                                                 # the bark of the limbs covers the end of the trunk
        k = far.argmin(1)
        best[s:s + 4000], share[s:s + 4000] = k, t[np.arange(len(k)), k]
    return best, share


def bark_uv(points, seg, segs, branches):
    a, b, _, _, who, at = segs
    axis = b[seg] - a[seg]
    length = np.linalg.norm(axis, axis=1, keepdims=True)
    axis = axis / length
    rel = points - a[seg]
    along = (rel * axis).sum(1)
    x = np.array([1., 0, 0]) - axis * axis[:, :1]
    x /= np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-6)
    y = np.cross(axis, x)
    turns = np.array([br.turns for br in branches])[who[seg]]
    thick = np.array([br.thick for br in branches])[who[seg]]
    u = np.arctan2((rel * y).sum(1), (rel * x).sum(1)) / (2 * np.pi) * turns
    return np.stack([u + who[seg] * .37, (at[seg] + along) * turns / (2 * np.pi * thick)], 1), turns


def solid_wood(branches, tin_at):
    """The trunk and thick limbs as one body, swelling where they join, with the tin sunk into the fork."""
    low, high, h = np.array([2.98, .1, -.62]), np.array([6.1, 3.3, 4.35]), .02
    axes = [np.arange(l, t, h, dtype=np.float32) for l, t in zip(low, high)]
    d = np.full([len(q) for q in axes], 1.0, np.float32)
    used = []
    for br in branches:
        keep = [i for i in range(len(br.p) - 1) if br.r[i] > .035 and br.depth < 4]
        if not keep:
            continue
        one = np.full_like(d, 1.0)
        for i in keep:
            a, b, ra, rb = br.p[i], br.p[i + 1], br.r[i], br.r[i + 1]
            pad = max(ra, rb) + .26
            cut = tuple(slice(max(0, int((min(a[k], b[k]) - pad - low[k]) / h)), max(0, int((max(a[k], b[k]) + pad - low[k]) / h) + 1)) for k in range(3))
            g = np.meshgrid(*(axes[k][cut[k]] for k in range(3)), indexing='ij', sparse=True)
            if any(q.size == 0 for q in g):
                continue
            v = b - a
            t = np.clip(sum((g[k] - a[k]) * v[k] for k in range(3)) / (v @ v), 0, 1)
            far = np.sqrt(sum((g[k] - a[k] - t * v[k]) ** 2 for k in range(3))) - (ra + (rb - ra) * t)
            one[cut] = np.minimum(one[cut], far)
        k = .16 if br.depth <= 1 else .05
        mixing = np.clip(k - np.abs(d - one), 0, None) / k
        d = np.minimum(d, one) - mixing ** 2 * k / 4
        used.append(br)
    g = np.stack(np.meshgrid(*axes, indexing='ij'), -1)
    d += (.022 * noise(g, .5, 11) + .012 * noise(g, .17, 12)).astype(np.float32)
    # The tin: hollow out its bed, and roll a lip of bark over its edges.
    place, turn, size = tin_at(d, low, h)
    local = (g - place) @ turn
    out = np.abs(local[..., :2]) - size[:2] / 2
    rim = np.hypot(np.linalg.norm(np.maximum(out, 0), axis=-1) + np.minimum(out.max(-1), 0) - .012, local[..., 2] - size[2] * .1)
    lip = rim - .034 - .02 * noise(g, .1, 13)
    mixing = np.clip(.07 - np.abs(d - lip), 0, None) / .07
    d = np.minimum(d, lip) - mixing ** 2 * .07 / 4
    box = np.maximum(out.max(-1), np.abs(local[..., 2]) - size[2] / 2) - .001
    d = np.maximum(d, -box)
    above = (out.max(-1) < -.012) & (local[..., 2] > 0) & (local[..., 2] < .12)      # nothing grows over the lid itself
    d = np.where(above, np.maximum(d, .02), d)
    v, f, _, _ = marching_cubes(d.astype(np.float32), 0, spacing=(h, h, h))
    a, b, c = (v[f[:, k]] for k in range(3))
    if (a * np.cross(b, c)).sum() < 0:                                      # the outside must face outwards
        f = f[:, ::-1]
    return v + low, f, used, (place, turn, size)


def tin_seat(size):
    """The tin lies in the fork and faces whoever has climbed up."""
    z = unit(CLIMB[-1] - FORK - [0, 0, .25])
    x = unit(np.cross([0, 0, 1], z))
    turn = np.stack([x, np.cross(z, x), z], 1)

    def find(d, low, h):
        for step in np.arange(0, 1.2, .01):
            p = FORK + z * step
            i = tuple(((p - low) / h).round().astype(int))
            if d[i] > -.012:
                return p, turn, size
        raise SystemExit('the fork has no surface')
    return find


def tin_model(place, turn, size):
    """A box with round corners, a lid with a rolled edge, and a slight dent."""
    w, d, t = size
    corner, n = .016, 8

    def outline(grow):
        pts = []
        for cx, cy, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
            for a in np.linspace(0, 90, n):
                q = math.radians(a0 + a)
                pts.append((cx * (w / 2 - corner) + math.cos(q) * (corner + grow), cy * (d / 2 - corner) + math.sin(q) * (corner + grow)))
        return np.array(pts)
    rings = [(-.001, -t / 2), (0, -t / 2 + .001), (0, t * .12), (.0014, t * .13), (.0014, t / 2 - .003), (.0006, t / 2 - .0008), (-.0008, t / 2), (-.004, t / 2 - .0006), (-.007, t / 2 + .0002)]
    m = n * 4
    v, uv = [], []
    around = np.linalg.norm(np.diff(np.vstack([outline(0), outline(0)[:1]]), axis=0), axis=1)
    around = np.concatenate([[0], np.cumsum(around)]) / around.sum()
    for g, z in rings:
        v += [(x, y, z) for x, y in outline(g)]
    for k in range(1, 7):                                                  # the lid, towards its middle
        s = 1 - k / 6.0
        v += [(x * s, y * s, t / 2 + .0002 + .0016 * math.sin(math.pi * s) - .002 * math.exp(-((x * s - .03) ** 2 + (y * s + .01) ** 2) / .0004)) for x, y in outline(-.007)]
    faces = []
    rows = len(v) // m
    top = lambda p: (.5 + p[0] / w, 1 - (.5 - p[1] / d) * 683 / 1024)
    for r in range(rows - 1):
        for j in range(m):
            k = (j + 1) % m
            faces.append((r * m + j, r * m + k, (r + 1) * m + k, (r + 1) * m + j))
            if r < 5:
                h0, h1 = ((v[q * m][2] / t + .5) * .31 for q in (r, r + 1))
                uv += [(around[j], h0), (around[j + 1], h0), (around[j + 1], h1), (around[j], h1)]
            else:
                uv += [top(v[q]) for q in faces[-1]]
    quads = np.array(faces)
    p = np.array(v)
    if (p[quads[:, 0]] * np.cross(p[quads[:, 1]], p[quads[:, 2]])).sum() < 0:
        raise SystemExit('the tin is inside out')
    world = p @ turn.T + place
    return mesh('tin', world, faces, uv, 'tin')


def tubes(branches):
    v, faces, uv = [], [], []
    for br in branches:
        first = next((i for i in range(len(br.p)) if br.r[i] <= .045 or br.depth >= 4 or br.p[i][2] > 4.1 or br.p[i][0] > 5.95 or not .2 < br.p[i][1] < 3.15), None)
        if first is None or first > len(br.p) - 2:
            continue
        first = max(0, first - 1)
        p, r = br.p[first:], br.r[first:]
        sides = 10 if r[0] > .05 else 6 if r[0] > .02 else 3
        if r[0] < .02:                                                    # fine twigs need fewer bends
            keep = np.unique(np.linspace(0, len(p) - 1, max(3, len(p) // 2)).round().astype(int))
        else:
            keep = np.arange(len(p))
        along = br.along[first:][keep]
        p, r = p[keep], r[keep]
        ahead = np.gradient(p, axis=0)
        ahead /= np.linalg.norm(ahead, axis=1, keepdims=True)
        x = np.array([1., 0, 0]) - ahead * ahead[:, :1]
        x /= np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-6)
        y = np.cross(ahead, x)
        start = len(v)
        for i in range(len(p)):
            for s in range(sides):
                a = 2 * math.pi * s / sides
                v.append(p[i] + (x[i] * math.cos(a) + y[i] * math.sin(a)) * r[i])
        scale = br.turns / (2 * math.pi * max(br.thick, .03))
        for i in range(len(p) - 1):
            for s in range(sides):
                q = (s + 1) % sides
                faces.append((start + i * sides + s, start + i * sides + q, start + (i + 1) * sides + q, start + (i + 1) * sides + s))
                h0, h1 = along[i] * scale, along[i + 1] * scale
                uv += [(s / sides * br.turns, h0), ((s + 1) / sides * br.turns, h0), ((s + 1) / sides * br.turns, h1), (s / sides * br.turns, h1)]
    return mesh('branches', v, faces, uv, 'bark')


def leaf_mesh(name, places):
    """Each leaf is folded along its middle and curls a little. `places` holds a point, a way to hang, a way to face, and a size."""
    v, faces, uv = [], [], []
    for at, down, face, size in places:
        side = unit(np.cross(down, face))
        face = np.cross(side, down)
        kind, fold, curl = rng.integers(4), rng.uniform(.1, .35), rng.uniform(-.25, .3)
        i = len(v)
        for t in (0, .5, 1):
            for s in (-1, 0, 1):
                v.append(at + down * size * t + side * size * .5 * s * math.cos(fold) + face * size * (abs(s) * .5 * math.sin(fold) + curl * (t - .5) ** 2))
        for r in range(2):
            for c in range(2):
                a = i + r * 3 + c
                faces.append((a, a + 1, a + 4, a + 3))
                uv += [((kind + (c + dc) / 2) / 4, (r + dr) / 2) for dc, dr in ((0, 0), (1, 0), (1, 1), (0, 1))]
    return mesh(name, v, faces, uv, 'leaves')


def grow():
    branches = elm()
    v, f, used, seat = solid_wood(branches, tin_seat(np.array([.17, .113, .042])))
    segs = segments(used)
    bark = np.asarray(Image.open(scan('bark_brown_02', 'disp')).convert('L').resize((1024, 1024)), np.float32) / 255
    seg, _ = bark_place(v, segs, used)
    uv, _ = bark_uv(v, seg, segs, used)
    thick = np.array([b.thick for b in used])[segs[4][seg]]
    lift = bark[((1 - uv[:, 1] % 1) * 1023).astype(int), (uv[:, 0] % 1 * 1023).astype(int)] - .5
    n = np.zeros_like(v)
    c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3):
        np.add.at(n, f[:, k], c)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    place, turn, size = seat
    near = np.linalg.norm(((v - place) @ turn) / (size * [.62, .66, 1.2]), axis=1)
    v = v + n * (lift * np.clip(thick * .13, .004, .042) * np.clip(near - .8, 0, 1))[:, None]
    o = mesh('trunk', v, f, np.zeros((len(f) * 3, 2)), 'bark')
    mod = o.modifiers.new('thin', 'DECIMATE')
    mod.ratio = min(1, 60000 / len(f))
    bpy.context.view_layer.update()
    thin = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    v = np.array([q.co for q in thin.vertices])
    f = np.array([p.vertices[:] for p in thin.polygons])
    bpy.data.objects.remove(objects.pop('trunk'))
    seg, _ = bark_place(v[f].mean(1), segs, used)
    middle, turns = bark_uv(v[f].mean(1), seg, segs, used)
    corners = np.stack([bark_uv(v[f[:, k]], seg, segs, used)[0] for k in range(3)], 1)
    corners[..., 0] -= np.round((corners[..., 0] - middle[:, None, 0]) / turns[:, None]) * turns[:, None]
    mesh('trunk', v, f, corners, 'bark')
    print('trunk faces', len(f), flush=True)
    tin_model(*seat)
    tubes(branches)

    hanging = []
    for b in branches:
        if b.depth < 3:
            continue
        for _ in range(rng.poisson(2.2 if b.depth == 3 else 1.7)):
            i = rng.integers(max(1, len(b.p) // 3), len(b.p))
            at = b.p[i]
            if at[2] > 6.6 or not clear_of_way(at, .3):
                continue
            hanging.append((at, unit([rng.normal(0, .45), rng.normal(0, .45), -1]), rng.normal(size=3), rng.uniform(.055, .1)))
    leaf_mesh('leaves', hanging)
    fallen = []
    for _ in range(900):
        a, r = rng.uniform(0, 2 * math.pi), 3.4 * math.sqrt(rng.uniform(.02, 1))
        x, y = 4.5 + r * math.cos(a), 1.5 + r * math.sin(a)
        if x > WALL + .05 and math.hypot(x - 4.5, y - 1.5) > .5:
            z = height(np.array(x), np.array(y))
            a = rng.uniform(0, 2 * math.pi)
            fallen.append((np.array([x, y, z + .008]), unit([math.cos(a), math.sin(a), rng.normal(0, .12)]), np.array([rng.normal(0, .25), rng.normal(0, .25), 1]), rng.uniform(.05, .095)))
    leaf_mesh('fallen', fallen)
    print('elm:', len(branches), 'branches,', len(hanging), 'leaves', flush=True)


def stick():
    y = WINDOWS['desk'] + SEED[1]
    base = np.array([SEED[0], y, height(np.array(SEED[0]), np.array(y)) - .03])
    twigs = [Branch(*curve([base, base + [.01, .015, .17], base + [-.012, .03, .35], base + [.02, .015, .52]], [.011, .009, .007, .003], .03), 4)]
    for t, d in ((5, (.13, .07, .1)), (8, (-.11, .08, .1)), (11, (.06, -.1, .09))):
        p = twigs[0].p[t]
        twigs.append(Branch([p, p + np.array(d) * .5, p + np.array(d)], [.0055, .004, .002], 4))
    o = tubes(twigs)
    objects['stick'] = objects.pop('branches')
    o.name = o.data.name = 'stick'


# ---------- light ----------

def lamp(at, watts, colour, size, aim):
    data = bpy.data.lights.new('light', 'AREA')
    data.energy, data.color, data.shape, data.size, data.size_y = watts, colour, 'RECTANGLE', *size
    o = bpy.data.objects.new('light', data)
    o.location = at
    o.rotation_euler = (Vector(aim) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)


def bake(names):
    for name in names:
        o = objects[name]
        layer = o.data.color_attributes.new('Light', 'FLOAT_COLOR', 'POINT')
        o.data.color_attributes.active_color = layer
        o.data.color_attributes.render_color_index = 0
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, target='VERTEX_COLORS')
        print('lit', name, len(o.data.vertices), flush=True)


def light(o):
    a = np.empty(len(o.data.vertices) * 4, np.float32)
    o.data.color_attributes['Light'].data.foreach_get('color', a)
    return a.reshape(-1, 4)


def lit_leaves(colour, p, name):
    """The picture of a leaf is see-through at its corners, and Blender gives no light to what is see-through.
    So the corners take theirs from the brightest one, or from the leaves around it if that is hidden too."""
    from scipy.spatial import cKDTree
    c, middle = colour.reshape(-1, 9, 3), p.reshape(-1, 9, 3).mean(1)
    best = c[np.arange(len(c)), c.sum(2).argmax(1)]
    near = np.median(best[cKDTree(middle).query(middle, k=12)[1]], axis=1)
    best = np.maximum(best, near * .55)
    print(name, 'corners that were nearly black:', round(float((colour.sum(1) < .15 * np.repeat(near, 9, 0).sum(1)).mean()), 3))
    return np.maximum(c, best[:, None] * .8).reshape(-1, 3)


ground()
plinth()
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
sky = world.node_tree.nodes['Background'].inputs
scene.cycles.samples, scene.cycles.max_bounces, scene.cycles.use_denoising = SAMPLES, 4, False
if OLD:
    sky[0].default_value, sky[1].default_value = (.86, .94, 1, 1), 1
    stick()
    bake(['lawn', 'plinth', 'stick'])
    # The lawn again, as it is with a tree standing on it.
    bare = objects['lawn']
    under = bare.copy()
    under.data = bare.data.copy()
    under.name = under.data.name = 'lawn_shaded'
    under.data.color_attributes.remove(under.data.color_attributes['Light'])
    scene.collection.objects.link(under)
    objects['lawn_shaded'] = under
    bare.hide_render = objects['stick'].hide_render = True
    grow()
    bake(['lawn_shaded', 'trunk', 'branches', 'leaves', 'fallen', 'tin'])
else:
    sky[0].default_value, sky[1].default_value = (.36, .52, 1, 1), .16
    for bed, c in WINDOWS.items():
        lamp((WALL + .02, c, 1.87), 5 if bed == 'fire' else 3, (1, .62, .3), (1.05, 1.75), (WALL + 1.6, c, .2))
    beds = [n for n in objects if n.startswith('bed_')]
    heaps = [n for n in objects if n.startswith('heap_')]
    for n in heaps:
        objects[n].hide_render = True
    # Grass and earth cover each other in places, so each is lit without the other.
    for n in beds:
        objects[n].hide_render = True
    bake(['lawn', 'plinth'])
    objects['lawn'].hide_render = True
    for n in beds:
        objects[n].hide_render = False
    bake([*beds, 'litter'])
    for n in heaps:
        objects[n].hide_render = False
    bake(heaps)

# Stored between 0 and 1 with one scale for everything. The lawn fades out towards the painted distance.
top = max(float(np.percentile(light(o)[:, :3], 99.5)) for n, o in objects.items() if n not in ('leaves', 'branches'))
for name, o in objects.items():
    o.name = o.data.name = name
    a = light(o)
    a[:, :3] = np.clip(a[:, :3] / top, 0, 1)
    a[:, 3] = 1
    if name in ('litter', 'fallen', 'leaves'):              # nine corners to a leaf
        a[:, :3] = lit_leaves(a[:, :3], np.array([v.co for v in o.data.vertices]), name)
    if name.startswith('lawn'):
        p = np.array([v.co for v in o.data.vertices])
        far = np.hypot(p[:, 0] - WALL, p[:, 1] - .2)
        a[:, 3] = np.clip((9.5 - far) / 4.5, 0, 1)
    if name.startswith('bed_'):                             # the earth crumbles away into the grass
        p = np.array([v.co for v in o.data.vertices])[:, :2]
        a[:, 3] = np.clip((bed_depth(p[:, 0], p[:, 1], WINDOWS[name[4:]]) - .03 + .06 * noise(p, .045, 9)) / .1, 0, 1)
    o.data.color_attributes['Light'].data.foreach_set('color', a.ravel())
    o.hide_render = False
os.makedirs(OUT, exist_ok=True)
spot = {}
if OLD:
    t = np.array([v.co for v in objects['tin'].data.vertices]).mean(0)
    spot['tin'] = [round(float(q), 3) for q in (t[0], t[2], -t[1])]
for bed, c in WINDOWS.items():
    y = c + SEED[1]
    spot[bed] = [SEED[0], round(float(height(np.array(SEED[0]), np.array(y))) + .05, 3), round(-y, 3)]
pathlib.Path(OUT, 'garden.json').write_text(json.dumps({'scale': round(top, 4), 'spots': spot}))
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'garden.gltf'), export_format='GLTF_SEPARATE', export_texture_dir='tex', export_lights=False, export_cameras=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False)
print('triangles', {n: sum(len(p.vertices) - 2 for p in o.data.polygons) for n, o in objects.items()}, 'scale', top)
