// Everything on top of the picture: the goal, the journal, close-ups and short lines of text.

import '@fontsource/im-fell-dw-pica/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import './style.css';
import { clues, missions, text } from '../core/story.js';

/** Builds an element: el('p.hint', { hidden: true }, 'words', child). */
function el(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const node = document.createElement(name);
  if (classes.length) node.className = classes.join(' ');
  Object.assign(node, props);
  node.append(...children);
  return node;
}

export function makeUI(root, { onBegin, onTravel, onHint, onStepBack }) {
  const picture = (name) => `${import.meta.env.BASE_URL}${name}.webp`;
  const touch = window.matchMedia('(pointer: coarse)').matches;

  // ---------- the cover ----------
  const begin = el('button.main', { type: 'button', disabled: true, onclick: () => onBegin() }, text.loading);
  const cover = el('main.cover', {},
    el('h1', {}, text.title), el('h2', {}, text.chapter),
    ...text.intro.map((line) => el('p', {}, line)),
    el('p.how', {}, touch ? text.controls.touch : text.controls.mouse), begin);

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
  const hud = el('div.hud', { hidden: true }, goal, el('div.tools', {}, hint, book), el('div.year', {}, back, time, travel));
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

  return {
    say,
    ready() { begin.disabled = false; begin.textContent = text.begin; },
    failed(words, retry) {
      begin.disabled = !retry;
      begin.textContent = text.retry;
      begin.hidden = !retry;
      begin.onclick = retry;
      cover.insertBefore(el('p', { role: 'alert' }, words), begin);
    },
    start() { cover.classList.add('gone'); cover.inert = true; hud.hidden = false; },
    showNote() {
      open('close-up', el('img', { src: picture('note'), alt: '' }), el('div', {}, el('h2', {}, clues.note.title), el('p.words', {}, clues.note.body), el('div.row', {}, closer())));
    },
    showPhoto(onTurned) {
      const card = el('div.card', {}, el('div', {}, el('img', { src: picture('photo'), alt: '' }), el('img', { src: picture('photo_back'), alt: '' })));
      const words = el('p.words', { ariaLive: 'polite' }, clues.photo.front);
      const turn = el('button.main', { type: 'button', onclick: () => {
        const turned = card.classList.toggle('turned');
        words.textContent = turned ? clues.photo.body : clues.photo.front;
        if (turned) onTurned();
      } }, text.turnOver);
      open('close-up', card, el('div', {}, words, el('div.row', {}, turn, closer())));
    },
    showEnd(id) {
      open('end', el('h2', {}, text.finished), el('p', {}, missions[id].done), el('p', {}, text.next), el('div.row', {}, closer(text.keepExploring)));
    },
    atClock(words) {
      time.hidden = !words;
      back.hidden = !words;
      travel.hidden = Boolean(words) && window.innerWidth < 520;
      if (words) time.textContent = words;
    },
    render(next, year, other, otherReady) {
      state = next;
      const m = missions[state.mission];
      goalTitle.textContent = `${m.number}. ${m.title}`;
      goalText.textContent = m.goal;
      const given = m.hints[Math.min(state.hints, m.hints.length) - 1];
      hintText.hidden = !given;
      if (given && hintText.textContent !== given) hintText.textContent = given;
      hint.hidden = state.hints >= m.hints.length;
      travel.textContent = otherReady ? text.travel[other] : text.waiting[other];
      travel.disabled = !otherReady;
      document.body.classList.toggle('y2026', year === '2026');
    },
  };
}
