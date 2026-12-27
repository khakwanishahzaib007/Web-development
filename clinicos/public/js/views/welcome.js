import { api } from '../api.js';
import { forgetDirectory } from '../components/appointment-forms.js';
import { practiceFields, profileFields, serviceFields, showLink } from '../components/setup-fields.js';
import { h, icon, replace } from '../dom.js';
import { go } from '../router.js';
import { clinic, me, state } from '../state.js';
import { busy, clearErrors, field, input, notice, report, segmented, showErrors, toast } from '../ui.js';

const STEPS = [
  { id: 'profile', title: 'Clinic profile and currency', text: 'Printed on invoices and prescriptions, and shown on your booking page.' },
  { id: 'doctor', title: 'Add your first doctor', text: 'Patients are booked during their working hours.' },
  { id: 'service', title: 'Add your first service', text: 'What you offer, how long it takes and what it costs. You can add more later.' },
  { id: 'share', title: 'Share your booking link', text: 'Patients choose a doctor, a day and a time themselves. No account needed.' },
];
const progress = ({ done, total }, label = '') => h('div', { class: 'progress' }, h('p', { class: 'num', role: 'status' }, h('strong', null, `${label}${done} of ${total} done`)),
  h('div', { class: 'meter', 'aria-hidden': 'true' }, h('div', { style: { width: `${(done / total) * 100}%` } })));

/** The guided set-up. Its step is in the address, so a reload or the Back button stays where you were. */
export async function welcomeView(root) {
  let status = await api.get('/admin/onboarding');
  const nextAfter = (id) => {
    const from = STEPS.findIndex((s) => s.id === id);
    return [...STEPS.slice(from + 1), ...STEPS.slice(0, from + 1)].find((s) => !status.steps[s.id])?.id ?? 'ready';
  };
  const asked = new URLSearchParams(location.search).get('step');
  let current = STEPS.some((s) => s.id === asked) ? asked : nextAfter('share');

  const bar = h('div');
  const nav = h('ol', { class: 'steps' });
  const panel = h('section', { class: 'panel pad stack', 'aria-labelledby': 'step-title' });
  const later = h('a', { class: 'btn', href: '/today' }, 'Finish later');
  replace(root, h('header', { class: 'page-head' }, h('div', null, h('h1', null, `Set up ${clinic().name}`), h('p', { class: 'muted' }, 'Four short steps. Skip any of them and come back when it suits you.')), later),
    bar, h('div', { class: 'welcome' }, nav, panel));

  function open(id, { focus = true } = {}) {
    current = id;
    history.replaceState(null, '', `/welcome?step=${id}`);
    draw();
    drawPanel().then(() => { if (focus) panel.querySelector('#step-title')?.focus(); }).catch(report);
  }
  function draw() {
    replace(bar, progress(status));
    later.hidden = current === 'ready';
    replace(nav, STEPS.map((s, i) => h('li', null, h('button', { type: 'button', data: { done: String(status.steps[s.id]) }, 'aria-current': s.id === current ? 'step' : null, onClick: () => open(s.id) },
      h('span', { class: 'step-mark', 'aria-hidden': 'true' }, status.steps[s.id] ? icon('check') : i + 1), h('span', null, s.title, status.steps[s.id] && h('span', { class: 'sr-only' }, ', done'))))));
  }
  const heading = (title, text) => [h('div', { class: 'stack-sm' }, h('h2', { id: 'step-title', tabindex: -1 }, title), h('p', { class: 'muted' }, text))];
  const skip = () => {
    const at = STEPS.findIndex((s) => s.id === current);
    const next = STEPS.slice(at + 1).find((s) => !status.steps[s.id]);
    if (next) open(next.id); else go('/today');
  };
  /** One step's form. `save` does the work, then the next unfinished step opens. */
  function stepForm({ submit, save }, ...content) {
    const button = h('button', { class: 'btn btn-primary', type: 'submit' }, submit);
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: (event) => {
      event.preventDefault();
      clearErrors(form);
      busy(button, async () => {
        try {
          if ((await save(form)) === false) return;
          status = await api.get('/admin/onboarding');
          open(nextAfter(current));
        } catch (error) { showErrors(form, error); }
      });
    } }, notice(), content, h('div', { class: 'step-foot' }, button, h('button', { class: 'btn btn-quiet', type: 'button', onClick: skip }, 'Skip for now')));
    return form;
  }

  const panels = {
    async profile() {
      const c = await api.get('/admin/clinic');
      const fields = profileFields(c);
      return stepForm({ submit: 'Save and continue', async save() {
        await api.put('/admin/clinic', { ...fields.read(), footer_note: c.footer_note });
        await api.post('/admin/onboarding', { done: 'profile' });
        // The name and currency are shown all around this page, so it is drawn again at the next step.
        status = await api.get('/admin/onboarding');
        history.replaceState(null, '', `/welcome?step=${nextAfter('profile')}`);
        dispatchEvent(new Event('session-changed'));
        return false;
      } }, fields.el);
    },
    async doctor() {
      const { staff } = await api.get('/admin/staff');
      const doctors = staff.filter((p) => p.active && p.practises);
      if (doctors.length) {
        return [h('p', null, `${doctors.map((d) => d.full_name).join(' and ')} can be booked.`), h('div', { class: 'step-foot' }, h('button', { class: 'btn btn-primary', type: 'button', onClick: () => open(nextAfter('doctor')) }, 'Continue'), h('a', { class: 'btn btn-quiet', href: '/settings/staff' }, 'Add more staff'))];
      }
      const mine = staff.find((p) => p.id === me().id);
      const practice = practiceFields(mine);
      const person = h('div', { class: 'form-grid', hidden: true }, field('Full name', input('full_name', { placeholder: 'Dr. Ayesha Malik' }), { hint: 'As patients should see it.' }), field('Email', input('email', { type: 'email' }), { hint: 'They sign in with this.' }));
      let who = 'me';
      return stepForm({ submit: 'Save and continue', async save(form) {
        if (who === 'me') {
          await api.put(`/admin/staff/${mine.id}`, { full_name: mine.full_name, email: mine.email, role: mine.role, practises: true, ...practice.read() });
        } else {
          const { user, link, emailed } = await api.post('/admin/staff', { full_name: form.elements.full_name.value, email: form.elements.email.value, role: 'doctor', practises: true, ...practice.read() });
          showLink(user, link, emailed);
        }
        forgetDirectory();
        return true;
      } }, segmented('Who sees patients?', [['me', 'I see patients myself'], ['other', 'Another doctor does']], who, (value) => { who = value; person.hidden = who === 'me'; }), person, practice.el);
    },
    async service() {
      const { services, doctors } = await api.get('/admin/services');
      const active = services.filter((s) => s.active);
      if (active.length) {
        return [h('p', null, `${active.map((s) => s.name).join(', ')} can be booked.`), h('div', { class: 'step-foot' }, h('button', { class: 'btn btn-primary', type: 'button', onClick: () => open(nextAfter('service')) }, 'Continue'), h('a', { class: 'btn btn-quiet', href: '/settings/services' }, 'Add more services'))];
      }
      const fields = serviceFields(null, doctors);
      return stepForm({ submit: 'Save and continue', async save() { await api.post('/admin/services', fields.read()); forgetDirectory(); } }, fields.el);
    },
    async share() {
      const link = `${location.origin}/book/${clinic().slug}`;
      const box = input('link', { value: link, readonly: true, onFocus: (e) => e.target.select() });
      const shared = async () => {
        if (status.steps.share) return;
        try { status = await api.post('/admin/onboarding', { done: 'share' }); draw(); replace(foot, footer()); } catch (error) { report(error); }
      };
      const copy = h('button', { class: 'btn btn-primary', type: 'button', onClick: () => busy(copy, async () => {
        try { await navigator.clipboard.writeText(link); } catch { box.focus(); toast('Copying is blocked here. Select the link and copy it.', { error: true }); return; }
        toast('Booking link copied.');
        await shared();
      }) }, icon('link'), 'Copy link');
      const missing = [!status.steps.doctor && 'a doctor', !status.steps.service && 'a service'].filter(Boolean);
      const footer = () => (status.steps.share
        ? h('button', { class: 'btn btn-primary', type: 'button', onClick: () => open(nextAfter('share')) }, 'Continue')
        : h('button', { class: 'btn btn-quiet', type: 'button', onClick: skip }, 'Skip for now'));
      const foot = h('div', { class: 'step-foot' }, footer());
      return [missing.length > 0 && h('p', { class: 'info' }, `Patients can use this page once you have added ${missing.join(' and ')}.`), field('Your booking page', box),
        h('div', { class: 'step-foot' }, copy, h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer', href: `https://wa.me/?text=${encodeURIComponent(`Book an appointment at ${clinic().name}: ${link}`)}`, onClick: shared }, icon('message'), 'Share on WhatsApp'),
          h('a', { class: 'btn', target: '_blank', rel: 'noopener', href: `/book/${clinic().slug}` }, 'Open the page')),
        h('p', { class: 'small muted' }, 'Good places for it: your WhatsApp profile, Facebook page and Google listing.'), foot];
    },
    async ready() {
      const finish = h('button', { class: 'btn btn-primary', type: 'button', onClick: () => busy(finish, async () => {
        try { await api.post('/admin/onboarding', { closed: true }); state.session.onboarding = false; go('/today'); } catch (error) { report(error); }
      }) }, 'Go to Today');
      return h('div', { class: 'step-foot' }, finish, h('a', { class: 'btn', href: '/settings/staff' }, 'Add the rest of your staff'));
    },
  };
  let drawing = 0;
  async function drawPanel() {
    const mine = ++drawing;
    const step = STEPS.find((s) => s.id === current);
    const content = await panels[current]();
    if (mine !== drawing) return;
    replace(panel, step ? heading(step.title, step.text) : heading('You are ready to see patients', 'Check in your first walk-in from Today, or wait for the first online booking.'), content);
  }
  draw();
  await drawPanel();
  return { title: 'Set up your clinic' };
}

/** The reminder on Today, until every step is done or the owner puts it away. */
export async function setupCard() {
  const status = await api.get('/admin/onboarding');
  if (status.closed) return null;
  const next = STEPS.find((s) => !status.steps[s.id]);
  const card = h('section', { class: 'panel setup-card', 'aria-label': 'Set-up' }, h('div', { class: 'grow' }, progress(status, 'Set-up: '), h('p', { class: 'muted' }, next ? `Next: ${next.title.toLowerCase()}.` : 'Everything is in place.')),
    next && h('a', { class: 'btn', href: `/welcome?step=${next.id}` }, 'Continue set-up'),
    h('button', { class: 'btn btn-quiet', type: 'button', onClick: async () => {
      try { await api.post('/admin/onboarding', { closed: true }); state.session.onboarding = false; card.remove(); } catch (error) { report(error); }
    } }, 'Hide this'));
  return card;
}
