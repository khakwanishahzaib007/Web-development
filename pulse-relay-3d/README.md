# PULSE // RELAY 3D

A kinetic orbital-defense and signal-routing roguelike. Route high-energy beams from an unstable core
through relay pylons to charge defense towers, while 3D swarms descend on telegraphed lanes. Hold 10 sectors
(or go Endless), drafting one upgrade card between every wave.

**Play it:** https://pulse-relay-3d.netlify.app

Everything is procedural: geometry, PBR texture maps, GLSL shaders, environment map, and Web Audio. The
project ships **zero** image, model or audio files.

## Commands

```bash
cd pulse-relay-3d
npm install
npm test          # Vitest: wave scaling, beam routing, damage/upgrade math, engine state machine, shader/material smoke checks
npm run dev       # http://localhost:5173
npm run build     # tsc --noEmit (src + tests) && vite build → dist/
npm run preview   # serve the production build
```

Node 18+ (tested on Node 22).

## Deploy

The live build is hosted on Netlify. `public/_headers` gives the hashed `/assets/*` files a one-year immutable
cache on Netlify; `vercel.json` sets the same header on Vercel.

* **Netlify:** `netlify.toml` sets the build (`npm run build`, publish `dist/`, Node 22). To redeploy, run
  `npx netlify-cli deploy --build --prod` from `pulse-relay-3d/`, logging in and linking to the
  `pulse-relay-3d` project when prompted. To deploy from Git instead, connect the
  repository and set the base directory to `pulse-relay-3d`.
* **Vercel:** `vercel.json` pins the same build. Import the repository at vercel.com/new with **Root
  Directory** `pulse-relay-3d`, or run `npx vercel --prod` from `pulse-relay-3d/`.

## How to play

The core fires beams in the four cardinal directions (eight with the *Octo-Emitter* card). Beams travel along
the deck grid. A tower only charges while a beam terminates in it, and it then fires bolts at hostiles in range.

| Relay | Cost | Behaviour |
| --- | --- | --- |
| Deflector | 25 | Redirects the beam into its facing (95% power) |
| Splitter | 40 | Forks into ±45° branches (power shared) |
| Arc node | 55 | Passes the beam on (80%) and zaps nearby hostiles with chain lightning |

* **Drifters** are basic swarmers. **Shielders** project a damage-reducing aura and carry a regenerating
  shield; beams and arcs break shields fastest. **Splitters** burst into three shards on death. Every fifth
  sector brings a **Warden**.
* Kills charge the **Pulse** burst. Clicking a tower spends scrap to **overclock** it (5 tiers). Recycling a
  relay refunds 70% of its cost (more with *Salvage Protocol*).

| Input | Action |
| --- | --- |
| Hover / Click / Drag | Ghost preview with snap assist / place / drag to aim a relay; click a relay to rotate |
| Right-click or `X` toggle | Recycle relay |
| `1` `2` `3` | Deflector / Splitter / Arc node |
| `F` | Rotate ghost |
| `WASD` / Arrows | Move overdrive reticle |
| `Space` | Pulse burst at the reticle (Shift+Click: at cursor) |
| `Q` `E` / wheel / drag empty space | Orbit / zoom |
| `C` | Camera: Tactical Orbit → Low Hero → Overview |
| `P` / `Esc` | Pause |
| `R` | Instant restart |
| `M` | Mute |
| `` ` `` | FPS meter |

Best run stats and settings persist in `localStorage` (`pulse-relay-3d:best:v1`, `pulse-relay-3d:settings:v1`).

## Architecture

```
src/game/engine.ts      headless simulation (no three/DOM): fixed 1/60 s step, frame dt clamped to ≤ 0.05 s,
                        max 5 steps/frame, hitstop time-scale, seeded RNG, state machine
                        TITLE | PLAYING | DRAFT | PAUSED | VICTORY | GAME_OVER
src/game/routing.ts     grid beam tracer (8 directions, loop/depth/power-floor termination, segment merging)
src/game/waves.ts       sector scaling, lanes, archetype schedule
src/game/upgrades.ts    12-card draft pool, modifier stacking, rarity-weighted draw
src/game/combat.ts      damage, shields, aura and tower-level maths
src/game/renderer.ts    three.js scene, instancing, lighting, interpolation and FX from engine events
src/game/render/*       procedural textures, materials, geometry, PMREM environment, particles, camera rig, post stack
src/game/shaders/*      GLSL: shield dome, core plasma, beams/arcs, nebula sky, hologram ghost, ground markers,
                        lane telegraphs, shockwave, reticle, vignette
src/game/audio.ts       procedural Web Audio (oscillators, FM, filtered noise, compressor, voice cap)
src/game/controller.ts  glue: rAF loop, input, resize/DPR, visibility, context loss, persistence
src/components/*        React HUD and screens (title, HUD, draft, pause, victory/game over, overlays)
```

The renderer reads only the engine's snapshot fields and event queue. It interpolates every moving entity
with the accumulator alpha, so motion stays smooth at any refresh rate.

## Graphics budget & edge-case review

### Per-frame budget (Ultra, 1080p)

| Item | Budget |
| --- | --- |
| Swarm | 5 `InstancedMesh` (one per archetype; capacities 320/96/96/320/6) + 1 instanced shield shell (128) |
| Depth cues | 1 instanced ground-marker ring mesh + 1 instanced tether mesh (720 each) |
| Beams / bolts | 1 instanced beam mesh (720 segments, shared flow shader) + 1 instanced bolt mesh (320) |
| FX | sparks ≈ 2 600, debris ≈ 360 and flashes 160, each a single instanced draw; capacities scale with tier |
| Lights | 1 shadowed key light, rim, hemisphere, plus a **constant** pool of 4/2/0 point lights reassigned to the hottest relays each frame. The light count never changes, so shaders never recompile mid-run. |
| Shadows | 2048 / 1024 / 512 PCF map, frustum fitted to the deck (radius ≈ 16 u) |
| Post | half-float MSAA target (4×/2×) → UnrealBloom at 0.5× / 0.4× resolution, threshold 1.0 → vignette → OutputPass (ACES + sRGB) |
| DPR | min(device, 2 / 1.5 / 1) |
| Textures | 512² data textures (albedo/normal/roughness-metal/emissive) for titanium, carbon and deck; 256² on Low |

Steady-state draw calls are about 150 (≈ 50 k triangles), with about 35 shader programs. The instance-update hot paths reuse scratch
vectors, matrices and an Euler instead of allocating per entity.

### Compromises made for 60 FPS

* **Threshold bloom, not layer-selective bloom.** A second render of the selective layer would double scene
  cost. Hulls, UI and the deck stay under 1.0 in linear HDR and only emissives exceed it, so a high threshold
  gives the same result in a single pass.
* **Relays and towers are individual meshes** (≤ 40 relays and 6 towers). They change rarely and carry
  per-object state, so instancing them would add complexity for little gain. Everything that moves in volume
  is instanced.
* **The Low tier drops the composer entirely.** It renders straight to the canvas with native MSAA, uses no
  point lights, a 512 shadow map and 30% particles. ACES and fog are still applied, so the look holds.
* **A quality change or context restore rebuilds the renderer** instead of mutating shadow and MSAA targets
  in place. That takes about 100 ms, but it is the only way to guarantee clean GPU state.
* **Custom ShaderMaterials skip fog.** They are emissive or additive elements that sit inside the fogged
  range, and skipping fog saves ALU. All of them still run the tone-mapping and colour-space chunks, so every
  tier grades identically.
* **Imperative three.js rather than React Three Fiber.** The scene is driven by a headless fixed-step engine,
  so pushing ~1 000 per-frame instance updates through React reconciliation would only add overhead. React
  owns just the HUD, which re-renders from a snapshot throttled to 10 Hz (urgent events such as phase
  changes flush immediately).
* Automated browser checks ran on SwiftShader (CPU rasterisation) at 11–19 FPS. That rate reflects software
  rendering, not the budget above; profile on real GPU hardware.

### Edge cases handled

* **Timestep:** frame dt is clamped to [0, 0.05] s, NaN and negative values are ignored, and steps are capped
  at 5 per frame, so a long stall or background throttling cannot cause a spiral of death.
* **Visibility, focus and context:**
  * The run auto-pauses when the tab is hidden or the window loses focus.
  * Audio suspends with it.
  * Losing the WebGL context pauses the run and shows a "Signal lost" overlay; the renderer rebuilds when the
    context is restored, or on demand.
  * Failed WebGL 2 initialisation shows an error overlay with recovery advice.
* **Resize and DPR:** a `ResizeObserver` tracks size and a `matchMedia` listener catches DPR changes (for
  example, dragging the window between monitors). Composer and bloom targets resize with the canvas.
* **Routing:** relay loops (ping-pong deflectors, pinwheels) end via a per-state visit cap, a depth limit, a
  power floor and a segment cap. Coincident segments merge, so the beam count stays bounded.
* **Storage:** all `localStorage` access is wrapped (private mode or quota). Corrupt JSON falls back to
  defaults, and each outcome is recorded exactly once per run, keyed on phase.
* **Audio:** the context is created on the first user gesture to satisfy autoplay policy, voices are capped
  and throttled, and a master compressor prevents clipping when the screen is busy.
* **Lifecycle:** StrictMode double-mount is safe. All geometries, materials, textures, render targets, PMREM
  output, listeners and the AudioContext are disposed on unmount.

## Tests

`tests/` (77 tests):

* `routing.test.ts`: grid maths, deflector/splitter/arc power, absorption, loop termination, snap assist.
* `waves.test.ts`: monotonic escalation, caps, archetype schedule, determinism, lane altitude.
* `modifiers.test.ts`: upgrade stacking and clamping, draft weighting, shields/aura damage, best-stat merging.
* `engine.test.ts`: state-machine transitions, timestep clamp and NaN guard, hitstop, determinism, placement
  economy, tower unlocks and overclock, pulse.
* `materials.test.ts`: every shader factory (uniforms, balanced GLSL, colour-space chunks), procedural texture
  validity, material library disposal, quality-tier DPR caps.
