"""Turns what build.py exports into small files for the web.

    python art/pack.py BUILD_FOLDER CACHE_FOLDER TOOLS_FOLDER [YEAR ...] [garden]

With `garden`, BUILD_FOLDER is what garden.py wrote and only the gardens are packed.

The light pictures are cleaned of grain (pip install oidn) and stored in 8 bits with a scale; models go through glTF Transform and their pictures
through compress.mjs. TOOLS_FOLDER holds the npm packages that both need, and keeps finished textures.
"""
import ctypes
import importlib.util
import json
import pathlib
import shutil
import subprocess
import sys

import numpy as np
from PIL import Image

# The denoiser's package forgets to load the threading library it brings along.
for lib in (pathlib.Path(importlib.util.find_spec('oidn').origin).parent / 'lib.linux.x64').glob('libtbb*'):
    ctypes.CDLL(str(lib), mode=ctypes.RTLD_GLOBAL)
import oidn  # noqa: E402

BUILD, CACHE, TOOLS = (pathlib.Path(a).resolve() for a in sys.argv[1:4])
PUBLIC = pathlib.Path(__file__).resolve().parent.parent / 'public'
rng = np.random.default_rng(7)


def calm(a):
    """Caps the odd spot that a stray ray made far too bright, or the cleaning would smear it into a blotch."""
    lit = a.max(-1)
    h, w = lit.shape
    around = np.pad(lit, 2)
    limit = np.empty_like(lit)
    places = [(y, x) for y in range(5) for x in range(5) if (y, x) != (2, 2)]
    for top in range(0, h, 256):
        rows = min(256, h - top)
        near = np.stack([around[top + y:top + y + rows, x:x + w] for y, x in places])
        limit[top:top + rows] = np.partition(near, -4, axis=0)[-4]            # brighter than all but three of its neighbours
    return a * np.where((lit > limit) & (limit > 0), limit / np.maximum(lit, 1e-9), 1)[..., None].astype(np.float32)


def clean(a):
    """Removes the grain with Open Image Denoise, using the filter made for stored light."""
    a = np.ascontiguousarray(a, np.float32)
    out = np.zeros_like(a)
    h, w = a.shape[:2]
    device = oidn.NewDevice()
    oidn.CommitDevice(device)
    f = oidn.NewFilter(device, 'RTLightmap')
    oidn.SetSharedFilterImage(f, 'color', a, oidn.FORMAT_FLOAT3, w, h)
    oidn.SetSharedFilterImage(f, 'output', out, oidn.FORMAT_FLOAT3, w, h)
    oidn.CommitFilter(f)
    oidn.ExecuteFilter(f)
    if oidn.GetDeviceError(device):
        raise RuntimeError('the light could not be cleaned')
    oidn.ReleaseFilter(f)
    oidn.ReleaseDevice(device)
    return np.maximum(out, 0)


def lend(folder, size=2048, least=4, reach=.12):
    """Pieces of a surface only a few spots wide cannot hold light of their own and show their neighbour's in the light picture.
    They borrow the light of the nearest proper piece of the same thing instead."""
    g = json.loads((folder / 'room.gltf').read_text())
    data = [bytearray((folder / b['uri']).read_bytes()) for b in g['buffers']]
    kinds = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}

    def read(i):
        a = g['accessors'][i]
        v = g['bufferViews'][a['bufferView']]
        n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]
        return np.frombuffer(data[v['buffer']], kinds[a['componentType']], a['count'] * n, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, n)
    lent = 0
    for mesh in g['meshes']:
        for part in mesh['primitives']:
            at = part['attributes']
            if 'TEXCOORD_1' not in at:
                continue
            place, uv, faces = read(at['POSITION']), read(at['TEXCOORD_1']), read(part['indices']).reshape(-1, 3).astype(np.int64)
            # Corners at the same place in the room and in the light picture belong together.
            same = np.unique(np.round(np.hstack([place * 1e4, uv * size * 8])).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)
            piece = np.arange(same.max() + 1)
            corners = same[faces]
            while True:
                low = piece[corners].min(1)
                new = piece.copy()
                for c in range(3):
                    np.minimum.at(new, corners[:, c], low)
                new = new[new]
                if (new == piece).all():
                    break
                piece = new
            label = np.unique(piece[same], return_inverse=True)[1].reshape(-1)
            low, high = np.full((label.max() + 1, 2), np.inf), np.full((label.max() + 1, 2), -np.inf)
            np.minimum.at(low, label, uv)
            np.maximum.at(high, label, uv)
            small = (high - low).max(1) * size < least
            proper = np.where(~small[label])[0]
            if not small.any() or not len(proper):
                continue
            for i in np.where(small)[0]:
                mine = label == i
                far = np.linalg.norm(place[proper] - place[mine].mean(0), axis=1)
                if far.min() < reach:
                    uv[mine] = uv[proper[far.argmin()]]
                    lent += 1
    for b, d in zip(g['buffers'], data):
        (folder / b['uri']).write_bytes(d)
    print('small pieces that borrow their light:', lent, flush=True)


def shrink(made, to):
    """Turns the pictures inside a model into GPU textures."""
    script = shutil.copy(pathlib.Path(__file__).with_name('compress.mjs'), TOOLS)
    subprocess.run(['node', script, str(made), str(to), '512', '2048', str(TOOLS / 'cache')], check=True, cwd=TOOLS)


def garden(year):
    made, out = BUILD / year, PUBLIC / 'rooms' / year
    # Light is kept in the corners of the models here, and needs finer steps than the usual 8 bits in the dark.
    subprocess.run([str(TOOLS / 'node_modules/.bin/gltf-transform'), 'meshopt', str(made / 'garden.gltf'), str(made / 'garden.glb'), '--level', 'medium', '--quantize-color', '16'], check=True, stdout=subprocess.DEVNULL)
    shrink(made / 'garden.glb', out / 'garden.glb')
    shutil.copy(made / 'garden.json', out)


wanted = [a for a in sys.argv[4:] if a != 'garden'] or ['1926', '2026']
if 'garden' in sys.argv[4:]:
    for year in wanted:
        garden(year)
    sys.exit()

for year in wanted:
    out = PUBLIC / 'rooms' / year
    out.mkdir(parents=True, exist_ok=True)
    scales = {}
    for f in sorted((BUILD / year).glob('*.npy')):
        a = clean(calm(np.load(f)[::-1].astype(np.float32)))
        lit = a.max(-1)
        top = float(max(np.percentile(lit[lit > 0], 99.7), 1e-3)) if (lit > 0).any() else 1.0
        v = np.clip(a / top, 0, 1)
        srgb = np.where(v <= .0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - .055)
        im = Image.fromarray(np.clip(srgb * 255 + rng.random(srgb.shape), 0, 255).astype(np.uint8))
        im.save(out / f'{f.stem}.webp', quality=92, method=6)
        im.resize((im.width // 2, im.height // 2), Image.BOX).save(out / f'{f.stem}_half.webp', quality=92, method=6)   # for phones
        scales[f.stem] = round(top, 4)
    # Where the flames burn. The packer drops empty markers, so their places are kept beside the light.
    nodes = json.loads((BUILD / year / 'room.gltf').read_text())['nodes']
    flames = [[n['name'].split('_')[1], *(round(v, 4) for v in n['translation'])] for n in nodes if n['name'].startswith('flame_')]
    (out / 'light.json').write_text(json.dumps({'scale': scales, 'flames': flames}))
    lend(BUILD / year)
    subprocess.run([str(TOOLS / 'node_modules/.bin/gltf-transform'), 'optimize', str(BUILD / year / 'room.gltf'), str(BUILD / year / 'room.glb'), '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '2048', '--simplify', 'false', '--join', 'false', '--flatten', 'false', '--instance', 'false', '--palette', 'false', '--prune-attributes', 'false'], check=True, stdout=subprocess.DEVNULL)
    shrink(BUILD / year / 'room.glb', out / 'room.glb')
    Image.open(CACHE / 'made' / f'garden_{year}.jpg').save(out / 'garden.webp', quality=82)
    print(year, scales, {p.name: f'{p.stat().st_size / 1e6:.1f} MB' for p in out.iterdir()})
for n in ('note', 'photo', 'photo_back', 'packet', 'ledger'):
    Image.open(CACHE / 'made' / f'{n}.jpg').save(PUBLIC / f'{n}.webp', quality=84)
Image.open(CACHE / 'made' / 'half.png').save(PUBLIC / 'half.webp', quality=86)
