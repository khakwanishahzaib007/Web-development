"""Turns the raw recordings into the small files the game plays.

    python art/sound.py RAW_FOLDER

The raw takes were made with ElevenLabs from the words below. They are not kept here, because the same words
give a new recording each time. RAW_FOLDER holds them as <name>_<take>.mp3. Needs ffmpeg.
"""

import pathlib
import subprocess
import sys

RAW, OUT = pathlib.Path(sys.argv[1]), pathlib.Path(__file__).parent.parent / 'public' / 'sound'

# Long sounds that repeat. The game overlaps the end with the beginning, so no seam can be heard.
LOOPS = {
    'rain_in': (2, 'Steady rain pattering on old window panes, heard from inside a quiet room, soft and muffled'),
    'rain_out': (1, 'Light rain falling outdoors on wet grass, soil and leaves, close and clear'),
    'fire': (1, 'Log fire in a stone fireplace, gentle crackle and low soft roar, occasional pop'),
    'house': (2, 'Empty old house, low hollow draught through gaps, a rare faint wooden creak far away'),
    'wind': (1, 'Autumn wind moving through the branches of a big tree, dry leaves rustling, slow gusts'),
}

# The recordings carry a lot of deep rumble, which is mud on headphones and nothing at all on a phone.
TONE = {
    'fire': 'highpass=f=120,lowshelf=f=220:g=-6,highshelf=f=2500:g=2',
    'rain_in': 'highpass=f=170,lowshelf=f=300:g=-5,highshelf=f=1500:g=8',
    'house': 'highpass=f=60,lowshelf=f=130:g=-5,highshelf=f=500:g=6',
}

# Short sounds: the take, where to cut it (from, to, in seconds), and the words.
SHORT = {
    'strike': (1, 0, 6, 'Single strike of a grandfather clock bell, one deep warm brass gong note, long natural ring'),
    'ratchet': (1, .36, .62, 'Clockwork ratchet, a few small brass gear clicks as a clock hand is turned by a finger'),
    'window_up': (2, .22, 1.9, 'Old wooden sash window sliding up, wood scraping in its frame, soft rattle of glass'),
    'window_down': (1, .22, 2, 'Wooden sash window sliding down and closing with a soft thud, light rattle of old glass'),
    'paper': (1, 0, 1.4, 'Unfolding a sheet of thick old writing paper, crisp soft crackle'),
    'card': (2, .12, .7, 'Stiff photograph card turned over in the fingers, one short light card flick'),
    'soil': (2, .5, 2, 'Hands pressing and patting damp soil, soft earthy crumble'),
    'dig': (1, .4, 1.9, 'Fingers digging in cold hard earth, short scrapes and falling crumbs of soil'),
    'climb': (1, .1, 3.9, 'Climbing a tree, hands and shoes scraping on rough bark, one branch creaking'),
    'tin': (1, .1, 2.4, 'Prying open the lid of a small rusty tin box, metal squeak, then a light hollow pop'),
    'thunder': (1, 0, 8, 'Distant thunder, low rolling rumble that fades slowly, no sharp crack'),
    'change': (1, .1, 3, 'Reversed clock chime swelling into a soft breathy whoosh with the crackle of burning paper'),
    'locked': (1, .15, 1.2, 'Locked old wooden door, brass handle rattled twice, bolt holds'),
    'creak': (1, .2, 3.9, 'Huge old tree trunk groaning and creaking slowly, deep wood under strain'),
    'drop': (2, .6, 1, 'Small folded paper packet dropping lightly onto a wooden floor'),
}

# Several single sounds in one file, each in its own slot: the take, the slot, and where each one starts.
ROWS = {
    'tick': (2, .5, [1.21, 2.18, 3.21, 4.17], 'Tall grandfather clock ticking slowly, one deep wooden tick every second'),
    'steps': (2, .5, [.71, 1.43, 2.19, 2.90, 3.72, 4.34], 'Slow footsteps of light leather shoes on an old wooden floor'),
}

# What is read aloud is written in src/core/story.js, with dates spelled out the British way ("ninth of February").
# Clara: "Emma", the gardener: "Martyn Stewart", the narrator: "Harcourt".
VOICES = {'say_note': 1, 'say_photo': 1, 'say_seed': 2, 'say_letter': 2, 'say_ledger': 3, 'say_intro': 3, 'say_end1': 2, 'say_end2': 1}

MUSIC = {
    'music_1926': (1, 'Quiet mystery underscore: sparse solo felt piano, a warm solo cello underneath, minor key, 56 bpm'),
    'music_2026': (1, 'The same idea on an old, slightly detuned piano, distant, with airy strings and a glassy drone'),
    'music_end': (1, 'Short ending cue: felt piano and cello, a gentle rising phrase that resolves with quiet hope'),
}


def run(*a):
    return subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-y', *map(str, a)], check=True, capture_output=True, text=True).stderr


def loudest(name, take, cut):
    out = run('-i', RAW / f'{name}_{take}.mp3', '-af', f'{cut}volumedetect', '-f', 'null', '-')
    return float(out.split('max_volume:')[1].split('dB')[0])


def loudness(name, take, tone=''):
    out = run('-i', RAW / f'{name}_{take}.mp3', '-af', f'{tone}ebur128', '-f', 'null', '-')
    return float(out.rsplit('I:', 1)[1].split('LUFS')[0])


def write(name, take, filters, rate, channels):
    run('-i', RAW / f'{name}_{take}.mp3', '-filter_complex' if '[' in filters else '-af', filters, '-ac', channels, '-ar', 44100, '-b:a', rate, '-map_metadata', -1, OUT / f'{name}.mp3')


OUT.mkdir(exist_ok=True)
for name, (take, _) in LOOPS.items():
    tone = f'{TONE[name]},' if name in TONE else ''
    write(name, take, f'{tone}volume={-24 - loudness(name, take, tone):.1f}dB,alimiter=limit=.8:level=false', '96k', 2)
for name, (take, start, end, _) in SHORT.items():
    cut = f'atrim={start}:{end},asetpts=PTS-STARTPTS,'
    fade = min(.4, (end - start) / 3) if name not in ('strike', 'thunder') else 1.5
    write(name, take, f'{cut}volume={-3 - loudest(name, take, cut):.1f}dB,afade=t=in:d=0.008,afade=t=out:st={end - start - fade}:d={fade}', '96k', 1)
for name, (take, slot, starts, _) in ROWS.items():
    gain = -3 - loudest(name, take, '')
    parts = ''.join(f'[a{i}]atrim={s - .02}:{s - .02 + slot},asetpts=PTS-STARTPTS,afade=t=in:d=0.006,afade=t=out:st={slot - .12}:d=0.12[b{i}];' for i, s in enumerate(starts))
    n = len(starts)
    write(name, take, f'volume={gain:.1f}dB,asplit={n}' + ''.join(f'[a{i}]' for i in range(n)) + ';' + parts + ''.join(f'[b{i}]' for i in range(n)) + f'concat=n={n}:v=0:a=1', '96k', 1)
for name, take in VOICES.items():
    write(name, take, f'highpass=f=70,volume={-19 - loudness(name, take):.1f}dB,acompressor=threshold=-20dB:ratio=2:attack=8:release=160:makeup=1.2,alimiter=limit=.85:level=false', '64k', 1)
for name, (take, _) in MUSIC.items():
    write(name, take, f'volume={-20 - loudness(name, take):.1f}dB,alimiter=limit=.85:level=false', '112k', 2)
print(sum(f.stat().st_size for f in OUT.glob('*.mp3')) // 1024, 'KB in', len(list(OUT.glob('*.mp3'))), 'files')
