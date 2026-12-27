import { clock, longDate } from '../lib/format.js';
import { clinicNow, instantAt } from '../lib/time.js';
import { makeToken } from '../lib/signed-link.js';

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** One plain layout for every message, as text and as HTML that mail apps render alike. */
function compose({ subject, heading, lines, action, footer }) {
  const text = [heading, '', ...lines.flatMap((l) => [l, '']), ...(action ? [`${action.label}:`, action.url, ''] : []), ...footer].join('\n');
  const p = (line, style = '') => `<p style="margin:0 0 16px;${style}">${escape(line)}</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#eff3f1;color:#13211d;font:16px/1.5 Verdana,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #d6deda;border-radius:10px"><tr><td style="padding:32px;text-align:left">
<h1 style="margin:0 0 20px;font-size:22px;line-height:1.3">${escape(heading)}</h1>
${lines.map((l) => p(l)).join('\n')}
${action ? `<p style="margin:24px 0"><a href="${escape(action.url)}" style="display:inline-block;padding:12px 20px;background:#0b5d4b;border-radius:6px;color:#ffffff;font-weight:bold;text-decoration:none">${escape(action.label)}</a></p>` : ''}
${footer.map((l) => p(l, 'margin-bottom:4px;font-size:13px;color:#4d5c57')).join('\n')}
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}

/**
 * Decides who is told what, and puts it in the queue. Call these inside the
 * transaction that makes the change, so a rolled-back booking sends nothing.
 *
 * Email is not private. Patient messages say where and when, never the service,
 * the reason or the patient's name. The name is also left out because anyone
 * can type one into the booking page, which would let them write our email.
 */
export function createNotifier({ mailer }) {
  const link = (path, token) => `${mailer.appUrl}${path}#${token}`;
  const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();
  /** Demo staff and patients have made-up addresses that may belong to someone. */
  const canSend = (clinic) => mailer.mode !== 'off' && !(clinic.is_demo && mailer.mode === 'smtp');
  /** Until an owner has proved their address, a sign-up cannot use us to write to strangers. */
  const canWriteToOthers = async (store, clinic) => canSend(clinic) && Boolean(await store.staff.verifiedOwner());
  let wake = () => {};

  const queue = (store, clinic, message, content, fromName = clinic.name) =>
    store.messages.queue({ ...message, content: JSON.stringify({ ...content, fromName, replyTo: clinic.email }) }).then((added) => { if (added) wake(); return added; });

  async function aboutAppointment(store, clinic, id, kind) {
    const a = await store.appointments.find(id);
    const recipient = a.contact_email ?? a.patient_email;
    const starts = instantAt(a.appt_date, a.start_time, clinic.timezone).toISOString();
    if (!recipient || starts <= new Date().toISOString() || !(await canWriteToOthers(store, clinic))) return false;
    const when = `${longDate(a.appt_date)} at ${clock(a.start_time)}`;
    const place = [clinic.address && `Address: ${clinic.address}`, clinic.phone && `Phone: ${clinic.phone}`].filter(Boolean);
    const manage = { label: 'View or cancel appointment', url: link('/appointment', makeToken(store, 'appointment', id)) };
    const content = {
      confirmation: () => compose({ subject: `Appointment booked: ${when}`, heading: 'Your appointment is booked', lines: [`${when}, with ${a.doctor_name} at ${clinic.name}.`, ...place, 'Please check in at reception when you arrive.'], action: manage, footer: ['If you did not book this, use the button above to cancel it.'] }),
      moved: () => compose({ subject: `Appointment moved: ${when}`, heading: 'Your appointment has a new time', lines: [`It is now ${when}, with ${a.doctor_name} at ${clinic.name}. This replaces the earlier time.`, ...place, 'If this does not suit you, please cancel or call the clinic.'], action: manage, footer: ['Any earlier email about this appointment is out of date.'] }),
      reminder: () => compose({ subject: `Reminder: appointment on ${when}`, heading: 'Your appointment is coming up', lines: [`${when}, with ${a.doctor_name} at ${clinic.name}.`, ...place, 'If you cannot come, please cancel so someone else can have the time.'], action: manage, footer: ['You can stop these reminders from the same page.'] }),
      cancellation: () => compose({ subject: `Appointment cancelled: ${when}`, heading: 'Your appointment is cancelled', lines: [`Your appointment on ${when}, with ${a.doctor_name} at ${clinic.name}, will not go ahead.`, ...place], action: { label: 'Book another time', url: `${mailer.appUrl}/book/${clinic.slug}` }, footer: clinic.phone ? [`Questions? Call ${clinic.name} on ${clinic.phone}.`] : [] }),
    }[kind]();
    return queue(store, clinic, { kind, dedupe_key: `${kind}:${id}:${a.appt_date}T${a.start_time}`, patient_id: a.patient_id, appointment_id: id, recipient, expires_at: starts }, content);
  }

  return {
    mode: mailer.mode, canSend, canWriteToOthers,
    onQueued(fn) { wake = fn; },

    async booked(store, clinic, id) { return clinic.email_confirmations ? aboutAppointment(store, clinic, id, 'confirmation') : false; },
    /** Anything still waiting names the old time, so it is dropped first. */
    async moved(store, clinic, id) {
      const told = await store.messages.wasTold(id);
      await store.messages.dropQueued(id);
      return told || clinic.email_confirmations ? aboutAppointment(store, clinic, id, 'moved') : false;
    },
    remind: (store, clinic, id) => aboutAppointment(store, clinic, id, 'reminder'),
    /** Only someone we actually wrote to is told it is off. */
    async cancelled(store, clinic, id) {
      const told = await store.messages.wasTold(id);
      await store.messages.dropQueued(id);
      return told ? aboutAppointment(store, clinic, id, 'cancellation') : false;
    },

    /** An invitation or password reset. `asked` means the person requested it themselves. */
    async staffLink(store, clinic, user, { token, hours: valid }, { asked = false } = {}) {
      if (asked ? !canSend(clinic) : !(await canWriteToOthers(store, clinic))) return false;
      const joining = !user.activated_at;
      const lasts = valid === 1 ? 'one hour' : `${Math.round(valid / 24)} days`;
      return queue(store, clinic, { kind: joining ? 'invitation' : 'password_reset', user_id: user.id, recipient: user.email, expires_at: hours(valid) }, joining
        ? compose({ subject: `Join ${clinic.name} on ClinicOS`, heading: `Join ${clinic.name}`, lines: [`Hello ${user.full_name}, you have been added to ${clinic.name} on ClinicOS. Choose a password to finish setting up your account.`], action: { label: 'Choose a password', url: link('/join', token) }, footer: [`This link works once, within ${lasts}.`] })
        : compose({ subject: 'Reset your ClinicOS password', heading: 'Choose a new password', lines: [asked ? 'Someone, hopefully you, asked to reset the password for this address.' : `An owner at ${clinic.name} created a password reset for you.`], action: { label: 'Choose a new password', url: link('/join', token) }, footer: [`This link works once, within ${lasts}.`, 'If you did not expect this, ignore it. Your password stays as it is.'] }), 'ClinicOS');
    },
    /** Sent to an address nobody has proved yet, so it carries nothing the sender typed. */
    async verifyEmail(store, clinic, user) {
      if (!canSend(clinic)) return false;
      return queue(store, { ...clinic, email: null }, { kind: 'verification', user_id: user.id, recipient: user.email, expires_at: hours(72) },
        compose({ subject: 'Confirm your email for ClinicOS', heading: 'Confirm your email address', lines: ['Once this is confirmed, your clinic can send invitations, booking confirmations and reminders.'], action: { label: 'Confirm email', url: link('/verify', makeToken(store, 'verify', user.id, user.email)) }, footer: ['If you did not register a clinic, ignore this message.'] }), 'ClinicOS');
    },
    async test(store, clinic, user) {
      return queue(store, clinic, { kind: 'test', user_id: user.id, recipient: user.email, expires_at: hours(1) },
        compose({ subject: `Test from ${clinic.name}`, heading: 'Email is working', lines: [`This is how messages from ${clinic.name} arrive.`, clinic.email ? `Replies go to ${clinic.email}.` : 'No reply address is set, so replies will not reach you.'], footer: ['Sent from Settings, Email.'] }));
    },
  };
}

/** Appointments whose reminder time has come. Runs every minute; the queue's dedupe key keeps it to one each. */
export async function queueReminders(db, notify, { createStore, clinics }, now = new Date()) {
  let queued = 0;
  for (const clinic of await clinics(db)) {
    if (!notify.canSend(clinic)) continue;
    const store = createStore(db, clinic.id);
    const lead = clinic.reminder_hours * 3_600_000;
    const from = clinicNow(clinic.timezone, now).date;
    const to = clinicNow(clinic.timezone, new Date(now.getTime() + lead)).date;
    for (const a of await store.appointments.toRemind(from, to)) {
      const starts = instantAt(a.appt_date, a.start_time, clinic.timezone).getTime();
      const due = starts - lead;
      // Booked after the reminder would have gone out: the confirmation just told them.
      if (now.getTime() < due || now.getTime() >= starts || Date.parse(a.booked_at) > due) continue;
      if (await db.tx(() => notify.remind(store, clinic, a.id))) queued += 1;
    }
  }
  return queued;
}
