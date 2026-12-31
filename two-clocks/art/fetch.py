"""Downloads the free (CC0) Poly Haven models and materials the rooms are built from.

    python art/fetch.py CACHE_FOLDER

Files already in the cache are kept, and every download is checked against Poly Haven's checksum.
"""
import concurrent.futures as cf
import hashlib
import json
import pathlib
import sys
import urllib.request

AGENT = {'User-Agent': 'two-clocks-asset-fetch'}

MODELS = {  # name: texture size
    'vintage_grandfather_clock_01': '2k', 'ClassicConsole_01': '1k', 'GothicCabinet_01': '2k',
    'GothicCommode_01': '1k', 'ArmChair_01': '2k', 'Ottoman_01': '1k',
    'brass_candleholders': '1k', 'vintage_oil_lamp': '1k', 'fancy_picture_frame_01': '1k',
    'fancy_picture_frame_02': '1k', 'standing_picture_frame_02': '1k', 'ornate_mirror_01': '1k', 'Chandelier_03': '1k', 'marble_bust_01': '1k',
    'mantel_clock_01': '1k', 'postcard_set_01': '1k', 'vintage_pocket_watch': '1k', 'magnifying_glass_01': '1k',
    'tea_set_01': '1k', 'vintage_suitcase': '1k', 'cardboard_box_01': '1k', 'GreenChair_01': '1k',
    'antique_ceramic_vase_01': '1k', 'vintage_flashlight': '1k',
}

TEXTURES = {
    'herringbone_parquet': '2k', 'decrepit_wallpaper': '2k', 'floral_jacquard': '1k',
    'dark_wood': '1k', 'velour_velvet': '1k',
    'fabric_pattern_05': '1k', 'dirty_carpet': '1k', 'brick_wall_04': '1k', 'brown_leather': '1k',
    'bark_brown_02': '2k', 'farm_soil': '1k', 'forest_leaves_02': '1k', 'rusty_painted_metal': '1k',   # the garden
}

GARDEN = 'eilenriede_park'


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60) as r:
        return r.read()


def save(job):
    path, info = job
    if path.exists() and hashlib.md5(path.read_bytes()).hexdigest() == info['md5']:
        return 0
    data = get(info['url'])
    if hashlib.md5(data).hexdigest() != info['md5']:
        raise ValueError(f'wrong checksum: {path.name}')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return len(data)


def inside(root, name):
    path = (root / name).resolve()
    if root.resolve() not in path.parents:
        raise ValueError(f'unsafe path: {name}')
    return path


def model_jobs(item):
    name, size = item
    files = json.loads(get(f'https://api.polyhaven.com/files/{name}'))
    if 'gltf' not in files:
        print('no glTF for', name, list(files))
        return
    gltf = files['gltf'].get(size, files['gltf']['1k'])['gltf']
    root = CACHE / 'models' / name
    yield root / f'{name}.gltf', gltf
    for inner, info in gltf['include'].items():
        yield inside(root, inner), info


def texture_jobs(item):
    name, size = item
    files = json.loads(get(f'https://api.polyhaven.com/files/{name}'))
    for kind, key in (('diff', ('Diffuse', 'diffuse', 'col_01', 'col_1')), ('nor', ('nor_gl',)), ('arm', ('arm',)), ('rough', ('Rough',)), ('disp', ('Displacement',))):
        found = next((files[k] for k in key if k in files), None)
        if kind == 'disp' and not name.startswith('bark'):
            continue
        if found:
            yield CACHE / 'textures' / name / f'{kind}.jpg', found.get(size, found['1k'])['jpg']
        elif kind in ('diff', 'nor'):
            print('no', kind, 'for', name, list(files))


if __name__ == '__main__':
    CACHE = pathlib.Path(sys.argv[1])
    with cf.ThreadPoolExecutor(12) as pool:
        jobs = [j for js in pool.map(lambda i: list(model_jobs(i)), MODELS.items()) for j in js]
        jobs += [j for js in pool.map(lambda i: list(texture_jobs(i)), TEXTURES.items()) for j in js]
        jobs.append((CACHE / 'garden.jpg', json.loads(get(f'https://api.polyhaven.com/files/{GARDEN}'))['tonemapped']))
        total = sum(pool.map(save, jobs))
    print(f'{len(jobs)} files, {total / 1e6:.0f} MB downloaded')
