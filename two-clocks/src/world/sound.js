// Everything you hear: the rain, the fire, the clock, footsteps, music and voices. It starts with the first tap,
// loads after the pictures, and the game works the same without it.

const LOOPS = ['rain_in', 'fire', 'house', 'rain_out', 'wind'];
const SHORT = ['tick', 'steps', 'paper', 'window_up', 'window_down', 'strike', 'ratchet', 'card', 'change', 'locked', 'soil', 'dig', 'climb', 'creak', 'tin', 'drop', 'thunder'];
const VOICES = ['say_intro', 'say_note', 'say_photo', 'say_end1', 'say_seed', 'say_ledger', 'say_letter', 'say_end2'];
const OVERLAP = 2.5;                               // seconds in which a repeating sound runs into its own beginning
const REST = 26;                                   // seconds of quiet before the music begins again
const KEY = 'two-clocks-sound';

export const PLACES = { clock: [-2.45, 1.6, 0], fire: [0, 0.4, -2.95], window: { desk: [2.76, 1.6, 1.15], fire: [2.76, 1.6, -1.35] }, packet: [-2.06, 0.05, 0.1], chest: [1.92, 0.8, -2.6], door: [-1.2, 1.1, 3.16], tin: [4.24, 2.55, -1.36], earth: [4.2, -0.3, 0] };

/** How loud each lasting sound is, from what is around you. Pure, so that it can be tested. */
export function levels({ year, open, out, woken, elm }) {
  const old = year === '1926';
  return {
    rain_in: (old ? 0.5 : 0.34) * (1 - 0.55 * open) * (1 - out),
    rain_near: 0.6 * open * (1 - out),             // through the open window, from where it is
    rain_out: 0.62 * out,                          // all around you, once you lean out
    fire: old ? 1.5 : 0,
    house: old ? 0 : 0.42 * (1 - 0.7 * out),
    wind: (0.12 * open * (1 - out) + 0.42 * out) * (elm ? 1 : 0.35),
    tick: woken ? 0.75 : old ? 0 : 0.2,            // before both clocks are woken, 2026 hears the other year's clock, faintly
  };
}

export function makeSound(base, { light: small }) {
  let on = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch { /* private windows may refuse */ }
  const files = new Map();                         // name -> promise of what was downloaded
  const buffers = new Map();
  let ctx = null;
  let bus = null;
  let around = null;                               // the lasting sounds, by name
  let tunes = null;
  let voice = null;
  let state = { year: '1926', open: 0, out: 0, woken: false, elm: false };

  const fetchOne = (name) => {
    if (!files.has(name)) {
      files.set(name, fetch(`${base}sound/${name}.mp3`)
        .then((r) => { if (!r.ok) throw new Error(`${r.status} ${name}`); return r.arrayBuffer(); })
        .catch((error) => { files.delete(name); console.warn('A sound is missing:', error.message); return null; }));
    }
    return files.get(name);
  };

  /** Lasting sounds are kept at half detail on phones, where memory is short and speakers are small. */
  async function decode(name) {
    if (buffers.has(name)) return buffers.get(name);
    const data = await fetchOne(name);
    if (!data || !ctx) return null;
    let made = null;
    if (small && LOOPS.includes(name)) {
      try { made = await new OfflineAudioContext(2, 1, 24000).decodeAudioData(data.slice(0)); } catch { /* older phones cannot: use full detail */ }
    }
    try { made ??= await ctx.decodeAudioData(data.slice(0)); } catch (error) { console.warn('A sound cannot be played:', name, error.message); return null; }
    buffers.set(name, made);
    files.set(name, Promise.resolve(null));        // the packed copy is no longer needed
    return made;
  }

  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g; };
  const glide = (param, value, seconds) => param.setTargetAtTime(value, ctx.currentTime, seconds / 3);

  function placed(at, to, { near = 1, fall = 1.1 } = {}) {
    const p = ctx.createPanner();
    p.panningModel = small ? 'equalpower' : 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = near;
    p.rolloffFactor = fall;
    if (p.positionX) { [p.positionX.value, p.positionY.value, p.positionZ.value] = at; } else p.setPosition(...at);
    p.connect(to);
    return p;
  }

  /** Plays a sound over and over, each time starting before the last one ends. */
  function forever(buffer, to) {
    let next = ctx.currentTime + 0.05;
    let skip = Math.random() * buffer.duration * 0.6;
    const live = new Set();
    const turn = () => {
      while (next < ctx.currentTime + 4) {
        const long = buffer.duration - skip;
        const s = ctx.createBufferSource();
        const g = ctx.createGain();
        s.buffer = buffer;
        s.connect(g).connect(to);
        // Two unrelated noises add up by their power, so both sides follow a quarter of a circle.
        g.gain.setValueCurveAtTime(RISE, next, OVERLAP);
        g.gain.setValueCurveAtTime(FALL, next + long - OVERLAP, OVERLAP);
        s.start(next, skip);
        live.add(s);
        s.onended = () => { live.delete(s); g.disconnect(); };
        next += long - OVERLAP;
        skip = 0;
      }
    };
    turn();
    return turn;
  }

  async function begin() {
    if (ctx) { if (on) await ctx.resume(); return; }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    ctx = new Context({ latencyHint: 'interactive' });
    const last = ctx.createDynamicsCompressor();   // only catches the loudest moments
    last.threshold.value = -9;
    last.ratio.value = 6;
    last.attack.value = 0.004;
    last.connect(ctx.destination);
    const master = gain(on ? 1 : 0, last);
    const ground = gain(1, master);                // steps back while someone speaks
    bus = { master, ground, room: gain(1, ground), music: gain(0, ground), short: gain(0.8, master), voice: gain(1.05, master) };
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    around = {};
    tunes = startMusic();
    setLoops();
    for (const name of [...SHORT.slice(0, 5)]) decode(name);
    for (const name of [...VOICES, ...SHORT.slice(5)]) await decode(name);
  }

  function setLoops() {
    const add = async (name, file, to) => {
      const g = gain(0, to);
      around[name] = { gain: g, turn: () => {} };
      const buffer = await decode(file);
      if (buffer) around[name].turn = forever(buffer, g);
      apply(1.5);
    };
    add('rain_in', 'rain_in', bus.room);
    add('fire', 'fire', placed(PLACES.fire, bus.room, { near: 0.9, fall: 1 }));
    add('house', 'house', bus.room);
    around.near = placed(PLACES.window.fire, bus.room, { near: 0.8, fall: 1.2 });
    add('rain_near', 'rain_out', around.near);
    add('rain_out', 'rain_out', bus.room);
    add('wind', 'wind', bus.room);
    const muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.connect(placed(PLACES.clock, bus.room, { near: 0.8, fall: 1.3 }));
    around.tick = { gain: gain(0, muffle), muffle, turn: () => {}, next: 0, count: 0 };
  }

  /** One tick a second, planned a little ahead so that a slow picture never disturbs the clock. */
  function tick() {
    const buffer = buffers.get('tick');
    const t = around.tick;
    if (!buffer) return;
    if (t.next < ctx.currentTime) t.next = Math.ceil(ctx.currentTime + 0.05);
    while (t.next < ctx.currentTime + 1.5) {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.connect(t.gain);
      s.start(t.next, (t.count++ % 4) * 0.5, 0.45);
      t.next += 1;
    }
  }

  /** Both pieces run side by side and only one is heard, so changing the year never restarts the music. */
  function startMusic() {
    const made = {};
    for (const year of ['1926', '2026', 'end']) {
      const player = new Audio();
      player.preload = 'auto';
      player.src = `${base}sound/music_${year}.mp3`;
      const g = gain(0, bus.music);
      ctx.createMediaElementSource(player).connect(year === 'end' ? bus.voice : g);
      made[year] = { player, gain: g, timer: 0 };
      if (year !== 'end') player.addEventListener('ended', () => { made[year].timer = setTimeout(() => play(player), REST * 1000); });
    }
    const start = () => { for (const y of ['1926', '2026']) play(made[y].player); glide(bus.music.gain, 0.3, 8); };
    made.start = setTimeout(start, 5000);
    return made;
  }
  const play = (player) => { if (on && !document.hidden) player.play().catch(() => {}); };

  function apply(seconds = 0.6) {
    if (!ctx) return;
    const want = levels(state);
    for (const [name, value] of Object.entries(want)) if (around[name]) glide(around[name].gain.gain, value, seconds);
    glide(around.tick.muffle.frequency, state.woken ? 9000 : 500, seconds);
    for (const y of ['1926', '2026']) glide(tunes[y].gain.gain, y === state.year ? 1 : 0, 2.4);
  }

  /** Plays a short sound once. `at` is a place in the room, `part` is one slot of a file that holds several. */
  function once(name, { at, volume = 1, rate = 1, delay = 0, part, dull } = {}) {
    const buffer = buffers.get(name);
    if (!ctx || !on || !buffer) { decodeSoon(name); return; }
    let to = at ? placed(at, bus.short) : bus.short;
    const ends = [to];
    if (dull) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = dull; f.connect(to); to = f; ends.push(f); }
    const g = gain(volume, to);
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    s.connect(g);
    if (part === undefined) s.start(ctx.currentTime + delay); else s.start(ctx.currentTime + delay, part * 0.5, 0.48);
    s.onended = () => { g.disconnect(); for (const e of ends) if (e !== bus.short) e.disconnect(); };
  }
  const decodeSoon = (name) => { if (ctx) decode(name); };

  function hush(seconds = 0.35) {
    if (!voice) return;
    const { source, level, timer } = voice;
    clearTimeout(timer);
    voice = null;
    if (source) { glide(level.gain, 0, seconds); source.stop(ctx.currentTime + seconds); }
    glide(bus.ground.gain, 1, 1.6);
  }

  /** Reads something aloud. Whoever was speaking stops. */
  function say(name, delay = 0) {
    hush();
    if (!ctx || !on) return;
    const mine = { timer: 0 };
    voice = mine;
    mine.timer = setTimeout(async () => {
      const buffer = await decode(name);
      if (voice !== mine || !buffer || !on) return;
      mine.level = gain(1, bus.voice);
      mine.source = ctx.createBufferSource();
      mine.source.buffer = buffer;
      mine.source.connect(mine.level);
      mine.source.onended = () => { mine.level.disconnect(); if (voice === mine) { voice = null; glide(bus.ground.gain, 1, 2.4); } };
      mine.source.start();
      glide(bus.ground.gain, 0.42, 0.8);
    }, delay * 1000);
  }

  function setOn(value) {
    on = value;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* it is only forgotten */ }
    if (!ctx) return;
    if (!on) hush(0.1);
    glide(bus.master.gain, on ? 1 : 0, 0.3);
    wake();
  }

  /** Nothing plays, and nothing uses the battery, while the sound is off or the page is out of sight. */
  function wake() {
    if (!ctx) return;
    const quiet = !on || document.hidden;
    for (const y of ['1926', '2026']) { const { player } = tunes[y]; if (quiet) player.pause(); else if (!player.ended && ctx.currentTime > 5) play(player); }
    if (quiet) { tunes.end.player.pause(); setTimeout(() => { if (!on || document.hidden) ctx.suspend(); }, 400); } else ctx.resume();
  }
  document.addEventListener('visibilitychange', wake);

  let thunder = 45;
  let walked = 0;
  let foot = 0;
  let last = null;
  const RUG = { x: [-1.32, 1.32], z: [-1.55, 2] };

  return {
    get on() { return on; },
    setOn,
    /** Downloads everything quietly, before the first tap allows any sound. */
    async load() { for (const name of ['say_intro', ...LOOPS, ...SHORT, ...VOICES]) await fetchOne(name); },
    begin,
    once,
    say,
    hush,
    /** Four strikes: twenty past four is the hour that wakes both clocks. */
    strikeFour() { for (let i = 0; i < 4; i++) once('strike', { at: PLACES.clock, volume: 0.9, delay: 0.1 + i * 1.7 }); },
    ending(delay) { if (ctx && on) setTimeout(() => { tunes.end.player.currentTime = 0; tunes.end.player.volume = 0.5; play(tunes.end.player); }, delay * 1000); },
    /** Called for every picture: where the ear is, how far the window is open, and whether it is outside. */
    update(dt, camera, { year, open, window, out, woken, elm, walking }) {
      if (!ctx || !on || ctx.state !== 'running') return;
      const { x, y, z } = camera.position;
      const e = camera.matrixWorld.elements;
      const ear = ctx.listener;
      if (ear.positionX) {
        ear.positionX.value = x; ear.positionY.value = y; ear.positionZ.value = z;
        ear.forwardX.value = -e[8]; ear.forwardY.value = -e[9]; ear.forwardZ.value = -e[10];
        ear.upX.value = e[4]; ear.upY.value = e[5]; ear.upZ.value = e[6];
      } else { ear.setPosition(x, y, z); ear.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
      if (year !== state.year || woken !== state.woken || elm !== state.elm || Math.abs(open - state.open) > 0.04 || Math.abs(out - state.out) > 0.04 || (open !== state.open && (open === 0 || open === 1))) {
        state = { year, open, out, woken, elm };
        if (around.near.positionX) around.near.positionZ.value = PLACES.window[window][2]; else around.near.setPosition(...PLACES.window[window]);
        apply();
      }
      for (const a of Object.values(around)) a.turn?.();
      tick();
      if (walking && last) {
        walked += Math.hypot(x - last.x, z - last.z);
        if (walked > 0.66) {
          walked = 0;
          const soft = x > RUG.x[0] && x < RUG.x[1] && z > RUG.z[0] && z < RUG.z[1];
          foot = (foot + 1 + Math.floor(Math.random() * 4)) % 6;      // never the same step twice
          once('steps', { part: foot, volume: soft ? 0.16 : 0.3, rate: 0.94 + Math.random() * 0.12, dull: soft ? 700 : 5200 });
        }
      } else walked = 0.4;
      last = { x, z };
      thunder -= dt;
      if (thunder < 0) {
        thunder = 70 + Math.random() * 80;
        if (year === '1926') once('thunder', { volume: 0.35 + 0.25 * open, rate: 0.85 + Math.random() * 0.2 });
      }
    },
    /** For tests: what each part is doing. */
    get now() { return ctx && { state: ctx.state, time: ctx.currentTime, ready: [...buffers.keys()], speaking: Boolean(voice?.source), wanted: levels(state), bus, ctx, tunes, around }; },
  };
}

const STEPS = 33;
const RISE = new Float32Array(STEPS).map((_, i) => Math.sin((i / (STEPS - 1)) * Math.PI / 2));
const FALL = new Float32Array(STEPS).map((_, i) => Math.cos((i / (STEPS - 1)) * Math.PI / 2));
