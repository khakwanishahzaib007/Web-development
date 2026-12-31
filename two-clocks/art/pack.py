"""Turns what build.py exports into small files for the web.

    python art/pack.py BUILD_FOLDER CACHE_FOLDER TOOLS_FOLDER [YEAR ...]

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


for year in sys.argv[4:] or ('1926', '2026'):
    out = PUBLIC / 'rooms' / year
    out.mkdir(parents=True, exist_ok=True)
    scales = {}
    for f in sorted((BUILD / year).glob('*.npy')):
        a = clean(np.load(f)[::-1].astype(np.float32))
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
    subprocess.run([str(TOOLS / 'node_modules/.bin/gltf-transform'), 'optimize', str(BUILD / year / 'room.gltf'), str(BUILD / year / 'room.glb'), '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '2048', '--simplify', 'false', '--join', 'false', '--flatten', 'false', '--instance', 'false', '--palette', 'false', '--prune-attributes', 'false'], check=True, stdout=subprocess.DEVNULL)
    script = shutil.copy(pathlib.Path(__file__).with_name('compress.mjs'), TOOLS)
    subprocess.run(['node', script, str(BUILD / year / 'room.glb'), str(out / 'room.glb'), '512', '2048', str(TOOLS / 'cache')], check=True, cwd=TOOLS)
    Image.open(CACHE / 'made' / f'garden_{year}.jpg').save(out / 'garden.webp', quality=82)
    print(year, scales, {p.name: f'{p.stat().st_size / 1e6:.1f} MB' for p in out.iterdir()})
for n in ('note', 'photo', 'photo_back'):
    Image.open(CACHE / 'made' / f'{n}.jpg').save(PUBLIC / f'{n}.webp', quality=84)
