# Two Clocks

A story mystery played in a real-time 3D room that exists in two years at once: Harrow House in 1926 and 2026. What you learn in one year solves the other.

**Status:** Missions 1 and 2, "Wake the clock" and "Plant the seed", can be played alone in both years. Missions 3 and 4, the ending, and playing with a friend are still to come. The plan is in [`docs/superpowers/specs`](../docs/superpowers/specs/2026-12-31-two-clocks-design.md).

## Play it online

**https://two-clocks-one.vercel.app** (the first visit downloads about 50 MB)

It runs in the Vercel project `two-clocks`. That project is not connected to GitHub, so a push does not change the live game: each version is published by hand from one exact commit.

## Play it on your computer

```bash
npm install
```

```bash
npm run dev
```

## How it is put together

| Folder | What is in it |
| --- | --- |
| `src/core` | The story text, the rules, and finding a way across the room. No graphics, all tested. |
| `src/world` | The 3D room: stored light, fire, rain, the mirror, the garden outside, the camera, and everything you hear. |
| `src/ui` | Everything drawn on top: the goal, close-ups and the journal. |
| `public/sound` | The finished sounds, music and voices. |
| `public/rooms` | The finished rooms, one folder per year, each with its garden. |
| `art` | The scripts that make the rooms. |

`npm test` checks the rules. `npm run build` makes the version for the web.

## Building the rooms again

Only needed after changing something in `art`. It takes a while, because the light is calculated the way light really travels.

1. `pip install bpy numpy scipy pillow oidn scikit-image`, and in a folder of its own: `npm i @gltf-transform/cli @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions ktx2-encoder meshoptimizer sharp`
2. `python art/fetch.py CACHE` downloads the models and materials.
3. `python art/textures.py CACHE FONTS` makes the wallpaper, rug, letters and other pictures. `FONTS` holds `hand.ttf`, `hand2.ttf`, `serif.ttf` and `fell.ttf`.
4. `python art/build.py CACHE 1926 export BUILD/1926`, and the same for 2026.
5. `python art/pack.py BUILD CACHE TOOLS`, where `TOOLS` is the npm folder from step 1.
6. The garden: `python art/garden.py CACHE 1926 GARDEN/1926 48`, the same for 2026, then `python art/pack.py GARDEN CACHE TOOLS garden`.

The sounds are packed with `python art/sound.py RAW`, which also lists the words each one was made from.

Everything borrowed is listed in [CREDITS.md](CREDITS.md).
