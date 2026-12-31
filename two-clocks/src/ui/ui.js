// Everything on top of the picture: the goal, the journal, close-ups and short lines of text.

import '@fontsource/im-fell-dw-pica/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import './style.css';
import { guide } from '../core/game.js';
import { clues, missionOrder, missions, text } from '../core/story.js';

/** Builds an element: el('p.hint', { hidden: true }, 'words', child). */
function el(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const node = document.createElement(name);
  if (classes.length) node.className = classes.join(' ');
  Object.assign(node, props);
  node.append(...children);
  return node;
}

export function makeUI(root, { onBegin, onTravel, onHint, onStepBack, onSound }) {
  const picture = (name) => `${import.meta.env.BASE_URL}${name}.webp`;
  const touch = window.matchMedia('(pointer: coarse)').matches;

  // The sound button stands on the cover and beside the journal.
  const sounds = [0, 1].map(() => el('button.sound', { type: 'button', onclick: () => onSound() }));

  // ---------- the cover ----------
  const begin = el('button.main', { type: 'button', disabled: true, onclick: () => onBegin() }, text.loading);
  const cover = el('main.cover', {},
    el('h1', {}, text.title), el('h2', {}, text.chapter),
    ...text.intro.map((line) => el('p', {}, line)),
    el('p.how', {}, touch ? text.controls.touch : text.controls.mouse), el('div.start', {}, begin, sounds[0]));

  // ---------- while playing ----------
  const goalTitle = el('h2');
  const goalText = el('p');
  const hintText = el('p.hint', { hidden: true });
  const goal = el('section.goal', { ariaLive: 'polite' }, goalTitle, goalText, hintText);
  const hint = el('button', { type: 'button', onclick: () => onHint() }, text.hint);
  const book = el('button', { type: 'button', onclick: () => openJournal() }, text.journal);
  const travel = el('button', { type: 'button', onclick: () => onTravel() });
  const time = el('output.time', { hidden: true });
  const back = el('button', { type: 'button', hidden: true, onclick: () => onStepBack() }, text.stepBack);
  const hud = el('div.hud', { hidden: true }, goal, el('div.tools', {}, hint, book, sounds[1]), el('div.year', {}, back, time, travel));
  const line = el('p.say', { role: 'status' });
  root.append(hud, line, cover);

  let state = null;
  let quiet;
  function say(words, seconds = 5) {
    clearTimeout(quiet);
    line.textContent = words;
    line.classList.add('on');
    quiet = setTimeout(() => line.classList.remove('on'), seconds * 1000);
  }

  function open(kind, ...content) {
    line.classList.remove('on');
    const box = el(`dialog.${kind}`, {}, ...content);
    box.addEventListener('close', () => box.remove());
    box.addEventListener('click', (e) => { if (e.target === box) box.close(); });     // a tap beside it closes it
    root.append(box);
    box.showModal();
    return box;
  }
  const closer = (label = text.close) => el('button', { type: 'button', onclick: (e) => e.target.closest('dialog').close() }, label);

  function openJournal() {
    const items = state.found.map((id) => el('li', {}, el('small', {}, clues[id].year), el('h3', {}, clues[id].title), el('p.words', {}, clues[id].body)));
    open('journal', el('h2', {}, text.journal), items.length ? el('ul', {}, ...items) : el('p', {}, text.journalEmpty), el('div.row', {}, closer()));
  }

  let arrived = 0;                                // how much of the other year is here, from 0 to 1
  const waiting = (year) => `${text.waiting[year]}: ${Math.floor(arrived * 100)}%`;

  return {
    say,
    /** Before the start this is the first year, afterwards the other one. */
    loading(share, year) {
      arrived = share;
      if (!year) begin.textContent = `${text.loading}: ${Math.floor(share * 100)}%`;
      else if (travel.disabled) travel.textContent = waiting(year);
    },
    ready() { begin.disabled = false; begin.textContent = text.begin; },
    failed(words, retry) {
      begin.disabled = !retry;
      begin.textContent = text.retry;
      begin.hidden = !retry;
      begin.onclick = retry;
      begin.parentElement.before(el('p', { role: 'alert' }, words));
    },
    /** The graphics card gave up in the middle of the game. */
    lost(words, retry) { open('end', el('p', { role: 'alert' }, words), el('div.row', {}, el('button.main', { type: 'button', onclick: retry }, text.retry))); },
    sound(on) { for (const b of sounds) { b.textContent = text.sound[on]; b.ariaPressed = String(on); } },
    /** Clears the line of text at the bottom. */
    unsay() { line.classList.remove('on'); },
    start() { cover.classList.add('gone'); cover.inert = true; hud.hidden = false; },
    /** A sheet of paper beside its words. */
    showPaper(clue, image, onClosed) {
      const box = open('close-up', el('img', { src: picture(image), alt: '' }), el('div', {}, el('h2', {}, clues[clue].title), el('p.words', {}, clues[clue].body), el('div.row', {}, closer())));
      if (onClosed) box.addEventListener('close', onClosed);
    },
    showPhoto(onTurned, onFlip, onClosed) {
      const card = el('div.card', {}, el('div', {}, el('img', { src: picture('photo'), alt: '' }), el('img', { src: picture('photo_back'), alt: '' })));
      const words = el('p.words', { ariaLive: 'polite' }, clues.photo.front);
      const turn = el('button.main', { type: 'button', onclick: () => {
        const turned = card.classList.toggle('turned');
        words.textContent = turned ? clues.photo.body : clues.photo.front;
        onFlip(turned);
        if (turned) onTurned();
      } }, text.turnOver);
      open('close-up', card, el('div', {}, words, el('div.row', {}, turn, closer()))).addEventListener('close', onClosed);
    },
    showEnd(id, onClosed) {
      const next = missions[missionOrder[missionOrder.indexOf(id) + 1]];
      open('end', el('h2', {}, text.finished), el('p', {}, missions[id].done), el('p', {}, next.soon ? text.next : `${next.number}. ${next.title}`), el('div.row', {}, closer(next.soon ? text.keepExploring : text.nextMission))).addEventListener('close', onClosed);
    },
    /** The row of buttons while standing close to something. `clock` is the time to show. */
    near(what, clock) {
      time.hidden = !clock;
      back.hidden = !what;
      travel.hidden = what === 'tree' || (Boolean(clock) && window.innerWidth < 520);
      if (clock) time.textContent = clock;
    },
    render(next, year, other, otherReady) {
      state = next;
      const m = missions[state.mission];
      goalTitle.textContent = `${m.number}. ${m.title}`;
      const { goal: wanted, hints } = guide(state);
      if (goalText.textContent !== wanted) goalText.textContent = wanted;
      const given = hints[Math.min(state.hints, hints.length) - 1];
      hintText.hidden = !given;
      if (given && hintText.textContent !== given) hintText.textContent = given;
      hint.hidden = state.hints >= hints.length;
      travel.textContent = otherReady ? text.travel[other] : waiting(other);
      travel.disabled = !otherReady;
      document.body.classList.toggle('y2026', year === '2026');
    },
  };
}
