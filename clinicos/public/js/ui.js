import { h, icon } from './dom.js';
import { go } from './router.js';
import { state } from './state.js';

let nextId = 0;
export const uid = (prefix) => `${prefix}-${++nextId}`;

/** A labelled control with a slot for its error. `control` is any element with a name. */
export function field(label, control, { optional = false, hint, span = false } = {}) {
  control.id ||= uid('f');
  const error = h('p', { class: 'field-error', id: `${control.id}-error`, hidden: true });
  const box = control.type === 'password' ? withShow(control) : control;
  return h('div', { class: `field${span ? ' span-2' : ''}` },
    h('label', { for: control.id }, label, optional && h('span', { class: 'optional' }, ' (optional)')),
    box, hint && h('p', { class: 'small muted' }, hint), error);
}
/** Lets someone check what they typed. Hidden again on submit, so browsers still treat it as a password. */
function withShow(control) {
  const show = (on) => {
    control.type = on ? 'text' : 'password';
    button.textContent = on ? 'Hide' : 'Show';
    button.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
  };
  const button = h('button', { class: 'btn btn-quiet', type: 'button', 'aria-label': 'Show password', onClick: () => {
    show(control.type === 'password');
    control.form?.addEventListener('submit', () => show(false), { once: true, capture: true });
  } }, 'Show');
  return h('div', { class: 'password' }, control, button);
}
export const input = (name, props = {}) => h('input', { class: 'input', type: 'text', name, autocomplete: 'off', ...props });
export const textarea = (name, props = {}) => h('textarea', { class: 'input', name, ...props });
export const select = (name, options, props = {}) =>
  h('select', { class: 'input', name, ...props }, options.map(([value, text]) => h('option', { value }, text)));

const isOwner = () => state.session?.user.role === 'owner';
/** What to do about a limit of the plan: owners can change it, everyone else has to ask them. */
export const planAdvice = () => (isOwner()
  ? h('a', { href: '/settings/plan', onClick: () => document.querySelectorAll('dialog').forEach((d) => d.close()) }, 'See plans')
  : 'Ask your clinic’s owner to change the plan.');

/** Puts server field errors beside their inputs; anything unplaced goes in the form's notice. */
export function showErrors(form, error) {
  clearErrors(form);
  const unplaced = [];
  let first;
  for (const [name, message] of Object.entries(error?.fields ?? {})) {
    const control = form.querySelector(`[name="${CSS.escape(name)}"]`) ?? form.querySelector(`[name="${CSS.escape(name.split('.').pop())}"]`);
    const slot = control?.id && form.querySelector(`#${CSS.escape(control.id)}-error`);
    if (!slot) { unplaced.push(message); continue; }
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', slot.id);
    slot.textContent = message;
    slot.hidden = false;
    // Being corrected: stop complaining until the next submit.
    control.addEventListener('input', () => { control.removeAttribute('aria-invalid'); control.removeAttribute('aria-describedby'); slot.hidden = true; }, { once: true });
    first ??= control;
  }
  const notice = form.querySelector('[data-notice]');
  if (notice && (unplaced.length || !first)) {
    notice.textContent = unplaced[0] ?? error?.message ?? 'Something went wrong. Try again.';
    if (error?.code === 'plan_limit') notice.append(' ', planAdvice());
    notice.hidden = false;
  }
  first?.focus();
}
export function clearErrors(form) {
  form.querySelectorAll('[aria-invalid]').forEach((el) => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); });
  form.querySelectorAll('.field-error, [data-notice]').forEach((el) => { el.hidden = true; el.textContent = ''; });
}
export const notice = () => h('p', { class: 'notice', role: 'alert', 'data-notice': '', hidden: true });

/** Disables the button while work runs, so a double click cannot submit twice. */
export async function busy(button, work) {
  if (button?.disabled) return undefined;
  if (button) button.disabled = true;
  try { return await work(); } finally { if (button) button.disabled = false; }
}

/** Modal form on the native dialog element, which brings focus trapping and Escape. */
export function openForm({ title, body, submit, onSubmit, danger = false, wide = false }) {
  const button = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit' }, submit);
  const titleId = uid('dialog');
  const form = h('form', { novalidate: true },
    h('header', { class: 'dialog-head' }, h('h2', { id: titleId }, title),
      h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Close', onClick: () => dialog.close() }, icon('close'))),
    h('div', { class: 'dialog-body' }, notice(), body),
    h('footer', { class: 'dialog-foot' }, h('button', { class: 'btn', type: 'button', onClick: () => dialog.close() }, 'Cancel'), button));
  const dialog = h('dialog', { class: wide ? 'wide' : '', 'aria-labelledby': titleId }, form);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(button, async () => {
      try {
        if ((await onSubmit(form)) !== false) dialog.close();
      } catch (error) { showErrors(form, error); }
    });
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector('[autofocus]')?.focus();
  return dialog;
}
export const confirm = ({ title, text, action, onConfirm, danger = true }) =>
  openForm({ title, body: h('p', null, text), submit: action, danger, onSubmit: onConfirm });

export function toast(message, { error = false } = {}) {
  let region = document.querySelector('.toasts');
  if (!region) document.body.append((region = h('div', { class: 'toasts', role: 'status', popover: 'manual' })));
  // The top layer keeps messages above an open dialog.
  if (region.matches(':popover-open')) region.hidePopover();
  region.showPopover();
  const item = h('p', { class: `toast${error ? ' toast-error' : ''}` }, message);
  region.append(item);
  setTimeout(() => { item.remove(); if (!region.children.length) region.hidePopover(); }, error ? 7000 : 4000);
}
export function report(error) {
  if (error.status === 401 || error.code === 'two_factor_required') return;
  if (error.code !== 'plan_limit') toast(error.message, { error: true });
  else if (isOwner()) openForm({ title: 'Your plan is at its limit', body: h('p', null, error.message), submit: 'See plans', onSubmit: () => go('/settings/plan') });
  else toast(`${error.message} ${planAdvice()}`, { error: true });
}

/** Opens a menu under its button. Items: { label, onSelect, danger }. */
export function openMenu(anchor, items) {
  const menu = h('div', { class: 'menu', role: 'menu', popover: 'auto' }, items.map((item) =>
    h('button', { type: 'button', role: 'menuitem', class: item.danger ? 'danger' : '', onClick: () => { menu.hidePopover(); item.onSelect(); } }, item.label)));
  menu.addEventListener('keydown', (event) => {
    const options = [...menu.children];
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    options[(options.indexOf(document.activeElement) + step + options.length) % options.length].focus();
  });
  menu.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    if (menu.contains(document.activeElement)) anchor.focus();
    menu.remove();
  });
  document.body.append(menu);
  menu.showPopover();
  const box = anchor.getBoundingClientRect();
  const top = box.bottom + 4 + menu.offsetHeight > innerHeight ? box.top - menu.offsetHeight - 4 : box.bottom + 4;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, Math.min(box.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
  menu.firstElementChild.focus();
}

/** A row of mutually exclusive filters. */
export function segmented(label, options, value, onChange) {
  const name = uid('seg');
  return h('fieldset', { class: 'segmented' }, h('legend', { class: 'sr-only' }, label), options.map(([key, text]) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name, value: key, checked: key === value, onChange: () => onChange(key) }), h('span', null, text))));
}
export const pill = (status, text) => h('span', { class: 'pill', data: { status } }, text);
export const empty = (title, text, action) => h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), text && h('p', { class: 'muted' }, text), action);

/**
 * A table that turns into a list on a phone, where columns do not fit.
 * Columns: { label, right, num, quiet, phone }. `quiet` keeps the heading for screen readers only.
 * `phone` says where a cell goes there: 'title' and 'aside' share the first line, 'wide' has a line
 * to itself, 'plain' drops the label, 'skip' drops the cell. Otherwise it is shown after its label.
 * Rows: { cells, open, ... }, with `open` the page a click leads to. A column or cell may be false.
 */
export function dataTable(columns, rows, className = '') {
  const shown = columns.map((column, i) => [column, i]).filter(([column]) => column);
  const looks = (c) => [c.num && 'num', c.right && 'right', c.nowrap && 'nowrap', c.className].filter(Boolean).join(' ') || null;
  const cell = (c, content) => h('td', { role: 'cell', class: looks(c), data: { label: c.label, ...(c.phone && { phone: c.phone }), ...([null, undefined, false, '', '–'].includes(content) && { empty: '' }) } }, content);
  // The roles are spelled out because browsers forget them once the phone layout changes `display`.
  return h('div', { class: 'table-wrap' }, h('table', { class: `data ${className}`, role: 'table' },
    h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, shown.map(([c]) => h('th', { scope: 'col', role: 'columnheader', class: c.right ? 'right' : null }, c.quiet ? h('span', { class: 'sr-only' }, c.label) : c.label)))),
    h('tbody', { role: 'rowgroup' }, rows.map(({ cells, open, ...props }) => h('tr', { role: 'row', ...props, ...(open && { class: 'row-link', onClick: (event) => { if (!event.target.closest('a, button')) go(open); } }) },
      shown.map(([c, i]) => cell(c, cells[i])))))));
}

/** A link to a printable document, in its own tab. */
export const printLink = (document_, id, label) => h('a', { class: 'btn', href: `/print/${document_}/${id}`, target: '_blank', rel: 'noopener' }, icon('print'), label);
