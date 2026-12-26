import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { busy, clearErrors, field, input, notice, openForm, showErrors, toast } from '../ui.js';

/** A signed-out form. `send` returns what the server said; `next` takes it from there. */
export function sessionForm(submit, send, next, ...content) {
  const button = h('button', { class: 'btn btn-primary', type: 'submit' }, submit);
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: (event) => {
    event.preventDefault();
    clearErrors(form);
    busy(button, async () => {
      let result;
      try { result = await send(form.elements); } catch (error) { showErrors(form, error); return; }
      next(result);
    });
  } }, notice(), content, button);
  return form;
}

/** Shows the code step in `slot` when the account has one; otherwise continues straight away. */
export function afterPassword(slot, result, onSession, startOver) {
  if (!result.needs_code) { onSession(result); return; }
  const code = input('code', { inputmode: 'text', autocomplete: 'one-time-code', maxlength: 30 });
  const form = sessionForm('Continue', async (f) => {
    try { return await api.post('/auth/code', { ticket: result.ticket, code: f.code.value }); } catch (error) {
      if (error.status === 410) { toast(error.message, { error: true }); startOver(); }
      throw error;
    }
  }, onSession, field('Code from your authenticator app', code, { hint: 'Lost your phone? Enter a recovery code, or ask your clinic’s owner to clear two-factor sign-in.' }));
  replace(slot, form);
  code.focus();
}

/** Email and password, then a code if needed. With `email`, only that person can continue. */
export function signInForm({ email, onSession }) {
  const slot = h('div');
  const start = () => {
    const form = sessionForm(email ? 'Unlock' : 'Sign in', (f) => api.post('/auth/login', { email: f.email.value, password: f.password.value }),
      (result) => afterPassword(slot, result, onSession, start),
      field('Email', input('email', { type: 'email', autocomplete: 'username', value: email, readonly: Boolean(email) })),
      field('Password', input('password', { type: 'password', autocomplete: 'current-password' })));
    replace(slot, form);
    form.elements[email ? 'password' : 'email'].focus();
  };
  start();
  return { el: slot, focus: () => slot.querySelector(email ? '[name=password]' : '[name=email]')?.focus() };
}

/* ---------- two-factor set-up ---------- */
/** Password, QR code, first code, recovery codes. Calls onDone once the codes are acknowledged. */
export function twoFactorSetup(onDone) {
  const slot = h('div', { class: 'stack' });
  const showCodes = (codes) => {
    const text = codes.join('\n');
    const copy = async () => {
      try { await navigator.clipboard.writeText(text); toast('Recovery codes copied.'); } catch { toast('Copying is blocked here. Write the codes down.', { error: true }); }
    };
    replace(slot, h('p', null, h('strong', null, 'Two-factor sign-in is on.'), ' Keep these recovery codes somewhere safe, away from this device. Each one works once if you lose your phone, and they are not shown again.'),
      h('ul', { class: 'codes num' }, codes.map((c) => h('li', null, c))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onClick: copy }, 'Copy codes'), h('button', { class: 'btn btn-primary', type: 'button', onClick: onDone }, 'I have saved these')));
    slot.querySelector('button').focus();
  };
  const showQr = ({ secret, qr }) => {
    const form = sessionForm('Turn on', (f) => api.post('/auth/two-factor/confirm', { code: f.code.value }), (r) => showCodes(r.recovery_codes),
      h('p', null, 'Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.'),
      h('img', { class: 'qr', src: qr, alt: 'QR code for your authenticator app', width: 200, height: 200 }),
      h('p', { class: 'small' }, 'Cannot scan it? Enter this key by hand: ', h('code', { class: 'secret' }, secret.match(/.{4}/g).join(' '))),
      field('Code the app shows', input('code', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7 })));
    replace(slot, form);
    form.elements.code.focus();
  };
  replace(slot, sessionForm('Continue', (f) => api.post('/auth/two-factor/start', { password: f.password.value }), showQr,
    h('p', null, 'You will enter a code from your phone each time you sign in, so a stolen password is not enough.'),
    field('Your password', input('password', { type: 'password', autocomplete: 'current-password' }))));
  return slot;
}

export function openTwoFactor(isOn, onChanged) {
  if (isOn) {
    openForm({
      title: 'Turn off two-factor sign-in?', submit: 'Turn off', danger: true,
      body: h('div', { class: 'stack' }, h('p', null, 'Your password alone will be enough to sign in. Your recovery codes stop working.'), field('Your password', input('password', { type: 'password', autocomplete: 'current-password' }))),
      async onSubmit(form) {
        await api.post('/auth/two-factor/stop', { password: form.elements.password.value });
        toast('Two-factor sign-in is off.');
        onChanged();
      },
    });
    return;
  }
  const dialog = h('dialog', { 'aria-label': 'Two-factor sign-in' }, h('header', { class: 'dialog-head' }, h('h2', null, 'Two-factor sign-in')),
    h('div', { class: 'dialog-body' }, twoFactorSetup(() => { dialog.close(); onChanged(); }),
      h('button', { class: 'btn btn-quiet leave', type: 'button', onClick: () => dialog.close() }, 'Not now')));
  // Once codes are on screen, only the acknowledgement closes this.
  dialog.addEventListener('cancel', (event) => { if (dialog.querySelector('.codes')) event.preventDefault(); });
  new MutationObserver(() => { if (dialog.querySelector('.codes')) dialog.querySelector('.leave')?.remove(); }).observe(dialog, { childList: true, subtree: true });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector('[name=password]').focus();
}
