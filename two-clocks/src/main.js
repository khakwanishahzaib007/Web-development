import * as THREE from 'three';
import { newGame, play, readTime, turnMinuteHand } from './core/game.js';
import { YEARS, clues, looks, names, text } from './core/story.js';
import { makeUI } from './ui/ui.js';
import { time } from './world/effects.js';
import { makePicture } from './world/picture.js';
import { makePlayer } from './world/player.js';
import { SPOTS, TRUNK } from './world/garden.js';
import { DIAL, WINDOWS, loadRoom } from './world/room.js';
import { PLACES, makeSound } from './world/sound.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);

// Things you can use: where the marker sits, the space that reacts to a tap, and what it does.
const THINGS = {
  clock: { at: v(-2.4, 1.5, 0), from: v(-2.8, 0, -0.34), to: v(-2.36, 2.2, 0.34), years: YEARS },
  note: { at: v(2.13, 1.0, 1.25), from: v(2.03, 0.94, 1.14), to: v(2.24, 1.02, 1.36), years: ['1926'] },
  emptyFrame: { at: v(2.42, 1.08, 1.05), from: v(2.32, 0.95, 0.93), to: v(2.52, 1.24, 1.17), years: ['1926'] },
  photo: { at: v(2.42, 1.08, 0.93), from: v(2.32, 0.95, 0.81), to: v(2.52, 1.24, 1.05), years: ['2026'] },
  door: { at: v(-0.78, 1.1, 3.16), from: v(-1.65, 0, 3.1), to: v(-0.72, 2.12, 3.3), years: YEARS },
  window: { at: v(2.84, 1.6, -1.35), from: v(2.72, 0.96, -1.93), to: v(2.96, 2.78, -0.77), years: YEARS },
  windowDesk: { at: v(2.84, 1.75, 1.15), from: v(2.72, 1.3, 0.57), to: v(2.96, 2.78, 1.73), years: YEARS },
  packet: { at: v(-2.06, 0.05, 0.1), from: v(-2.2, -0.02, -0.04), to: v(-1.92, 0.12, 0.24), years: ['1926'], on: () => state.mission === 'seed' && !state.seed },
  ledger: { at: v(2.16, 1.25, -2.8), from: v(2.02, 1.18, -2.94), to: v(2.3, 1.26, -2.66), years: ['2026'] },
  // These can only be reached from the window or the tree.
  earth: { at: v(0, 0, 0), from: v(0, 0, 0), to: v(0, 0, 0), years: ['1926'], close: 'window' },
  stick: { at: SPOTS.desk.clone().setY(-0.1), from: v(4.05, -0.4, 0.9), to: v(4.35, 0.05, 1.2), years: ['2026'], close: 'window', on: () => bed === 'desk' && state.seed === 'desk' },
  tree: { at: v(TRUNK.x - 0.42, 1.75, TRUNK.z + 0.1), from: v(3.9, -0.4, -2.0), to: v(5.0, 3, -1.0), years: ['2026'], close: 'window', on: () => bed === 'fire' && state.seed === 'fire' },
  tin: { at: SPOTS.tin, from: SPOTS.tin.clone().subScalar(0.11), to: SPOTS.tin.clone().addScalar(0.11), years: ['2026'], close: 'tree' },
  desk: { at: v(1.92, 0.8, -2.58), from: v(1.3, 0, -3.2), to: v(2.54, 1.2, -2.58), years: YEARS },
};
const boxes = Object.fromEntries(Object.entries(THINGS).map(([k, t]) => [k, new THREE.Box3(t.from, t.to)]));

const usable = (name) => { const t = THINGS[name]; return t.years.includes(year) && (t.close ?? null) === player.close && !player.gliding && (!t.on || t.on()); };

const canvas = document.querySelector('#view');
const phone = window.matchMedia('(pointer: coarse)').matches;
const rooms = {};
let state = newGame();
let year = '1926';
let playing = false;
let bed = 'fire';                                  // which window is open
let turning = null;                                // the minutes shown while a hand is being dragged

const ui = makeUI(document.querySelector('#ui'), { onBegin: start, onTravel: travel, onHint: () => act({ type: 'hint' }), onStepBack: stepBack, onSound: switchSound });
const sound = makeSound(import.meta.env.BASE_URL, { light: phone });
ui.sound(sound.on);
const other = () => YEARS.find((y) => y !== year);

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
} catch {
  ui.failed(text.noGraphics);
}

// Phones take the graphics memory away when it runs out. Say so, or the screen would just stay black.
canvas.addEventListener('webglcontextlost', () => { ui.lost(text.lost, () => window.location.reload()); });

let camera;
let player;
let picture;

async function boot() {
  camera = new THREE.PerspectiveCamera(55, 1, 0.04, 40);
  player = makePlayer(camera, canvas, { onTap: tap, onDrag: dragHand, onDrop: dropHand });
  try {
    rooms[1926] = await loadRoom('1926', renderer, camera, { light: phone, onShare: (share) => ui.loading(share) });
  } catch (error) {
    console.error(error);
    ui.failed(text.failed, () => window.location.reload());
    return;
  }
  picture = makePicture(renderer, rooms[1926].scene, camera, { light: phone });
  renderer.toneMappingExposure = rooms[1926].settings.exposure;
  window.addEventListener('resize', resize);
  resize();
  makeMarkers();
  show();
  ui.ready();
  renderer.setAnimationLoop(frame);
  ui.loading(0, '2026');
  loadOther();
  sound.load();
}

async function loadOther() {
  try {
    rooms[2026] = await loadRoom('2026', renderer, camera, { light: phone, onShare: (share) => ui.loading(share, '2026') });
    rooms[2026].setClock(state.clocks[2026]);
    // Unpacking a whole year makes every machine stutter for a moment. That says nothing about its speed,
    // so the picture goes back to full sharpness and is judged again from here.
    if (!steady) { sharp = sharpest; slow = 1 / 60; }
    resize();
    show();
  } catch (error) {
    console.error(error);
    ui.say(text.failed, 8);
    setTimeout(loadOther, 8000);
  }
}

function start() {
  playing = true;
  ui.start();
  show();
  sound.begin();
  if (sound.on) tellIntro();
}

/** The opening is read aloud, with the words below the picture. Using anything ends it. */
let telling = [];
function tellIntro() {
  sound.say('say_intro', 1.2);
  telling = [setTimeout(() => ui.say(text.intro[0], 14.6), 1200), setTimeout(() => ui.say(text.intro[1], 9), 16900)];
}
function endIntro() {
  if (!telling.length) return;
  telling.forEach(clearTimeout);
  telling = [];
  sound.hush();
  ui.unsay();
}

function switchSound() {
  sound.setOn(!sound.on);
  ui.sound(sound.on);
  if (!sound.on) { telling.forEach(clearTimeout); telling = []; } else if (playing) sound.begin();
}

// ---------- the game ----------

function act(action) {
  const before = state;
  state = play(state, action);
  if (state === before) return;
  if (action.type === 'setClock' && Math.floor(state.clocks[year] / 5) !== Math.floor(before.clocks[year] / 5)) sound.once('ratchet', { at: PLACES.clock, volume: 0.7, rate: 0.95 + Math.random() * 0.1 });
  if (state.mission !== before.mission) {
    for (const r of Object.values(rooms)) r.strike();
    const first = before.mission === 'clock';
    if (first) { sound.once('thunder', { volume: 0.6 }); sound.strikeFour(); }
    sound.ending(first ? 7.5 : 1.6);
    setTimeout(() => {
      stepBack();
      sound.say(first ? 'say_end1' : 'say_end2', first ? 1.4 : 2.6);
      ui.showEnd(before.mission, () => { sound.hush(); if (first && year === '1926') sound.once('drop', { at: PLACES.packet, volume: 0.9, delay: 0.5 }); });
    }, 1700);
  }
  show();
}

function show() {
  ui.render(state, year, other(), Boolean(rooms[other()]));
  for (const [y, r] of Object.entries(rooms)) { r.setClock(state.clocks[y]); r.show(state); }
  ui.near(player.close, player.close === 'clock' ? readTime(turning ?? state.clocks[year]) : null);
  if (markers.earth) markers.earth.textContent = names.earth[earthNow()];
}

function find(clue) {
  if (!state.found.includes(clue)) ui.say(`${text.found}: ${clues[clue].title}`);
  act({ type: 'find', clue });
}

function travel() {
  const next = other();
  if (!rooms[next] || picture.changing) return;
  picture.swap(rooms[next].scene, next === '1926');
  sound.once('change', { volume: 0.8 });
  year = next;
  renderer.toneMappingExposure = rooms[year].settings.exposure;
  player.setYear(year);
  if (player.close === 'window') lookOut(bed);
  show();
}

/** Opens a window. In 1926, or where nothing stands in the way, you lean out and look at the earth below. */
function lookOut(which) {
  bed = which;
  const z = WINDOWS[bed];
  const earth = SPOTS[bed];
  THINGS.earth.at.copy(earth);
  boxes.earth.set(earth.clone().subScalar(0.3), earth.clone().addScalar(0.3));
  const moved = Object.values(rooms).map((r) => r.open(bed, true));
  if (moved.some(Boolean)) sound.once('window_up', { at: PLACES.window[bed], volume: 0.7 });
  const tall = camera.aspect < 0.8;
  const tree = year === '2026' && bed === 'fire' && state.seed === 'fire';
  if (tree) player.stepTo('window', v(tall ? 1.75 : 2.05, 1.56, z + 0.12), v(TRUNK.x, 1.72, TRUNK.z + 0.1), tall ? 66 : 58, [], []);
  else player.stepTo('window', v(3.13, 1.5, z), v(earth.x - 0.1, earth.y, earth.z), tall ? 62 : 50, camera.position.x > 2.8 ? [] : [v(2.6, 1.5, z)], [v(2.6, 1.5, z)]);
  show();
  const lines = looks[year];
  if (year === '1926') { if (!state.seed || state.mission !== 'seed') ui.say(bed === 'desk' ? lines.windowDesk : lines.window, 6); }
  else ui.say(tree ? lines.windowTree : bed === 'desk' && state.seed === 'desk' ? lines.windowStick : bed === 'desk' ? lines.windowDesk : lines.window, 6);
}

const earthNow = () => (state.seed === bed ? (bed === 'desk' && state.mission === 'seed' ? 'digUp' : 'planted') : state.mission === 'seed' && state.seed === 'held' ? 'plant' : 'empty');

function dig() {
  const now = earthNow();
  if (now === 'plant') {
    act({ type: 'plant', bed });
    sound.once('soil', { volume: 0.9 });
    ui.say(bed === 'fire' ? text.planted : text.plantedCold, 7);
    if (bed === 'fire') {
      for (const r of Object.values(rooms)) r.strike();
      sound.once('thunder', { volume: 0.5, delay: 0.4 });
      sound.once('creak', { volume: 0.7, delay: 1.9 });
    }
  } else if (now === 'digUp') { act({ type: 'digUp' }); sound.once('dig', { volume: 0.9 }); ui.say(text.dugUp); }
  else ui.say(looks[1926][now === 'planted' ? 'planted' : 'earth']);
}

function climb() {
  const z = WINDOWS.fire;
  const tall = camera.aspect < 0.8;
  player.stepTo('tree', v(3.85, 3.1, -1.15), SPOTS.tin.clone().add(v(0.04, tall ? -0.02 : 0.02, 0)), tall ? 52 : 44, [v(2.6, 1.5, z), v(3.12, 1.55, z), v(3.45, 2.45, -1.22)]);
  sound.once('climb', { volume: 0.8, delay: 0.7 });
  show();
  ui.say(text.climbed, 6);
}

/** Opens a sheet of paper and reads it aloud. */
function read(clue, image, voice, { delay = 0.9, onClosed } = {}) {
  sound.once('paper', { volume: 0.7, delay: Math.max(0, delay - 0.9) });
  sound.say(voice, delay);
  ui.showPaper(clue, image, () => { sound.hush(); onClosed?.(); });
}

function use(name) {
  endIntro();
  if (name === 'clock') {
    // On a narrow screen, stand further back so the whole dial fits.
    const away = camera.aspect < 0.8 ? 1.0 : 0.72;
    player.stepTo('clock', v(DIAL.x + away, DIAL.y + 0.02, 0.04), DIAL, 42);
    show();
    if (state.mission === 'clock') ui.say(text.clockHelp);
  } else if (name === 'note') { find('note'); read('note', 'note', 'say_note'); }
  else if (name === 'ledger') { find('ledger'); read('ledger', 'ledger', 'say_ledger'); }
  else if (name === 'packet') { act({ type: 'takeSeed' }); read('seed', 'packet', 'say_seed'); }
  else if (name === 'window') lookOut('fire');
  else if (name === 'windowDesk') lookOut('desk');
  else if (name === 'earth') dig();
  else if (name === 'tree') climb();
  else if (name === 'tin') {
    sound.once('tin', { volume: 0.7 });
    read('lowerHalf', 'half', 'say_letter', { delay: 2.6, onClosed: () => { if (state.mission === 'seed') act({ type: 'openTin' }); } });
  }
  else if (name === 'emptyFrame') { act({ type: 'find', clue: name }); ui.say(clues[name].body, 7); }
  else if (name === 'photo') ui.showPhoto(() => act({ type: 'find', clue: 'photo' }), (turned) => { sound.once('card', { volume: 0.8 }); if (turned) sound.say('say_photo', 0.7); else sound.hush(); }, () => sound.hush());
  else {
    if (name === 'door' || name === 'desk') sound.once('locked', { at: PLACES[name === 'door' ? 'door' : 'chest'], volume: 0.9, rate: name === 'door' ? 1 : 1.18 });
    ui.say(looks[year][name], 6);
  }
}

function stepBack() {
  turning = null;
  player.stepBack();
  ui.near(null);
  setTimeout(() => {
    if (player.close) return;
    for (const w of Object.keys(WINDOWS)) {
      const moved = Object.values(rooms).map((r) => r.open(w, false));
      if (moved.some(Boolean)) sound.once('window_down', { at: PLACES.window[w], volume: 0.7 });
    }
  }, player.close === 'tree' ? 6500 : 2600);
}

// ---------- taps ----------

const ray = new THREE.Raycaster();
const spot = new THREE.Vector2();
const hit = v(0, 0, 0);
function aim(e) {
  const r = canvas.getBoundingClientRect();
  spot.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
  ray.setFromCamera(spot, camera);
  return ray.ray;
}

function tap(e) {
  if (!playing || player.close === 'clock' || player.gliding) return;
  const line = aim(e);
  let best = null;
  let least = Infinity;
  for (const [name, box] of Object.entries(boxes)) {
    if (!usable(name) || !line.intersectBox(box, hit)) continue;
    const d = hit.distanceTo(line.origin);
    if (d < least) { least = d; best = name; }
  }
  if (best) { use(best); return; }
  if (player.close) return;
  const floor = line.intersectPlane(new THREE.Plane(v(0, 1, 0), 0), hit);
  if (floor) player.walkTo(hit.x, hit.z);
}

/** While standing at the clock, a drag turns the long hand. */
function dragHand(e, first) {
  if (player.close !== 'clock' || state.mission !== 'clock' || picture.changing) return false;
  if (!aim(e).intersectPlane(new THREE.Plane(v(1, 0, 0), -DIAL.x), hit)) return false;
  const angle = Math.atan2(-(hit.z - DIAL.z), hit.y - DIAL.y);
  if (first) turning = state.clocks[year];
  turning = turnMinuteHand(turning, angle);
  act({ type: 'setClock', year, minutes: turning });
  return true;
}
function dropHand() { turning = null; act({ type: 'releaseClock' }); }

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('dialog') || !player?.close) return;
  if (e.key === 'Escape') { stepBack(); return; }
  if (player.close !== 'clock') return;
  const step = { ArrowRight: 1, ArrowUp: 5, ArrowLeft: -1, ArrowDown: -5 }[e.key];
  if (!step) return;
  e.preventDefault();
  act({ type: 'setClock', year, minutes: state.clocks[year] + step });
  clearTimeout(settle);
  settle = setTimeout(() => act({ type: 'releaseClock' }), 900);
});
let settle;
window.addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) switchSound(); });

// ---------- markers ----------

const markers = {};                                // their words
const buttons = {};
function makeMarkers() {
  const root = document.querySelector('#things');
  for (const name of Object.keys(THINGS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'thing';
    const label = document.createElement('span');
    label.textContent = typeof names[name] === 'string' ? names[name] : '';
    b.append(label);
    b.addEventListener('click', () => use(name));
    root.append(b);
    markers[name] = label;
    buttons[name] = b;
  }
}
const p = v(0, 0, 0);
function placeMarkers(w, h) {
  for (const [name, b] of Object.entries(buttons)) {
    const t = THINGS[name];
    const d = p.copy(t.at).distanceTo(camera.position);
    p.project(camera);
    const on = playing && !picture.changing && usable(name) && d < 3.4 && p.z < 1 && Math.abs(p.x) < 0.96 && Math.abs(p.y) < 0.94;
    b.classList.toggle('on', on);
    if (on) b.style.transform = `translate(${((p.x + 1) / 2) * w - 23}px, ${((1 - p.y) / 2) * h - 23}px)`;
  }
}

// ---------- drawing ----------

const sharpest = Math.min(window.devicePixelRatio, phone ? 1.5 : 2);
let sharp = sharpest;
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(sharp);
  renderer.setSize(w, h, false);
  picture.resize(w, h);
  for (const r of Object.values(rooms)) r.sharpen(sharp / sharpest);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

/** Lowers the resolution on slower machines so that movement stays smooth. */
let slow = 0;
function pace(dt) {
  slow = slow * 0.95 + dt * 0.05;
  if (slow > 1 / 38 && sharp > 0.8 && !document.hidden) { sharp = Math.max(0.8, sharp * 0.85); slow = 1 / 60; resize(); }
}

let last = 0;
let steady = false;                                // tests switch this on to stop the resolution from changing
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  time.value += dt;
  if (!steady) pace(dt);
  player.update(dt);
  rooms[year].update(dt);
  rooms[year].lookOutside();
  sound.update(dt, camera, { year, ...rooms[year].openWindow(), out: THREE.MathUtils.smoothstep(camera.position.x, 2.6, 3.05), woken: state.finished.includes('clock'), elm: year === '2026' && state.seed === 'fire', walking: playing && !player.close && !player.gliding });
  picture.render(dt);
  placeMarkers(window.innerWidth, window.innerHeight);
}

if (renderer) boot();

if (import.meta.env.DEV) {
  window.game = { get state() { return state; }, get year() { return year; }, get player() { return player; }, get camera() { return camera; }, get rooms() { return rooms; }, get picture() { return picture; }, renderer, sound, travel, act, use, start, v, hold: (s) => { steady = true; sharp = s; resize(); } };
}
