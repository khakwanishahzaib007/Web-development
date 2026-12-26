import { clinicsWithReminders, dueMessages } from '../../db/directory.js';
import { createStore } from '../../db/tenant.js';
import { queueReminders } from './notify.js';

const RETRY_MINUTES = [1, 5, 30, 120, 720]; // then give up
const inMinutes = (n) => new Date(Date.now() + n * 60_000).toISOString();
/** Enough to diagnose with, without the address that mail servers like to echo. */
const summarise = (error) => [error.code, error.responseCode && `server said ${error.responseCode}`].filter(Boolean).join(', ') || 'Unknown error';

/**
 * Sends what is in the queue. Each message is claimed before sending by moving
 * its next attempt forward, so a crash midway means a retry, not a lost email.
 */
export function createDelivery({ db, mailer, notify, log = console }) {
  async function deliver({ id, clinic_id }) {
    const store = createStore(db, clinic_id);
    const claimed = await db.tx(async () => {
      const m = await store.messages.find(id);
      if (m?.status !== 'queued') return null;
      if (m.expires_at <= new Date().toISOString()) {
        await store.messages.update(id, { status: 'skipped', content: null, last_error: m.last_error ?? 'Too late to send' });
        return null;
      }
      await store.messages.update(id, { attempts: m.attempts + 1, next_attempt_at: inMinutes(RETRY_MINUTES[m.attempts] ?? 5) });
      return m;
    });
    if (!claimed) return;
    try {
      await mailer.send({ ...JSON.parse(claimed.content), id, to: claimed.recipient });
      await store.messages.update(id, { status: 'sent', sent_at: new Date().toISOString(), content: null, last_error: null });
    } catch (error) {
      // 5xx about this message will not improve by asking again; a refused login or lost connection might.
      const permanent = error.responseCode >= 500 && error.code !== 'EAUTH';
      const giveUp = permanent || claimed.attempts >= RETRY_MINUTES.length;
      await store.messages.update(id, { last_error: summarise(error), ...(giveUp ? { status: 'failed', content: null } : {}) });
      log.error(`[mail] ${claimed.kind} ${id} ${giveUp ? 'FAILED' : 'will be retried'}: ${summarise(error)}`);
    }
  }
  async function pass() {
    if (mailer.mode === 'off') return;
    await queueReminders(db, notify, { createStore, clinics: clinicsWithReminders });
    for (;;) {
      const due = await dueMessages(db, new Date().toISOString());
      if (!due.length) return;
      for (const message of due) await deliver(message);
    }
  }

  let running = null;
  let again = false;
  /** Runs one pass at a time. A request during a pass gets another right after. */
  function run() {
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try { await pass(); } catch (error) { log.error('[mail] delivery pass failed:', error); }
      } while (again);
    })().finally(() => { running = null; });
    return running;
  }
  let timer;
  return {
    run,
    start() {
      notify.onQueued(() => setImmediate(run)); // after the surrounding transaction has committed
      timer = setInterval(run, 60_000);
      run();
    },
    async stop() { clearInterval(timer); notify.onQueued(() => {}); await running; },
  };
}
