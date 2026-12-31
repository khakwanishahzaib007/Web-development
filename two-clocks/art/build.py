"""Builds the study of Harrow House in one year, calculates its light, and exports it for the game.

    python art/build.py CACHE_FOLDER YEAR preview OUTPUT.png [CAMERA]   one picture, to judge the room
    python art/build.py CACHE_FOLDER YEAR export OUTPUT_FOLDER [SIZE SAMPLES]

Needs `pip install bpy`. Metres; z is up, north is +y. The room is 5.6 by 6.4 and 3.3 high.
"""
import math
import os
import pathlib
import random
import sys

import bpy  # first: it brings bmesh and mathutils with it
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Vector

CACHE = pathlib.Path(sys.argv[1]).resolve()
YEAR, MODE, OUT = sys.argv[2], sys.argv[3], os.path.abspath(sys.argv[4])
OLD = YEAR == '2026'
rnd = random.Random(1147)

X, Y, H = 2.8, 3.2, 3.3           # half width, half depth, height
BX, BY = .98, 2.84                # chimney breast: half width, front
RAIL = .96                        # top of the panelling, and the window sills
WINDOWS = (-1.15, 1.35)           # centres along the east wall
WW, WT = .58, 2.78                # window half width, top
DOOR = (-1.65, -.72, 2.12)        # south wall: from x, to x, height
SHELVES = ((-3.12, -.62), (.62, 3.14))

bpy.ops.wm.read_factory_settings(use_empty=True)
import addon_utils  # noqa: E402  (needs an empty file first)
addon_utils.enable('cycles')
scene = bpy.context.scene
scene.render.engine = 'CYCLES'

parts = []          # still things, whose light is baked in one go
movable = []        # things the game moves or lets you pick up
flames = []


# ---------- materials ----------

_images = {}


def image(path, data=False):
    key = (str(path), data)
    if key not in _images:
        im = bpy.data.images.load(str(path))
        if data:
            im.colorspace_settings.name = 'Non-Color'
        _images[key] = im
    return _images[key]


def material(name, diff=None, colour=(1, 1, 1), rough=.6, metal=0.0, normal=None, strength=1.0, rough_map=None, emit=None, power=0, two_sided=False, coat=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not two_sided
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs['Base Color'].default_value = (*colour, 1)

    def tex(path, data):
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = image(path, data)
        return n
    if diff:
        nt.links.new(tex(diff, False).outputs[0], b.inputs['Base Color'])
    if rough_map:
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(tex(rough_map, True).outputs[0], sep.inputs[0])
        nt.links.new(sep.outputs[1], b.inputs['Roughness'])
    if normal:
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = strength
        nt.links.new(tex(normal, True).outputs[0], nm.inputs['Color'])
        nt.links.new(nm.outputs[0], b.inputs['Normal'])
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = power
    if coat:
        b.inputs['Coat Weight'].default_value = coat
    return m


made = lambda n: CACHE / 'made' / f'{n}.jpg'
scan = lambda n, k: CACHE / 'textures' / n / f'{k}.jpg'
age = 'old' if OLD else 'new'

M = {
    'damask': material('damask', made(f'damask_{age}'), rough_map=made(f'damask_{age}_rough'), normal=scan('floral_jacquard', 'nor'), strength=.5),
    'panel': material('panel', made(f'panel_{age}'), rough=.72 if OLD else .36, normal=scan('dark_wood', 'nor'), strength=.6),
    'floor': material('floor', made(f'floor_{age}'), rough_map=made('floor_old_rough') if OLD else scan('herringbone_parquet', 'rough'), normal=scan('herringbone_parquet', 'nor'), strength=.8),
    'plaster': material('plaster', made('plaster_old' if OLD else 'plaster'), rough=.92),
    'marble': material('marble', made('marble'), colour=(1, 1, 1), rough=.5 if OLD else .22),
    'soot': material('soot', made('soot'), rough=.95, normal=scan('brick_wall_04', 'nor')),
    'velvet': material('velvet', made(f'velvet_{age}'), rough=.9, normal=scan('velour_velvet', 'nor'), strength=.6, two_sided=True),
    'rug': material('rug', made(f'rug_{age}'), rough=.95, normal=scan('dirty_carpet', 'nor'), strength=.5),
    'spines': material('spines', made('spines'), rough=.75 if OLD else .55),
    'pages': material('pages', made('pages'), rough=.9),
    'brass': material('brass', colour=(.42, .29, .13) if OLD else (.78, .56, .25), rough=.55 if OLD else .28, metal=1),
    'iron': material('iron', colour=(.035, .033, .032), rough=.6, metal=.6),
    'bark': material('bark', scan('dark_wood', 'diff'), rough=.95, normal=scan('dark_wood', 'nor'), strength=2),
    'sheet': material('sheet', made('sheet'), rough=.95, normal=scan('fabric_pattern_05', 'nor'), strength=.4, two_sided=True),
    'ember': material('ember', colour=(.02, .012, .01), rough=1, emit=(1, .23, .04), power=5),
    'note': material('note', made('note'), rough=.9, two_sided=True),
    'packet': material('packet', made('packet'), rough=.92, two_sided=True),
    'ledger': material('ledger', made('ledger'), rough=.92, two_sided=True),
    'letter': material('letter', made('letter'), rough=.9, two_sided=True),
    'photo': material('photo', made('photo'), rough=.45),
    'photo_back': material('photo_back', made('photo_back'), rough=.85),
}


# ---------- shapes ----------

def mesh(name, verts, faces, mat, uvs=None, smooth=False, tile=1.0, group='shell', slots=None, face_slots=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    for m in (slots or [mat]):
        me.materials.append(M[m] if isinstance(m, str) else m)
    if face_slots:
        me.polygons.foreach_set('material_index', face_slots)
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    layer = me.uv_layers.new(name='UVMap')
    if uvs is not None:
        layer.data.foreach_set('uv', np.asarray(uvs, np.float32).ravel())
    else:
        unwrap_in_metres(me, tile)
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    o['group'] = group
    parts.append(o)
    return o


def unwrap_in_metres(me, tile=1.0, along=None):
    """Lays each face flat at real size. The wood grain follows the longest side of the piece."""
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    long = along if along is not None else int(np.argmax(np.ptp(co, axis=0)))
    shift = np.array([rnd.random(), rnd.random()], np.float32)
    data = me.uv_layers['UVMap'].data
    for p in me.polygons:
        n = max(range(3), key=lambda k: abs(p.normal[k]))
        axes = [k for k in range(3) if k != n]
        if long in axes and axes[0] != long:
            axes.reverse()
        for li in p.loop_indices:
            v = co[me.loops[li].vertex_index]
            data[li].uv = (v[axes[0]] / tile + shift[0], v[axes[1]] / tile + shift[1])


def bevel(o, width=.004, segments=1):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > .6]
    bmesh.ops.bevel(bm, geom=edges, offset=width, segments=segments, profile=.7, affect='EDGES')
    bm.to_mesh(o.data)
    bm.free()


def box(name, x, y, z, mat, edge=.004, tile=1.0, group='shell', along=None, segments=1):
    (x0, x1), (y0, y1), (z0, z1) = (sorted(v) for v in (x, y, z))
    v = [(a, b, c) for c in (z0, z1) for a, b in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    f = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    o = mesh(name, v, f, mat, group=group)
    if edge:
        bevel(o, edge, segments)
    unwrap_in_metres(o.data, tile, along)
    return o


def plane(name, corners, mat, tile=1.0, group='shell'):
    """A flat rectangle. The texture runs from the first corner towards the second and the fourth."""
    a, b, _, d = (Vector(c) for c in corners)
    w, h = (b - a).length / tile, (d - a).length / tile
    base = sum(a) / tile
    return mesh(name, corners, [(0, 1, 2, 3)], mat, uvs=[(base, a.z / tile), (base + w, a.z / tile), (base + w, a.z / tile + h), (base, a.z / tile + h)], group=group)


def wall(name, a, b, z0, z1, mat, holes=(), tile=1.0):
    """An upright wall from a to b, seen from its left side, with rectangular holes (from, to, bottom, top)."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    length = (b - a).length
    along = (b - a) / length
    us = sorted({0, length, *(h[0] for h in holes), *(h[1] for h in holes)})
    zs = sorted({z0, z1, *(z for h in holes for z in h[2:] if z0 < z < z1)})
    verts, faces, uvs = [], [], []
    for u0, u1 in zip(us, us[1:]):
        for c0, c1 in zip(zs, zs[1:]):
            um, cm = (u0 + u1) / 2, (c0 + c1) / 2
            if any(h[0] < um < h[1] and h[2] < cm < h[3] for h in holes):
                continue
            i = len(verts)
            for u, z in ((u0, c0), (u0, c1), (u1, c1), (u1, c0)):
                verts.append(a + along * u + Vector((0, 0, z)))
                uvs.append(((u + a.x + a.y) / tile, z / tile))
            faces.append((i, i + 3, i + 2, i + 1)[::-1])
    o = mesh(name, verts, faces, mat, uvs=[uvs[k] for f in faces for k in f])
    return o


def sweep(name, path, profile, mat, closed=False, tile=1.0, group='shell'):
    """Runs a moulding along the walls. Profile points are (distance from the wall, height)."""
    p = [Vector((*q, 0)) for q in path]
    n = len(p)
    rings = []
    left = lambda d: Vector((-d.y, d.x, 0))
    for i in range(n):
        before = (p[i] - p[i - 1]).normalized() if closed or i else None
        after = (p[(i + 1) % n] - p[i]).normalized() if closed or i < n - 1 else None
        before, after = before or after, after or before
        m = left(before) + left(after)
        m = m / max(m.dot(left(after)), 1e-4)
        rings.append([p[i] + m * d + Vector((0, 0, z)) for d, z in profile])
    girth = [0]
    for (d0, z0), (d1, z1) in zip(profile, profile[1:]):
        girth.append(girth[-1] + math.hypot(d1 - d0, z1 - z0))
    verts, faces, uvs, run = [v for r in rings for v in r], [], [], 0
    k = len(profile)
    for i in range(n if closed else n - 1):
        j, step = (i + 1) % n, (p[(i + 1) % n] - p[i]).length
        for q in range(k - 1):
            faces.append((i * k + q, i * k + q + 1, j * k + q + 1, j * k + q))
            uvs += [(run / tile, girth[q] / tile), (run / tile, girth[q + 1] / tile), ((run + step) / tile, girth[q + 1] / tile), ((run + step) / tile, girth[q] / tile)]
        run += step
    return mesh(name, verts, faces, mat, uvs=uvs, group=group)


def lathe(name, profile, at, mat, steps=20, group='furniture', axis='z', tile=1.0):
    verts, faces, uvs = [], [], []
    k = len(profile)
    turn = {'z': Matrix(), 'x': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'y': Matrix.Rotation(-math.pi / 2, 4, 'X')}[axis]
    girth = [0]
    for (r0, z0), (r1, z1) in zip(profile, profile[1:]):
        girth.append(girth[-1] + math.hypot(r1 - r0, z1 - z0))
    widest = max(r for r, _ in profile)
    for i in range(steps + 1):
        a = i / steps * 2 * math.pi
        for r, z in profile:
            verts.append(turn @ Vector((r * math.cos(a), r * math.sin(a), z)) + Vector(at))
    for i in range(steps):
        for q in range(k - 1):
            faces.append((i * k + q, (i + 1) * k + q, (i + 1) * k + q + 1, i * k + q + 1))
            u0, u1 = (s / steps * 2 * math.pi * widest / tile for s in (i, i + 1))
            uvs += [(u0, girth[q] / tile), (u1, girth[q] / tile), (u1, girth[q + 1] / tile), (u0, girth[q + 1] / tile)]
    return mesh(name, verts, faces, mat, uvs=uvs, smooth=True, group=group)


def rod(name, a, b, r, mat, steps=10, group='shell'):
    a, b = Vector(a), Vector(b)
    d = b - a
    q = d.to_track_quat('Z', 'Y')
    o = lathe(name, [(0, 0), (r, 0), (r, d.length), (0, d.length)], (0, 0, 0), mat, steps, group)
    o.data.transform(Matrix.Translation(a) @ q.to_matrix().to_4x4())
    return o


# ---------- the scanned models ----------

_models = {}


def model(name):
    if name not in _models:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(CACHE / 'models' / name / f'{name}.gltf'))
        bpy.context.view_layer.update()
        kept = []
        for o in set(bpy.data.objects) - before:
            if o.type == 'MESH':
                kept.append((o.name.removeprefix(name).strip('_') or 'body', o.data, o.matrix_world.copy()))
            bpy.data.objects.remove(o)
        _models[name] = kept
    return _models[name]


def place(name, at, turn=0, scale=1.0, only=None, skip=(), tilt=(0, 0), keep=1.0, collect=None):
    """Puts a scanned model in the room. `keep` thins out a very detailed one."""
    put = Matrix.Translation(at) @ Euler((math.radians(tilt[0]), math.radians(tilt[1]), math.radians(turn))).to_matrix().to_4x4() @ Matrix.Diagonal((scale, scale, scale, 1))
    result = []
    for part, data, world in model(name):
        if (only and not any(k in part for k in only)) or any(k in part for k in skip):
            continue
        me = data.copy()
        o = bpy.data.objects.new(f'{name}_{part}', me)
        scene.collection.objects.link(o)
        if keep < 1:
            mod = o.modifiers.new('thin', 'DECIMATE')
            mod.ratio = keep
            bpy.context.view_layer.update()
            thin = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
            o.modifiers.clear()
            o.data = me = thin
        me.transform(put @ world)
        me.uv_layers[0].name = 'UVMap'
        o['group'] = 'furniture'
        if 'glass' in part:
            o.name = f'glass_{name}'
            o.hide_render = True
            panes.append(o)
            continue
        result.append(o)
    (parts if collect is None else collect).extend(result)
    return result


panes = []          # lamp chimneys and clock glasses: the game draws them, and they never block the light


def without_glass(objects):
    """Takes the opaque panes off, so the game can put real glass there."""
    for o in objects:
        glass = [i for i, m in enumerate(o.data.materials) if m and 'glass' in m.name]
        if glass:
            bm = bmesh.new()
            bm.from_mesh(o.data)
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in glass], context='FACES')
            bm.to_mesh(o.data)
            bm.free()


def stop_small_clocks():
    """Every clock in the house stopped at 11:47, so the scanned ones have to agree."""
    hour, minute = 353.5, 282

    def turn(part, middle, degrees, chosen=lambda p: True):
        _, me, world = part
        m = world.inverted() @ Matrix.Translation(middle) @ Matrix.Rotation(math.radians(degrees), 4, 'Y') @ Matrix.Translation(-Vector(middle)) @ world
        for v in me.vertices:
            if chosen(world @ v.co):
                v.co = m @ v.co
        me.update()
    body = next(p for p in model('mantel_clock_01') if p[0] == 'body')
    turn(body, (0, 0, .0915), minute, lambda p: abs(p.x) < .0043 and -.0483 < p.y < -.04765 and .087 < p.z < .138)
    turn(body, (0, 0, .0915), hour - 90, lambda p: -.0043 < p.x < .0356 and -.04765 < p.y < -.047 and .087 < p.z < .096)
    for part in model('vintage_pocket_watch'):
        if 'hour' in part[0]:
            turn(part, (0, 0, 0), hour - 37.7)
        if 'minute' in part[0]:
            turn(part, (0, 0, 0), minute - 55.5)


# ---------- the room ----------

def room():
    plane('floor', [(-X, -Y, 0), (X, -Y, 0), (X, Y, 0), (-X, Y, 0)], 'floor', tile=1.9)
    plane('ceiling', [(-X, Y, H), (X, Y, H), (X, -Y, H), (-X, -Y, H)], 'plaster', tile=3)

    round_room = [(X, -Y), (X, Y), (BX, Y), (BX, BY), (-BX, BY), (-BX, Y), (-X, Y), (-X, -Y)]
    openings = [(c - WW + Y, c + WW + Y, RAIL, WT) for c in WINDOWS]
    d0, d1, dh = DOOR
    for i, (a, b) in enumerate(zip(round_room, round_room[1:] + round_room[:1])):
        holes = []
        if i == 0:
            holes = openings
        if i == 3:                                     # the fire opening
            holes = [(BX - .42, BX + .42, 0, .8)]
        if i == 7:                                     # the door
            holes = [(d0 + X, d1 + X, 0, dh)]
        wall(f'wall{i}', a, b, 0, H, 'damask', holes, tile=1.05)

    cornice = [(0, 2.98), (.012, 2.98), (.02, 3.0), (.02, 3.03), (.035, 3.045), (.05, 3.08), (.085, 3.12), (.13, 3.15), (.13, 3.175), (.15, 3.18), (.165, 3.21), (.2, 3.24), (.2, 3.27), (.215, 3.275), (.215, H)]
    sweep('cornice', round_room, cornice, 'plaster', closed=True, tile=3)
    lathe('rose', [(.43, 0), (.42, -.02), (.37, -.03), (.35, -.018), (.29, -.022), (.27, -.045), (.2, -.05), (.18, -.03), (.1, -.035), (.08, -.06), (0, -.065)][::-1], (0, 0, H), 'plaster', 48, group='shell')

    # Panelling stops at the door and at the marble of the fireplace.
    runs = [[(d1 + .1, -Y), (X, -Y), (X, Y), (BX, Y), (BX, BY), (.7, BY)], [(-.7, BY), (-BX, BY), (-BX, Y), (-X, Y), (-X, -Y), (d0 - .1, -Y)]]
    skirting = [(.03, 0), (.03, .13), (.024, .145), (.016, .15), (.012, .17), (0, .172)]
    rail = [(0, RAIL - .075), (.014, RAIL - .07), (.018, RAIL - .045), (.034, RAIL - .034), (.042, RAIL - .018), (.042, RAIL - .004), (.036, RAIL), (0, RAIL)]
    for r, run in enumerate(runs):
        sweep(f'skirting{r}', run, skirting, 'panel')
        sweep(f'rail{r}', run, rail, 'panel')
        for a, b in zip(run, run[1:]):
            panels(Vector(a), Vector(b))


def panels(a, b):
    length = (b - a).length
    if length < .2:
        return
    along = (b - a) / length
    inward = Vector((-along.y, along.x))
    turn = Matrix(((along.x, inward.x, 0, a.x), (along.y, inward.y, 0, a.y), (0, 0, 1, 0), (0, 0, 0, 1)))
    first = len(parts)
    box('ground', (0, length), (-.01, .006), (.1, RAIL - .03), 'panel', edge=0)
    n = max(1, round(length / .6))
    step = length / n
    for z0, z1 in ((.15, .27), (RAIL - .16, RAIL - .05)):
        box('bar', (0, length), (0, .018), (z0, z1), 'panel')
    for i in range(n + 1):
        c, w = i * step, .05
        box('stile', (max(0, c - w), min(length, c + w)), (0, .0185), (.27, RAIL - .16), 'panel')
    for i in range(n):
        x0, x1, z0, z1 = i * step + .075, (i + 1) * step - .075, .295, RAIL - .185
        if x1 - x0 < .08:
            continue
        s = .035
        v = [(x0, .006, z0), (x1, .006, z0), (x1, .006, z1), (x0, .006, z1), (x0 + s, .019, z0 + s), (x1 - s, .019, z0 + s), (x1 - s, .019, z1 - s), (x0 + s, .019, z1 - s)]
        mesh('field', v, [(4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], 'panel')
        unwrap_in_metres(parts[-1].data, along=2)
    for o in parts[first:]:
        o.data.transform(turn)


def windows():
    for w, c in enumerate(WINDOWS):
        y0, y1, out = c - WW, c + WW, X + .2
        for name, corners in (
            ('reveal', [(out, y0, RAIL), (X, y0, RAIL), (X, y0, WT), (out, y0, WT)]),
            ('reveal', [(X, y1, RAIL), (out, y1, RAIL), (out, y1, WT), (X, y1, WT)]),
            ('reveal', [(X, y1, WT), (out, y1, WT), (out, y0, WT), (X, y0, WT)]),
        ):
            plane(name, corners, 'panel')
        box('sill', (X - .07, out), (y0 - .1, y1 + .1), (RAIL - .02, RAIL + .02), 'panel', .008, segments=2)
        t = .085
        for ya, yb, za, zb in ((y0 - t, y0, RAIL, WT + t), (y1, y1 + t, RAIL, WT + t), (y0, y1, WT, WT + t)):
            box('casing', (X - .028, X), (ya, yb), (za, zb), 'panel', .008, segments=2)
        box('casing', (X - .05, X), (y0 - t - .02, y1 + t + .02), (WT + t, WT + t + .05), 'panel', .01, segments=2)
        mid = (RAIL + WT) / 2
        for x, z0, z1 in ((X + .09, RAIL + .02, mid + .02), (X + .13, mid - .02, WT)):       # two sashes, one behind the other
            before = len(parts)
            f, d = .045, .032
            for ya, yb, za, zb in ((y0, y0 + f, z0, z1), (y1 - f, y1, z0, z1), (y0 + f, y1 - f, z0, z0 + f), (y0 + f, y1 - f, z1 - f, z1)):
                box('sash', (x, x + d), (ya, yb), (za, zb), 'panel', .003)
            for k in (1, 2):
                q = y0 + (y1 - y0) * k / 3
                box('bar', (x + .004, x + d - .004), (q - .01, q + .01), (z0 + f, z1 - f), 'panel', .003)
            q = (z0 + z1) / 2
            box('bar', (x + .004, x + d - .004), (y0 + f, y1 - f), (q - .01, q + .01), 'panel', .003)
            if z0 < mid - .1:                              # the lower one slides up
                lower = parts[before:]
                del parts[before:]
                sash = join(lower, ('sash_desk', 'sash_fire')[w])
                sash['group'], sash['pivot'] = 'furniture', [x, c, z0]
                movable.append(sash)
        pole = 2.93
        rod('pole', (X - .12, y0 - .38, pole), (X - .12, y1 + .38, pole), .014, 'brass', 12)
        for s, y in ((-1, y0 - .38), (1, y1 + .38)):
            lathe('finial', [(0, 0), (.02, .004), (.012, .02), (.03, .045), (.034, .065), (.026, .088), (0, .1)] if s > 0 else [(0, -.1), (.026, -.088), (.034, -.065), (.03, -.045), (.012, -.02), (.02, -.004), (0, 0)], (X - .12, y, pole), 'brass', 14, 'shell', axis='y')
        for side in (-1, 1):
            if OLD and (w, side) in ((0, 1), (1, -1)):
                continue
            curtain(c + side * (WW + .12), side, pole, OLD and w == 1)


def curtain(centre, side, top, torn=False):
    """Heavy velvet, gathered at the top and held back at the waist."""
    across, down, folds = 84, 36, 6
    verts, faces, uvs = [], [], []
    seed = rnd.random() * 9
    for j in range(down + 1):
        v = j / down
        z = top - .02 - v * (top - .035)
        waist = 0 if torn else math.exp(-((z - 1.12) / .3) ** 2)
        width = .5 - .28 * waist + .06 * v
        shift = side * (.1 * waist - .03)
        depth = (.02 + .014 * v) * (1 - .45 * waist)
        for i in range(across + 1):
            u = i / across
            a = (u + .05 * math.sin(u * 7 + seed)) * folds * 2 * math.pi + seed
            wave = math.sin(a + .5 * math.sin(a * .37 + seed) + .5 * v * math.sin(seed + u * 5))
            sag = .02 * math.sin(u * 9 + seed) * v
            verts.append((X - .12 - wave * depth - .02 * waist, centre + shift + (u - .5) * width + .012 * math.cos(a * 2) * (1 - waist), z + sag * (v > .02)))
            uvs.append((u * 1.5, v * 2.9))
    w = across + 1
    order = [(j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i) for j in range(down) for i in range(across)]
    mesh('curtain', verts, order, 'velvet', uvs=[uvs[k] for f in order for k in f], smooth=True)
    if not torn:
        ring = [(centre + side * .1 + math.cos(t) * .125, X - .12 + math.sin(t) * .065) for t in np.linspace(0, 2 * math.pi, 20, endpoint=False)]
        pts = [(x, y) for y, x in ring]
        sweep('tieback', pts if side > 0 else pts[::1], [(0, 1.09), (.006, 1.095), (.006, 1.145), (0, 1.15)], 'velvet', closed=True)
        parts[-1].data.polygons.foreach_set('use_smooth', [True] * len(parts[-1].data.polygons))


def door():
    x0, x1, h = DOOR
    y = -Y
    for xa, xb, za, zb in ((x0 - .1, x0, 0, h + .1), (x1, x1 + .1, 0, h + .1), (x0, x1, h, h + .1)):
        box('casing', (xa, xb), (y, y + .03), (za, zb), 'panel', .009, segments=2)
    box('casing', (x0 - .13, x1 + .13), (y, y + .055), (h + .1, h + .15), 'panel', .012, segments=2)
    box('leaf', (x0 + .004, x1 - .004), (y - .05, y - .012), (.006, h - .004), 'panel', .002, along=2)
    f = y - .012
    stiles = ((x0 + .004, x0 + .11), (x1 - .11, x1 - .004), ((x0 + x1) / 2 - .045, (x0 + x1) / 2 + .045))
    for xa, xb in stiles:
        box('stile', (xa, xb), (f, f + .014), (.006, h - .004), 'panel', .004)
    rows = ((.24, .86), (1.02, 1.6), (1.7, h - .13))
    for za, zb in ((.006, .24), (.86, 1.02), (1.6, 1.7), (h - .13, h - .004)):
        box('bar', (x0 + .11, x1 - .11), (f, f + .0135), (za, zb), 'panel', .004)
    for za, zb in rows:
        for xa, xb in ((x0 + .13, (x0 + x1) / 2 - .065), ((x0 + x1) / 2 + .065, x1 - .13)):
            s = .03
            za_, zb_ = za + .02, zb - .02
            v = [(xa, f + .001, za_), (xb, f + .001, za_), (xb, f + .001, zb_), (xa, f + .001, zb_), (xa + s, f + .011, za_ + s), (xb - s, f + .011, za_ + s), (xb - s, f + .011, zb_ - s), (xa + s, f + .011, zb_ - s)]
            mesh('field', v, [(4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], 'panel')
            unwrap_in_metres(parts[-1].data, along=2)
    plane('dark', [(x1 + .1, y - .06, -.05), (x0 - .1, y - .06, -.05), (x0 - .1, y - .06, h + .1), (x1 + .1, y - .06, h + .1)], 'soot')
    kx = x1 - .058
    box('plate', (kx - .024, kx + .024), (f + .014, f + .018), (.86, 1.07), 'brass', .0015)
    lathe('knob', [(.017, 0), (.017, .004), (.009, .008), (.009, .03), (.02, .038), (.029, .05), (.03, .06), (.022, .07), (0, .073)], (kx, f + .018, 1.02), 'brass', 20, 'shell', axis='y')
    lathe('keyhole', [(0, .0006), (.0052, .0006), (.0052, 0)], (kx, f + .0185, .925), 'iron', 12, 'shell', axis='y')
    box('keyhole', (kx - .002, kx + .002), (f + .0181, f + .0191), (.905, .925), 'iron', 0)


def fireplace():
    y = BY
    # The hearth and the brick box behind it.
    box('hearth', (-.78, .78), (y - .42, y + .02), (0, .035), 'marble', .008, tile=1.3, segments=2)
    back, bw = Y - .02, .3
    for name, c in (
        ('back', [(-bw, back, .03), (bw, back, .03), (bw, back, .95), (-bw, back, .95)]),
        ('side', [(-.42, y, .03), (-bw, back, .03), (-bw, back, .95), (-.42, y, .95)]),
        ('side', [(bw, back, .03), (.42, y, .03), (.42, y, .95), (bw, back, .95)]),
        ('base', [(-.42, y, .034), (.42, y, .034), (bw, back, .034), (-bw, back, .034)]),
    ):
        plane(name, c, 'soot', tile=.9)
    # Marble surround.
    for s in (-1, 1):
        box('jamb', (s * .4, s * .66), (y - .075, y), (.035, .98), 'marble', .007, tile=1.3, segments=2)
        box('jamb', (s * .44, s * .62), (y - .095, y - .07), (.2, .86), 'marble', .01, tile=1.3, segments=2)
        box('foot', (s * .385, s * .675), (y - .1, y), (.035, .17), 'marble', .01, tile=1.3, segments=2)
        box('block', (s * .385, s * .675), (y - .1, y), (.89, 1.1), 'marble', .009, tile=1.3, segments=2)
        lathe('boss', [(.0, .022), (.02, .02), (.03, .008), (.05, .012), (.062, .004), (.066, 0)][::-1], (s * .53, y - .1, .995), 'marble', 28, 'shell', axis='y')
        for v in parts[-1].data.vertices:          # face the room
            v.co.y = 2 * (y - .1) - v.co.y
        parts[-1].data.flip_normals()
    box('lintel', (-.4, .4), (y - .075, y), (.78, 1.1), 'marble', .007, tile=1.3, segments=2)
    box('lintel', (-.33, .33), (y - .092, y - .07), (.85, 1.03), 'marble', .01, tile=1.3, segments=2)
    shelf = [(0, 1.1), (.1, 1.1), (.105, 1.12), (.125, 1.135), (.15, 1.15), (.19, 1.158), (.21, 1.165), (.215, 1.175), (.215, 1.195), (.21, 1.203), (0, 1.203)]
    sweep('mantel', [(.7, Y - .1), (.7, y), (-.7, y), (-.7, Y - .1)], shelf, 'marble', tile=1.3)
    box('mantel', (-.7, .7), (y - .01, y + .01), (1.1, 1.203), 'marble', 0, tile=1.3)
    # Grate and logs.
    for z in (.13, .17, .21):
        rod('grate', (-.27, y + .06, z), (.27, y + .06, z), .007, 'iron')
    for i in range(12):
        x = -.255 + i * .0464
        rod('grate', (x, y + .06, .1), (x, y + .27, .1), .006, 'iron', 8)
    for s in (-1, 1):
        lathe('dog', [(.016, 0), (.016, .02), (.008, .03), (.008, .24), (.018, .255), (.024, .28), (.018, .3), (0, .31)], (s * .29, y + .045, .035), 'iron' if OLD else 'brass', 14, 'shell')
        rod('leg', (s * .24, y + .26, .035), (s * .24, y + .26, .1), .008, 'iron', 8)
    if not OLD:
        for a, b, r in (((-.22, y + .12, .145), (.2, y + .15, .15), .042), ((-.2, y + .22, .15), (.23, y + .2, .145), .046), ((-.15, y + .12, .225), (.16, y + .24, .23), .038), ((.1, y + .1, .27), (-.12, y + .22, .3), .03)):
            log(a, b, r)
        for _ in range(60):
            x, d, s = rnd.uniform(-.24, .24), rnd.uniform(.07, .28), rnd.uniform(.008, .022)
            box('coal', (x, x + s), (y + d, y + d + s), (.1, .1 + s), 'ember' if rnd.random() < .6 else 'soot', .003, group='shell')
        flames.append(('fire', (0, y + .17, .2)))
    else:
        for _ in range(26):
            x, d, s = rnd.uniform(-.3, .28), rnd.uniform(.03, .3), rnd.uniform(.012, .035)
            box('rubble', (x, x + s), (y + d, y + d + s * .8), (.036, .036 + s * .6), 'soot', .004)


def log(a, b, r):
    a, b = Vector(a), Vector(b)
    d = b - a
    steps, rings = 14, 7
    seed = rnd.random() * 9
    prof = []
    verts, faces, uvs = [], [], []
    q = d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    for j in range(rings + 1):
        for i in range(steps):
            t = i / steps * 2 * math.pi
            rr = r * (1 + .1 * math.sin(3 * t + seed) + .06 * math.sin(7 * t + j + seed) + .05 * math.sin(j * 2.1 + seed))
            verts.append(Matrix.Translation(a) @ q @ Vector((rr * math.cos(t), rr * math.sin(t), d.length * j / rings)))
    for j in range(rings):
        for i in range(steps):
            k = (i + 1) % steps
            faces.append((j * steps + i, j * steps + k, (j + 1) * steps + k, (j + 1) * steps + i))
            uvs += [(j / rings * .5, i / steps * .3), (j / rings * .5, (i + 1) / steps * .3), ((j + 1) / rings * .5, (i + 1) / steps * .3), ((j + 1) / rings * .5, i / steps * .3)]
    for ring, rev in ((0, True), (rings, False)):
        f = [ring * steps + i for i in range(steps)]
        faces.append(tuple(f[::-1] if rev else f))
        uvs += [(.5 + .04 * math.cos(i), .5 + .04 * math.sin(i)) for i in range(steps)]
    mesh('log', verts, faces, 'bark', uvs=uvs, smooth=True)


# ---------- books ----------

class Books:
    """All the books of the room in one mesh. Each is a cover with a rounded spine around a block of pages."""

    def __init__(self):
        self.v, self.f, self.uv, self.slot = [], [], [], []

    def add(self, put, t, h, d):
        """A closed book standing with its spine towards +x: t thick, h high, d deep."""
        base, k, rows = len(self.v), rnd.randrange(16), 5
        arc = [(d + .006 * math.sin(math.pi * i / (rows - 1)), -t / 2 + t * i / (rows - 1)) for i in range(rows)]
        outline = [(0, -t / 2), *arc, (0, t / 2)]
        n = len(outline)
        for z in (0, h):
            self.v += [put @ Vector((x, y, z)) for x, y in outline]
        for i in range(n - 1):
            self.f.append((base + i, base + i + 1, base + n + i + 1, base + n + i))
            spine = 1 <= i <= rows - 1
            u0, u1 = ((i - 1) / (rows - 1), i / (rows - 1)) if spine else (.46, .54)
            self.uv += [((k + u0) / 16, 0), ((k + u1) / 16, 0), ((k + u1) / 16, 1), ((k + u0) / 16, 1)]
            self.slot.append(0)
        i, c, e = len(self.v), .0022, .004
        for z in (e, h - e):
            self.v += [put @ Vector(p) for p in ((.004, -t / 2 + c, z), (d - .001, -t / 2 + c, z), (d - .001, t / 2 - c, z), (.004, t / 2 - c, z))]
        for f in ((4, 5, 6, 7), (3, 2, 1, 0), (0, 4, 7, 3)):
            self.f.append(tuple(i + q for q in f))
            self.uv += [(0, 0), (0, d * 4), (t * 12, d * 4), (t * 12, 0)]
            self.slot.append(1)
        for z, up in ((0, False), (h, True)):                      # the edges of the boards
            ring = [base + (n if up else 0) + q for q in range(n)]
            inner = len(self.v)
            self.v += [put @ Vector((min(x, d - .003), y * (1 - 2 * c / t), z)) for x, y in outline]
            for q in range(n - 1):
                f = (ring[q], ring[q + 1], inner + q + 1, inner + q)
                self.f.append(f if up else f[::-1])
                self.uv += [((k + .5) / 16, .02)] * 4
                self.slot.append(0)

    def finish(self):
        return mesh('books', self.v, self.f, None, uvs=self.uv, slots=['spines', 'pages'], face_slots=self.slot, group='furniture')


def bookcases(books):
    depth, top, base = .34, 2.62, .5
    x0, x1 = -X, -X + depth
    for c, (y0, y1) in enumerate(SHELVES):
        box('plinth', (x0, x1 + .05), (y0, y1), (0, .1), 'panel', .006)
        box('cupboard', (x0, x1 + .04), (y0, y1), (.1, base), 'panel', .004, along=1)
        n = 3
        for i in range(n):
            a, b = y0 + .05 + (y1 - y0 - .1) * i / n, y0 + .05 + (y1 - y0 - .1) * (i + 1) / n
            box('door', (x1 + .038, x1 + .056), (a + .008, b - .008), (.125, base - .025), 'panel', .004, along=2)
            box('door', (x1 + .054, x1 + .064), (a + .075, b - .075), (.185, base - .085), 'panel', .009, along=2)
            lathe('knob', [(.006, 0), (.006, .012), (.013, .02), (.011, .028), (0, .031)], (x1 + .056, b - .04 if i % 2 == 0 else a + .04, .33), 'brass', 14, 'shell', axis='x')
        box('counter', (x0, x1 + .075), (y0 - .015, y1 + .0), (base, base + .035), 'panel', .008, segments=2)
        for y in (y0, (y0 + y1) / 2 - .015, y1 - .03):
            box('upright', (x0, x1), (y, y + .03), (base + .035, top), 'panel', .003)
        for y in (y0 - .008, (y0 + y1) / 2 - .028, y1 - .048):
            box('pilaster', (x1, x1 + .016), (y, y + .056), (base + .035, top), 'panel', .005, segments=2)
        plane('backing', [(x0 + .012, y0, base), (x0 + .012, y1, base), (x0 + .012, y1, top), (x0 + .012, y0, top)], 'panel')
        box('top', (x0, x1 + .02), (y0, y1), (top, top + .1), 'panel', .004)
        crown = [(.02, top + .06), (.03, top + .075), (.045, top + .11), (.085, top + .14), (.09, top + .165), (0, top + .165)]
        sweep('crown', [(x1, y0), (x1, y1)][::-1], crown, 'panel')
        heights = [base + .035]
        for gap in (.44, .39, .36, .33):
            z = heights[-1] + gap
            box('shelf', (x0, x1 - .008), (y0 + .03, y1 - .03), (z, z + .024), 'panel', .003)
            heights.append(z + .024)
        for s, z in enumerate(heights):
            room_above = (heights[s + 1] - .024 if s + 1 < len(heights) else top) - z
            mid = (y0 + y1) / 2
            for bay, (a, b) in enumerate(((y0 + .034, mid - .02), (mid + .02, y1 - .034))):
                fill(books, x1, a, b, z, room_above, c * 10 + bay * 5 + s)


def fill(books, front, a, b, z, high, which):
    """Fills one shelf the way people do: runs of upright books, a leaning one, a pile, a gap."""
    y = a + .004
    share = .42 if OLD else .97
    while y < b - .05:
        kind = rnd.random()
        run = rnd.randint(5, 13)
        if OLD and rnd.random() > share:
            y += rnd.uniform(.12, .5)
            continue
        if kind < .1 and b - y > .3:                                     # a pile
            d, h, zz = rnd.uniform(.15, .19), rnd.uniform(.22, .26), z
            for _ in range(rnd.randint(2, 5)):
                t = rnd.uniform(.022, .045)
                if zz + t > z + high - .05:
                    break
                turn = Matrix.Translation((front - .05 - d, y + .01 + h, zz + t / 2)) @ Matrix.Rotation(math.radians(rnd.uniform(-5, 5)), 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X')
                books.add(turn, t, h * rnd.uniform(.9, 1), d)
                zz += t
            y += h + .03
            continue
        h0, d0 = rnd.uniform(.2, min(.33, high - .035)), rnd.uniform(.14, .2)
        for _ in range(run):
            t = rnd.uniform(.018, .05)
            if y + t > b:
                return
            h, d = min(h0 * rnd.uniform(.86, 1.06), high - .02), d0 * rnd.uniform(.94, 1.05)
            books.add(Matrix.Translation((front - .035 - d - rnd.uniform(0, .02 if not OLD else .06), y + t / 2, z)), t, h, d)
            y += t + .0012
        if rnd.random() < .5 and y + .11 < b:                             # the last one leans
            t, h, lean = rnd.uniform(.02, .035), min(h0, high - .03) * .95, math.radians(rnd.uniform(10, 17))
            books.add(Matrix.Translation((front - .04 - d0, y + h * math.sin(lean) + t / 2 + .002, z + t / 2 * math.sin(lean))) @ Matrix.Rotation(lean, 4, 'X'), t, h, d0)
            y += h * math.sin(lean) + t + .012
        if rnd.random() < .16:
            y += rnd.uniform(.05, .16)


# ---------- furniture ----------

def tripod(at, high=.62):
    x, y = at
    lathe('stand', [(.0, .1), (.03, .1), (.045, .13), (.026, .17), (.02, .22), (.034, .28), (.042, .34), (.022, .42), (.018, .5), (.034, .56), (.05, high - .025), (.24, high - .02), (.262, high - .012), (.262, high - .004), (.255, high), (0, high)], (x, y, 0), 'panel', 36, tile=.8)
    for k in range(3):
        a = k * 2 * math.pi / 3 + .4
        pts = [Vector((x + math.cos(a) * r, y + math.sin(a) * r, z)) for r, z in ((.02, .17), (.09, .15), (.16, .08), (.22, .022))]
        for p, q in zip(pts, pts[1:]):
            rod('leg', p, q, .015, 'panel', 8, 'furniture')
        lathe('foot', [(0, 0), (.02, .004), (.02, .02), (0, .034)], (*pts[-1].xy, 0), 'panel', 12)


def dust_sheet(over, at, size=1.9, turn=0):
    """Drops a real cloth over the furniture and keeps it where it comes to rest."""
    bpy.ops.object.select_all(action='DESELECT')
    ground = bpy.data.objects.new('ground', bpy.data.meshes.new('ground'))
    ground.data.from_pydata([(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [], [(0, 1, 2, 3)])
    scene.collection.objects.link(ground)
    top = max((o.matrix_world @ v.co).z for o in over for v in o.data.vertices)
    for o in (*over, ground):
        c = o.modifiers.new('hit', 'COLLISION')
        o.collision.thickness_outer = .03
        o.collision.cloth_friction = 6
    n = 96
    verts = [((i / n - .5) * size, (j / n - .5) * size, 0) for j in range(n + 1) for i in range(n + 1)]
    faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(n) for i in range(n)]
    o = mesh('sheet', verts, faces, 'sheet', uvs=[(verts[k][0] / 1.2, verts[k][1] / 1.2) for f in faces for k in f], smooth=True, group='furniture')
    o.data.transform(Matrix.Translation((*at, top + .03)) @ Matrix.Rotation(math.radians(turn), 4, 'Z'))
    cloth = o.modifiers.new('cloth', 'CLOTH')
    s = cloth.settings
    s.quality, s.mass, s.tension_stiffness, s.compression_stiffness, s.bending_stiffness, s.air_damping = 9, .3, 14, 14, .12, 1.5
    cloth.collision_settings.distance_min = .015
    cloth.collision_settings.use_self_collision = False
    frames = 70
    cloth.point_cache.frame_end = frames
    for f in range(1, frames + 1):
        scene.frame_set(f)
    smooth = o.modifiers.new('smooth', 'SUBSURF')
    smooth.levels = 1
    done = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    o.modifiers.clear()
    o.data = done
    for c in over:
        c.modifiers.clear()
    bpy.data.objects.remove(ground)
    scene.frame_set(1)
    return o


def clock():
    without_glass(place('vintage_grandfather_clock_01', (-X + .2, 0, 0), 90, only=['Body']))
    for part, name in (('HourHand', 'hand_hour'), ('MinuteHand', 'hand_minute')):
        o = place('vintage_grandfather_clock_01', (-X + .2, 0, 0), 90, only=[part], collect=movable)[0]
        o.name = name
        o['pivot'] = [-X + .2 + .126, 0, 1.732]


def sheet_of_paper(name, at, turn, mat, size=(.13, .165), curl=.012, collect=None):
    n, verts, uvs, faces = 8, [], [], []
    for j in range(n + 1):
        for i in range(n + 1):
            u, v = i / n, j / n
            verts.append(((u - .5) * size[0], (v - .5) * size[1], .002 + curl * (max(0, u - .6) ** 2 * 3 + max(0, .35 - v) ** 2 * 2)))
            uvs.append((u, v))
    faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(n) for i in range(n)]
    o = mesh(name, verts, faces, mat, uvs=[uvs[k] for f in faces for k in f], smooth=True, group='furniture')
    o.data.transform(Matrix.Translation(at) @ Matrix.Rotation(math.radians(turn), 4, 'Z'))
    if collect is not None:
        parts.remove(o)
        collect.append(o)
        o['pivot'] = list(at)
    return o


DESK = (2.28, WINDOWS[0], .95)      # the desk stands under the south window


def furnish_both():
    box('rug', (-1.32, 1.32), (-1.55, 2.0), (0, .011), 'rug', 0)
    o = parts[-1]
    data = o.data.uv_layers['UVMap'].data
    for p in o.data.polygons:
        for li in p.loop_indices:
            v = o.data.vertices[o.data.loops[li].vertex_index].co
            data[li].uv = ((v.x + 1.32) / 2.64, (v.y + 1.55) / 3.55)
    clock()
    place('ClassicConsole_01', (DESK[0], DESK[1], 0), -90)
    place('Chandelier_03', (0, .2, H - .06), 12, 1.05, keep=.75)
    mirror_glass(place('ornate_mirror_01', (0, BY - .004, 1.98), 0, 1.65)[0])


def mirror_glass(o):
    """Takes the flat glass out of the frame. The game shows a true reflection there."""
    area = {}
    for p in o.data.polygons:
        if p.normal.y < -.995:
            k = round(o.data.vertices[p.vertices[0]].co.y / .003)
            area[k] = area.get(k, 0) + p.area
    plane_at = max(area, key=area.get)
    glass = {p.index for p in o.data.polygons if p.normal.y < -.995 and abs(o.data.vertices[p.vertices[0]].co.y / .003 - plane_at) < .8}
    verts, faces = [], []
    for i in glass:
        faces.append(tuple(range(len(verts), len(verts) + len(o.data.polygons[i].vertices))))
        verts += [o.data.vertices[v].co.copy() for v in o.data.polygons[i].vertices]
    g = mesh('mirror', verts, faces, 'marble', group='furniture')
    parts.remove(g)
    g.hide_render = True
    print('mirror', len(faces), round(sum(p.area for p in g.data.polygons), 3), flush=True)


def furnish_1926():
    stop_small_clocks()
    place('ArmChair_01', (-1.12, 1.45, 0), 142)
    place('Ottoman_01', (-.42, .62, .011), 150, .85)
    tripod((-1.72, .98))
    place('vintage_oil_lamp', (-1.72, .98, .62), 0, .8, skip=['flame'])
    flames.append(('lamp', (-1.72, .98, .62 + .37 * .8)))
    place('GreenChair_01', (1.5, DESK[1] + .1, .0), 78)
    place('GothicCabinet_01', (1.35, -Y + .47, 0), 180)
    place('GothicCommode_01', (1.92, Y - .32, 0), 0)
    place('mantel_clock_01', (-.02, BY - .08, 1.203), 0, 1.2, keep=.6, skip=['glass'])
    for x, only in ((-.47, 'candleholder_02'), (.5, 'candleholder_02')):
        o = place('brass_candleholders', (x, BY - .08, 1.203), 20, 1, only=[only], keep=.7)[0]
        centre = sum((v.co for v in o.data.vertices), Vector()) / len(o.data.vertices)
        o.data.transform(Matrix.Translation((x - centre.x, BY - .08 - centre.y, 0)))
        candle_flames(o, 3)
    place('antique_ceramic_vase_01', (1.62, Y - .32, 1.215), 0, .95)
    place('marble_bust_01', (2.2, Y - .3, 1.215), -12, .85, keep=.6)
    place('fancy_picture_frame_01', (-1.9, Y - .005, 1.93), 0, 1.55)
    place('fancy_picture_frame_02', (1.9, Y - .005, 2.15), 0, 1.1, keep=.45)
    place('fancy_picture_frame_01', (.35, -Y + .005, 1.95), 180, 1.25)
    # The desk: Clara's note, the empty frame, a lamp to read them by.
    z = DESK[2]
    place('vintage_oil_lamp', (2.34, DESK[1] - .52, z), 40, .62, skip=['flame'])
    flames.append(('lamp', (2.34, DESK[1] - .52, z + .37 * .62)))
    sheet_of_paper('hot_note', (2.13, DESK[1] - .1, z), -98, 'note', collect=movable)
    frame(z, 'emptyFrame')
    place('vintage_pocket_watch', (2.1, DESK[1] - .3, z + .008), 30, 1, tilt=(-90, 0), keep=.6)
    place('magnifying_glass_01', (2.17, DESK[1] + .52, z + .012), 115, .7, tilt=(-90, 0), keep=.6)
    place('tea_set_01', (1.0, 0, 0), 0, 1, only=['cup_small_01'], keep=.6)
    settle(parts[-1], (2.42, DESK[1] + .28, z))


    # What the clock lets go of when it strikes. The game shows it then, so it must not darken the floor before.
    packet = sheet_of_paper('hot_packet', (-2.06, -.1, .004), 68, 'packet', (.082, .112), .03, collect=movable)
    packet.visible_diffuse = packet.visible_shadow = False


def furnish_2026():
    chair = place('ArmChair_01', (-1.12, 1.45, 0), 142)
    dust_sheet(chair, (-1.12, 1.45), 2.75, 20)
    for o in chair:                                    # only what shows below the cloth is needed
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().z > .2], context='FACES')
        bm.to_mesh(o.data)
        bm.free()
    cab = place('GothicCommode_01', (1.92, Y - .32, 0), 0)
    place('GothicCabinet_01', (1.35, -Y + .47, 0), 180)
    place('GreenChair_01', (1.12, DESK[1] + .5, 0), 28)
    place('cardboard_box_01', (-.35, -2.45, .01), 24)
    place('cardboard_box_01', (.17, -2.6, .01), -8, .92)
    place('cardboard_box_01', (-.1, -2.52, .345), 63, .85)
    place('vintage_suitcase', (.0, 0, 0), 0, 1, only=['01'])
    settle(parts[-4:], (-2.05, 2.55, 0), 62)
    place('fancy_picture_frame_01', (-1.9, Y - .005, 1.9), 0, 1.55, tilt=(0, 7))
    place('fancy_picture_frame_02', (2.45, 2.35, .43), -76, 1.1, tilt=(-14, 0), keep=.45)
    place('antique_ceramic_vase_01', (1.62, Y - .32, 1.215), 60, .95)
    sheet_of_paper('hot_ledger', (2.16, Y - .4, 1.216), 11, 'ledger', (.17, .225), collect=movable)
    z = DESK[2]
    frame(z, 'photo')
    sheet_of_paper('paper', (2.12, DESK[1] + .06, z), -74, 'letter')
    place('vintage_flashlight', (2.2, DESK[1] - .3, z), 0, 1)
    settle(parts[-1], (2.2, DESK[1] - .33, z), -108)
    place('postcard_set_01', (0, 0, 0), 0, 1, only=['01', '05', '09'], tilt=(-90, 0))
    for o, at, turn in zip(parts[-3:], ((2.05, DESK[1] + .5), (2.18, DESK[1] + .43), (1.2, -.7)), (20, 70, 130)):
        settle(o, (*at, z + .001 if at[0] > 2 else .013), turn)
    loose = Books()
    for i, (x, y, turn) in enumerate(((-2.2, -.95, 30), (-2.05, -1.25, 80), (-1.92, .85, -20), (-2.15, 1.05, 65))):
        t = rnd.uniform(.03, .045)
        loose.add(Matrix.Translation((x, y, t / 2 + .001)) @ Matrix.Rotation(math.radians(turn), 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X'), t, .24, .17)
    loose.finish()


def settle(objects, at, turn=0):
    """Moves things so that they stand, centred, on a point."""
    objects = objects if isinstance(objects, list) else [objects]
    r = Matrix.Rotation(math.radians(turn), 4, 'Z')
    for o in objects:
        o.data.transform(r)
    co = [v.co for o in objects for v in o.data.vertices]
    lo, hi = (Vector([f(c[k] for c in co) for k in range(3)]) for f in (min, max))
    move = Vector(at) - Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    for o in objects:
        o.data.transform(Matrix.Translation(move))


def frame(z, clue):
    before = len(movable)
    place('standing_picture_frame_02', (0, 0, 0), 0, 1.0, collect=movable)
    new = movable[before:]
    if clue == 'photo':                                # the picture, just in front of the frame's own dark backing
        front = max(new, key=lambda o: len(o.data.vertices))
        picture(front, new)
    settle(new, (2.42, DESK[1] + .1 if not OLD else DESK[1] + .22, z), 200)
    for o in new:
        o.name = f'hot_{clue}'
        c = sum((v.co for v in o.data.vertices), Vector()) / len(o.data.vertices)
        o['pivot'] = [c.x, c.y, z]


def picture(frame_object, new):
    verts = [(.0258, -.068, .039), (.0258, .068, .039), (-.0022, .068, .224), (-.0022, -.068, .224)]
    o = mesh('photo', verts, [(0, 1, 2, 3)], 'photo', uvs=[(0, 0), (1, 0), (1, 1), (0, 1)], group='furniture')
    parts.remove(o)
    join([frame_object, o], frame_object.name)


def candle_flames(o, n):
    """Finds the tops of the candles: the highest points, kept apart from each other."""
    tops = []
    for v in sorted(o.data.vertices, key=lambda v: -v.co.z):
        if all((v.co.xy - t.xy).length > .04 for t in tops):
            tops.append(v.co.copy())
            if len(tops) == n:
                break
    flames.extend(('candle', tuple(t)) for t in tops)


# ---------- light ----------

def lamp(kind, at, watts, colour, layer, size=.05, aim=None, **more):
    data = bpy.data.lights.new('light', kind)
    data.energy, data.color = watts, colour
    if kind == 'AREA':
        data.shape, data.size, data.size_y = 'RECTANGLE', *size
    elif kind == 'SUN':
        data.angle = size
    else:
        data.shadow_soft_size = size
    for k, v in more.items():
        setattr(data, k, v)
    o = bpy.data.objects.new('light', data)
    o.location = at
    if aim:
        o.rotation_euler = (Vector(aim) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    o['layer'] = layer
    o.visible_glossy = False
    scene.collection.objects.link(o)
    return o


def light_1926():
    moon, flame = (.5, .68, 1), (1, .5, .17)
    lamp('POINT', (.2, -.4, 2.0), 7, (1, .72, .48), 'still', .9)          # a little light in the far corners
    lamp('SUN', (8, -3, 7), 1.5, moon, 'still', .012, aim=(2.1, -.7, 2.0))
    for c in WINDOWS:
        lamp('AREA', (X + .45, c, 1.95), 13, moon, 'still', (1.3, 1.9), aim=(0, c, 1.2))
    for kind, at in flames:
        if kind == 'lamp':
            lamp('POINT', (*at[:2], at[2] + .1), 24, (1, .58, .27), 'still', .035)
        elif kind == 'candle':
            lamp('POINT', (*at[:2], at[2] + .03), 1.9, flame, 'flicker', .012)
        else:
            lamp('AREA', (0, BY + .1, .3), 26, (1, .4, .11), 'flicker', (.5, .3), aim=(0, 0, .75))
            lamp('POINT', (0, BY + .16, .32), 7, (1, .4, .11), 'flicker', .07)


def light_2026():
    dusk = (.62, .78, 1)
    lamp('POINT', (-.2, 0, 2.0), 16, (.7, .82, 1), 'still', .9)
    lamp('SUN', (8, -3, 6), .5, (.8, .88, 1), 'still', .3, aim=(2.1, -.7, 2.0))
    for c in WINDOWS:
        lamp('AREA', (X + .45, c, 1.95), 115, dusk, 'still', (1.3, 1.9), aim=(0, c, 1.1))
    lamp('SPOT', (2.0, DESK[1] - .28, DESK[2] + .09), 200, (1, .84, .62), 'flicker', .02, aim=(-X, .06, 1.62), spot_size=math.radians(38), spot_blend=.55)


# ---------- output ----------

world = bpy.data.worlds.new('night')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0, 0, 0, 1)


def preview():
    M['glass'] = None
    cams = {
        'fire': ((.9, -1.7, 1.6), (-.35, 2.6, 1.2), 20), 'clock': ((1.6, .6, 1.55), (-2.8, 0, 1.35), 24),
        'desk': ((-.5, .6, 1.6), (2.8, -1.3, 1.15), 23), 'door': ((1.2, 2.5, 1.6), (-.8, -3.2, 1.2), 21),
        'mantel': ((-.02, 2.05, 1.38), (-.02, 2.76, 1.3), 50), 'watch': ((1.95, -1.45, 1.28), (2.1, -1.45, .95), 70),
        'note': ((1.72, -1.35, 1.5), (2.3, -1.12, .97), 35), 'face': ((-1.75, 0, 1.75), (-2.8, 0, 1.75), 40),
    }
    cam = bpy.data.cameras.new('cam')
    o = bpy.data.objects.new('cam', cam)
    scene.collection.objects.link(o)
    scene.camera = o
    r = scene.render
    r.resolution_x, r.resolution_y = 800, 500
    scene.cycles.samples, scene.cycles.use_denoising = 20, True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.view_settings.exposure = 1.6
    for name in sys.argv[5:] or cams:
        at, aim, lens = cams[name]
        o.location, cam.lens = at, lens
        o.rotation_euler = (Vector(aim) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
        r.filepath = OUT.replace('.png', f'_{name}.png')
        bpy.ops.render.render(write_still=True)


def join(objects, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    return objects[0]


def sharing(objects, size=2048):
    """Faces that lie on top of another face in the light picture, as {object: polygons}, and how many spots they share."""
    owner = np.full((size, size), False)
    spots, faces = 0, {}
    for o in objects:
        me = o.data
        me.calc_loop_triangles()
        n = len(me.loop_triangles)
        loops, polygon = np.empty(n * 3, np.int32), np.empty(n, np.int32)
        me.loop_triangles.foreach_get('loops', loops)
        me.loop_triangles.foreach_get('polygon_index', polygon)
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers['LM'].data.foreach_get('uv', uv)
        corners = uv.reshape(-1, 2)[loops].reshape(-1, 3, 2).astype(np.float64) * size
        low = np.clip(np.floor(corners.min(1)).astype(int), 0, size)
        high = np.clip(np.ceil(corners.max(1)).astype(int), 0, size)
        found = set()
        for i in np.where((high > low).all(1))[0]:
            (x0, y0), (x1, y1), (a, b, c) = low[i], high[i], corners[i]
            area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            if abs(area) < 1e-9:
                continue
            x, y = np.arange(x0, x1) + .5 - a[0], (np.arange(y0, y1) + .5 - a[1])[:, None]
            u, v = (x * (c[1] - a[1]) - y * (c[0] - a[0])) / area, ((b[0] - a[0]) * y - (b[1] - a[1]) * x) / area
            inside = (u > .02) & (v > .02) & (u + v < .98)
            part = owner[y0:y1, x0:x1]
            both = int((part & inside).sum())
            if both:
                spots += both
                found.add(int(polygon[i]))
            part |= inside
        if found:
            faces[o] = found
    return faces, spots


def unwrap_for_light(objects):
    """A second set of texture coordinates, where every surface has its own place in the light picture."""
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        me = o.data
        layer = me.uv_layers.new(name='LM', do_init=True) if len(me.uv_layers) else me.uv_layers.new(name='LM')
        me.uv_layers.active = layer
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    for attempt in range(10):
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.average_islands_scale()
        # No turning: with it, Blender's packer leaves some pieces on top of others.
        bpy.ops.uv.pack_islands(rotate=False, scale=True, margin_method='FRACTION', margin=.0009, shape_method='AABB')
        bpy.ops.object.mode_set(mode='OBJECT')
        faces, spots = sharing(objects)
        print('light picture, attempt', attempt, 'shared spots', spots, 'faces', sum(map(len, faces.values())), flush=True)
        if spots < 40:
            return
        # Scans reuse parts of their picture, so some faces start out on top of others. Cut those free and pack again.
        for o, found in faces.items():
            data = o.data.uv_layers['LM'].data
            for n, i in enumerate(sorted(found)):
                face = o.data.polygons[i]
                flat = face.normal.to_track_quat('Z', 'Y').inverted()
                for loop, corner in zip(face.loop_indices, face.vertices):
                    if attempt < 2:
                        data[loop].uv.x += 3 + attempt
                    else:                                   # the last few are laid out flat, each as a piece of its own
                        q = flat @ (o.data.vertices[corner].co - face.center)
                        data[loop].uv = (q.x + 20 + 5 * attempt, q.y + 5 * n)
    raise SystemExit(f'{spots} spots of the light picture are still shared')


def layout():
    """Only checks that every surface finds its own place in the light picture."""
    shell, furniture = ([o for o in parts if o['group'] == g] for g in ('shell', 'furniture'))
    unwrap_for_light([join(shell, 'shell')])
    unwrap_for_light([join(furniture, 'furniture'), *movable])


def export():
    size, samples = (int(v) for v in (sys.argv[5:7] or (2048, 96)))
    os.makedirs(OUT, exist_ok=True)
    shell, furniture = ([o for o in parts if o['group'] == g] for g in ('shell', 'furniture'))
    groups = {'shell': [join(shell, 'shell')], 'furniture': [join(furniture, 'furniture'), *movable]}
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 5
    lights = [o for o in scene.objects if o.type == 'LIGHT']
    for group, objects in groups.items():
        unwrap_for_light(objects)
        nodes = []
        mats = {s.material for o in objects for s in o.material_slots if s.material}
        for m in mats:
            n = m.node_tree.nodes.new('ShaderNodeTexImage')
            m.node_tree.nodes.active = n
            nodes.append((m, n))
        for layer in ('still', 'flicker'):
            im = bpy.data.images.new(f'{group}_{layer}', size, size, float_buffer=True, alpha=False)
            for m, n in nodes:
                n.image = im
                for other in m.node_tree.nodes:
                    other.select = other == n
            for o in lights:
                o.hide_render = o['layer'] != layer
            bpy.ops.object.select_all(action='DESELECT')
            for o in objects:
                o.select_set(True)
                o.data.uv_layers.active = o.data.uv_layers['LM']
            bpy.context.view_layer.objects.active = objects[0]
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=6, margin_type='EXTEND', use_clear=True)
            np.save(os.path.join(OUT, f'{group}_{layer}.npy'), np.array(im.pixels[:], np.float32).reshape(size, size, 4)[..., :3])
            print('baked', group, layer, flush=True)
        for m, n in nodes:
            m.node_tree.nodes.remove(n)
    for o in movable:                                  # the game turns these about their own pivots
        p = Vector(o['pivot'])
        o.data.transform(Matrix.Translation(-p))
        o.location = p
    for i, (kind, at) in enumerate(flames):
        e = bpy.data.objects.new(f'flame_{kind}_{i}', None)
        e.location = at
        scene.collection.objects.link(e)
    for o in scene.objects:
        if o.type == 'MESH':
            o.data.uv_layers.active = o.data.uv_layers['UVMap']
            o.data.uv_layers['UVMap'].active_render = True
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'room.gltf'), export_format='GLTF_SEPARATE', export_texture_dir='tex', export_lights=False, export_cameras=False, export_extras=False, export_apply=False)
    print('triangles', sum(len(p.vertices) - 2 for o in scene.objects if o.type == 'MESH' for p in o.data.polygons))


room()
windows()
door()
fireplace()
shelf_books = Books()
bookcases(shelf_books)
shelf_books.finish()
furnish_both()
(furnish_2026 if OLD else furnish_1926)()
(light_2026 if OLD else light_1926)()
{'preview': preview, 'layout': layout, 'export': export}[MODE]()
