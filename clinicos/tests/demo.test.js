import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createDemo } from '../server/demo.js';

async function copy() {
  const handler = createDemo({ jwtSecret: 'j'.repeat(40), dataKey: Buffer.alloc(32, 3), cookieSecure: false });
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, r));
  const call = async (method, path, { cookie = '', body = {} } = {}) => {
    const res = await fetch(`http://localhost:${server.address().port}/api${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  return { call, close: () => { server.closeAllConnections(); server.close(); } };
}

test('the shared demo behaves as one site across copies, and cannot be broken by a visitor', async (t) => {
  const [a, b] = await Promise.all([copy(), copy()]);
  t.after(() => { a.close(); b.close(); });
  const owner = { email: 'owner@demo.clinic', password: 'demo1234' };
  const { cookie, body } = await a.call('POST', '/auth/login', { body: owner });
  assert.equal(body.public_demo, true);
  const [inA, inB] = await Promise.all([a, b].map((c) => c.call('GET', '/appointments', { cookie })));
  assert.equal(inB.status, 200, 'a session from one copy works in the other');
  assert.deepEqual(inA.body.appointments.map((x) => x.id), inB.body.appointments.map((x) => x.id));

  const version = async () => (await a.call('GET', '/changes', { cookie })).body.version;
  const seen = await version();
  const waiting = inA.body.appointments.find((x) => x.status === 'scheduled');
  assert.equal((await a.call('POST', `/appointments/${waiting.id}/status`, { cookie, body: { status: 'checked_in' } })).status, 200);
  assert.equal(await version(), seen + 1, 'screens that poll can tell something changed');

  const refused = await Promise.all([
    a.call('POST', '/auth/password', { cookie, body: { current: 'demo1234', password: 'taken over now' } }),
    a.call('POST', '/auth/two-factor/start', { cookie, body: { password: 'demo1234' } }),
    a.call('PUT', '/admin/clinic', { cookie }), a.call('POST', '/admin/staff', { cookie }), a.call('POST', '/auth/signup', {}),
  ]);
  assert.deepEqual(refused.map((r) => r.status), [403, 403, 403, 403, 403]);
  for (let i = 0; i < 10; i++) await a.call('POST', '/auth/login', { body: { ...owner, password: 'wrong' } });
  assert.equal((await a.call('POST', '/auth/login', { body: owner })).status, 200, 'wrong guesses do not lock everyone out');
});
