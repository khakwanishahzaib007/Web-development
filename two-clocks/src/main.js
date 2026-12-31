import * as THREE from 'three';
import { newGame, play, readTime, turnMinuteHand } from './core/game.js';
import { YEARS, clues, looks, names, text } from './core/story.js';
import { makeUI } from './ui/ui.js';
import { time } from './world/effects.js';
import { makePicture } from './world/picture.js';
import { makePlayer } from './world/player.js';
import { DIAL, loadRoom } from './world/room.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);

// Things you can use: where the marker sits, the space that reacts to a tap, and what it does.
const THINGS = {
  clock: { at: v(-2.4, 1.5, 0), from: v(-2.8, 0, -0.34), to: v(-2.36, 2.2, 0.34), years: YEARS },
  note: { at: v(2.13, 1.0, 1.25), from: v(2.03, 0.94, 1.14), to: v(2.24, 1.02, 1.36), years: ['1926'] },
  emptyFrame: { at: v(2.42, 1.08, 1.05), from: v(2.32, 0.95, 0.93), to: v(2.52, 1.24, 1.17), years: ['1926'] },
  photo: { at: v(2.42, 1.08, 0.93), from: v(2.32, 0.95, 0.81), to: v(2.52, 1.24, 1.05), years: ['2026'] },
  door: { at: v(-0.78, 1.1, 3.16), from: v(-1.65, 0, 3.1), to: v(-0.72, 2.12, 3.3), years: YEARS },
  window: { at: v(2.84, 1.9, -1.35), from: v(2.72, 0.96, -1.93), to: v(2.96, 2.78, -0.77), years: YEARS },
  desk: { at: v(1.92, 0.8, -2.58), from: v(1.3, 0, -3.2), to: v(2.54, 1.2, -2.58), years: YEARS },
};
const boxes = Object.fromEntries(Object.entries(THINGS).map(([k, t]) => [k, new THREE.Box3(t.from, t.to)]));

const canvas = document.querySelector('#view');
const phone = window.matchMedia('(pointer: coarse)').matches;
const rooms = {};
let state = newGame();
let year = '1926';
let playing = false;
let turning = null;                                // the minutes shown while a hand is being dragged

const ui = makeUI(document.querySelector('#ui'), { onBegin: start, onTravel: travel, onHint: () => act({ type: 'hint' }), onStepBack: stepBack });
const other = () => YEARS.find((y) => y !== year);

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
} catch {
  ui.failed(text.noGraphics);
}

let camera;
let player;
let picture;

async function boot() {
  camera = new THREE.PerspectiveCamera(55, 1, 0.04, 40);
  player = makePlayer(camera, canvas, { onTap: tap, onDrag: dragHand, onDrop: dropHand });
  try {
    rooms[1926] = await loadRoom('1926', renderer, { light: phone });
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
  loadOther();
}

async function loadOther() {
  try {
    rooms[2026] = await loadRoom('2026', renderer, { light: phone });
    rooms[2026].setClock(state.clocks[2026]);
    rooms[2026].sharpen(sharp / sharpest);
    show();
  } catch (error) {
    console.error(error);
    ui.say(text.failed, 8);
    setTimeout(loadOther, 8000);
  }
}

function start() { playing = true; ui.start(); show(); }

// ---------- the game ----------

function act(action) {
  const before = state;
  state = play(state, action);
  if (state === before) return;
  if (state.mission !== before.mission) {
    for (const r of Object.values(rooms)) r.strike();
    setTimeout(() => { stepBack(); ui.showEnd(before.mission); }, 1700);
  }
  show();
}

function show() {
  ui.render(state, year, other(), Boolean(rooms[other()]));
  for (const [y, r] of Object.entries(rooms)) r.setClock(state.clocks[y]);
  ui.atClock(player.close === 'clock' ? readTime(turning ?? state.clocks[year]) : null);
}

function find(clue) {
  if (!state.found.includes(clue)) ui.say(`${text.found}: ${clues[clue].title}`);
  act({ type: 'find', clue });
}

function travel() {
  const next = other();
  if (!rooms[next] || picture.changing) return;
  picture.swap(rooms[next].scene, next === '1926');
  year = next;
  renderer.toneMappingExposure = rooms[year].settings.exposure;
  player.setYear(year);
  show();
}

function use(name) {
  if (name === 'clock') {
    // On a narrow screen, stand further back so the whole dial fits.
    const away = camera.aspect < 0.8 ? 1.0 : 0.72;
    player.stepTo('clock', v(DIAL.x + away, DIAL.y + 0.02, 0.04), DIAL, 42);
    show();
    if (state.mission === 'clock') ui.say(text.clockHelp);
  } else if (name === 'note') { find('note'); ui.showNote(); }
  else if (name === 'emptyFrame') { act({ type: 'find', clue: name }); ui.say(clues[name].body, 7); }
  else if (name === 'photo') ui.showPhoto(() => act({ type: 'find', clue: 'photo' }));
  else ui.say(looks[year][name], 6);
}

function stepBack() { turning = null; player.stepBack(); ui.atClock(null); }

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
  if (!playing || player.close) return;
  const line = aim(e);
  let best = null;
  let least = Infinity;
  for (const [name, box] of Object.entries(boxes)) {
    if (!THINGS[name].years.includes(year) || !line.intersectBox(box, hit)) continue;
    const d = hit.distanceTo(line.origin);
    if (d < least) { least = d; best = name; }
  }
  if (best) { use(best); return; }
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
  if (e.target.closest?.('dialog') || player?.close !== 'clock') return;
  if (e.key === 'Escape') { stepBack(); return; }
  const step = { ArrowRight: 1, ArrowUp: 5, ArrowLeft: -1, ArrowDown: -5 }[e.key];
  if (!step) return;
  e.preventDefault();
  act({ type: 'setClock', year, minutes: state.clocks[year] + step });
  clearTimeout(settle);
  settle = setTimeout(() => act({ type: 'releaseClock' }), 900);
});
let settle;

// ---------- markers ----------

const markers = {};
function makeMarkers() {
  const root = document.querySelector('#things');
  for (const name of Object.keys(THINGS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'thing';
    const label = document.createElement('span');
    label.textContent = names[name];
    b.append(label);
    b.addEventListener('click', () => use(name));
    root.append(b);
    markers[name] = b;
  }
}
const p = v(0, 0, 0);
function placeMarkers(w, h) {
  for (const [name, b] of Object.entries(markers)) {
    const t = THINGS[name];
    const d = p.copy(t.at).distanceTo(camera.position);
    p.project(camera);
    const on = playing && !player.close && !picture.changing && t.years.includes(year) && d < 3.4 && p.z < 1 && Math.abs(p.x) < 0.96 && Math.abs(p.y) < 0.94;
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
  picture.render(dt);
  placeMarkers(window.innerWidth, window.innerHeight);
}

if (renderer) boot();

if (import.meta.env.DEV) {
  window.game = { get state() { return state; }, get year() { return year; }, get player() { return player; }, get camera() { return camera; }, get rooms() { return rooms; }, get picture() { return picture; }, renderer, travel, use, start, v, hold: (s) => { steady = true; sharp = s; resize(); } };
}
