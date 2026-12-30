import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toPositional } from '../db/postgres.js';
import { openTestDb } from './helpers.js';
import { mergedMinutes } from '../server/services/analytics.js';
import { addDays, clinicNow } from '../server/lib/time.js';
import { weekDays } from '../public/js/format.js';

test('clinic dates follow the clinic timezone, not the server', () => {
  const at = new Date('2026-03-10T03:30:00Z');
  assert.deepEqual(clinicNow('America/New_York', at), { date: '2026-03-09', time: '23:30' });
  assert.deepEqual(clinicNow('Asia/Karachi', at), { date: '2026-03-10', time: '08:30' });
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
});

test('working days read as a range where they are one', () => {
  assert.equal(weekDays('1,2,3,4,5'), 'Mon to Fri');
  assert.equal(weekDays('0,1,2,3,4,5,6'), 'Every day');
  assert.equal(weekDays('6,0,5'), 'Fri to Sun');
  assert.equal(weekDays('1,3,4'), 'Mon, Wed, Thu');
  assert.equal(weekDays('1,2,3,6'), 'Mon to Wed, Sat');
  assert.equal(weekDays('0'), 'Sun');
});

test('overlapping consultations are not counted twice', () => {
  const m = 60000;
  assert.equal(mergedMinutes([[0, 30 * m], [10 * m, 20 * m], [25 * m, 40 * m], [60 * m, 70 * m]]), 50);
});

test('many transactions at once each run alone, and undo only themselves', async () => {
  const db = await openTestDb(':memory:', {});
  await db.exec('CREATE TABLE c (n INTEGER); INSERT INTO c VALUES (0)');
  const n = async () => (await db.get('SELECT n FROM c')).n;
  await Promise.all(Array.from({ length: 50 }, () => db.tx(async () => {
    const before = await n();
    await null;
    await db.tx(() => db.run('UPDATE c SET n = :n', { n: before + 1 }));
  })));
  assert.equal(await n(), 50);
  await Promise.allSettled(Array.from({ length: 50 }, (_, i) => db.tx(async () => {
    await db.run('UPDATE c SET n = n + 1');
    if (i % 2) throw new Error('undo me');
  })));
  assert.equal(await n(), 75);
  await db.close();
});

test('work outside a transaction is not swept into its rollback', async () => {
  const db = await openTestDb(':memory:', {});
  await db.exec('CREATE TABLE t (n INTEGER)');
  const failing = db.tx(async () => {
    await db.run('INSERT INTO t VALUES (1)');
    await new Promise((r) => setTimeout(r, 20));
    await db.tx(() => db.run('INSERT INTO t VALUES (2)'));
    throw new Error('boom');
  });
  const outside = new Promise((r) => setTimeout(r, 5)).then(() => db.run('INSERT INTO t VALUES (3)'));
  await assert.rejects(failing, /boom/);
  await outside;
  assert.deepEqual(await db.all('SELECT n FROM t'), [{ n: 3 }]);
  await db.close();
});

test('named parameters become numbered ones, and nothing else changes', () => {
  assert.deepEqual(toPositional(`SELECT 'a:' || x FROM t WHERE a = :one AND b = :two AND c > :one`), { text: `SELECT 'a:' || x FROM t WHERE a = $1 AND b = $2 AND c > $1`, names: ['one', 'two'] });
});
