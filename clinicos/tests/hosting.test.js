import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'clinicos-host-'));
/** Just enough of S3 to store, list and return files. */
const stored = new Map();
const seen = [];
let storageUp = true;
let storage;
before(async () => {
  storage = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      seen.push([req.method, req.headers.authorization ?? '']);
      if (!storageUp) { res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>'); return; }
      const key = decodeURIComponent(new URL(req.url, 'http://x').pathname.replace('/bucket/', ''));
      if (req.method === 'PUT') { stored.set(key, Buffer.concat(chunks)); res.end(); } else if (req.url.includes('list-type')) res.end([...stored.keys()].map((k) => `<Key>${k}</Key>`).join(''));
      else if (stored.has(key)) res.end(stored.get(key)); else res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    });
  });
  await new Promise((r) => storage.listen(0, r));
});
const children = new Set();
// Whatever a failed test left running, or the whole run would hang instead of reporting it.
after(() => { for (const child of children) child.kill('SIGKILL'); storage.closeAllConnections(); storage.close(); rmSync(dir, { recursive: true }); });

/** A free port from the system. A number picked here could be one fetch refuses to open, such as 4045. */
const freePort = () => new Promise((resolve) => {
  const probe = createServer().listen(0, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
/** Starts the real entry point as a host would, and waits until it reports healthy. */
async function start(entry, env) {
  const port = await freePort();
  const child = spawn(process.execPath, [entry], { cwd: root, env: {
    PATH: process.env.PATH, NODE_ENV: 'production', PORT: String(port), JWT_SECRET: 'j'.repeat(44), DATA_KEY: Buffer.alloc(32, 5).toString('base64'), CLIENT_IP_HEADER: 'cf-connecting-ip', TRUST_PROXY: '1', ...env,
  } });
  children.add(child);
  let log = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
  const exited = new Promise((r) => child.on('close', (code) => { children.delete(child); r(code); }));
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) break;
    if (child.exitCode !== null) throw new Error(log);
    await new Promise((r) => setTimeout(r, 100));
  }
  const until = async (words) => { for (let i = 0; i < 100 && !log.includes(words); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(log.includes(words), `${words}\n${log}`); };
  return { url, log: () => log, until, async stop() { child.kill('SIGTERM'); return exited; } };
}

test('a production server copies backups off-site and comes back from one on an empty disk', async () => {
  const live = (name, extra) => start('server/index.js', {
    DATABASE_FILE: join(dir, name, 'clinicos.db'), BACKUP_DIR: join(dir, name, 'backups'), RENDER_EXTERNAL_URL: 'https://clinicos.onrender.test',
    BACKUP_S3_ENDPOINT: `http://localhost:${storage.address().port}`, BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_KEY_ID: 'id', BACKUP_S3_SECRET: 'secret', ...extra,
  });
  const first = await live('one');
  const signup = await fetch(`${first.url}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '6.6.6.6, 10.0.0.1' }, body: JSON.stringify({ clinic_name: 'Real Clinic', slug: 'real', timezone: 'UTC', currency: 'USD', full_name: 'Real Owner', email: 'o@real.test', password: 'long enough pass' }) });
  assert.equal(signup.status, 201);
  assert.match(signup.headers.get('set-cookie'), /Secure/);
  const cookie = signup.headers.get('set-cookie').split(';')[0];
  const { entries } = await (await fetch(`${first.url}/api/admin/audit`, { headers: { cookie } })).json();
  assert.equal(entries[0].ip, '203.0.113.9', 'the edge header wins over a forged one');
  await first.until('[backup] copied');
  assert.ok(!first.log().includes('demo clinic'), 'no demo data in production');
  assert.equal(await first.stop(), 0);
  assert.match(first.log(), /finished cleanly/);
  assert.ok(seen.every(([method, auth]) => method !== 'DELETE' && auth.startsWith('AWS4-HMAC-SHA256')));

  // The first backup was taken at the first start, before the sign-up. Make one that includes it.
  const run = (...args) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['db/backup-cli.js', ...args], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: 'production', PORT: '1', JWT_SECRET: 'j'.repeat(44), DATA_KEY: Buffer.alloc(32, 5).toString('base64'), DATABASE_FILE: join(dir, 'one', 'clinicos.db'), BACKUP_DIR: join(dir, 'one', 'backups'), BACKUP_S3_ENDPOINT: `http://localhost:${storage.address().port}`, BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_KEY_ID: 'id', BACKUP_S3_SECRET: 'secret' } });
    let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
  });
  await new Promise((r) => setTimeout(r, 1100)); // names have one-second resolution
  assert.match((await run('backup')).out, /Copied off-site/);
  const newest = basename([...stored.keys()].sort().at(-1));
  assert.ok(!stored.get(`clinicos/${newest}`).includes('Real Clinic'));
  assert.ok((await run('list')).out.includes(newest));

  const second = await live('two', { RESTORE_BACKUP: newest });
  const login = () => fetch(`${second.url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'o@real.test', password: 'long enough pass' }) });
  assert.equal((await login()).status, 200);
  assert.equal(await second.stop(), 0);
  const third = await live('two', { RESTORE_BACKUP: newest });
  assert.match(third.log(), /already restored/, 'a restart does not restore again');
  assert.equal(readdirSync(join(dir, 'two')).filter((f) => f.includes('before-restore')).length, 0);
  await third.stop();

  storageUp = false;
  const fourth = await live('four');
  await fourth.until('FAILED to copy off-site: Backup storage refused to list files: HTTP 403 AccessDenied');
  assert.equal((await fetch(`${fourth.url}/healthz`)).status, 200, 'the clinic keeps working');
  await fourth.stop();
  storageUp = true;
});

test('the public demo runs as one plain server, and says when it is healthy', async () => {
  const demo = await start('server/demo-server.js', {});
  assert.equal((await (await fetch(`${demo.url}/healthz`)).json()).ok, true);
  const { public_demo } = await (await fetch(`${demo.url}/api/public/gulberg-family`)).json();
  assert.equal(public_demo, true);
  assert.equal(await demo.stop(), 0);
});

test('half-configured settings stop the start instead of being ignored', async () => {
  await assert.rejects(start('server/index.js', { DATABASE_FILE: join(dir, 'x.db'), DEMO_URL: 'demo.example.com' }), /DEMO_URL must be a full address/);
  await assert.rejects(start('server/index.js', { DATABASE_FILE: join(dir, 'x.db'), BACKUP_S3_BUCKET: 'bucket' }), /also need BACKUP_S3_ENDPOINT, BACKUP_S3_KEY_ID, BACKUP_S3_SECRET/);
});

test('the Render files point at things that exist', () => {
  for (const [file, entry] of [['render.yaml', 'server/index.js'], ['render-demo.yaml', 'server/demo-server.js']]) {
    const text = readFileSync(join(root, '..', file), 'utf8');
    assert.ok(text.includes(`startCommand: node ${entry}`) && readFileSync(join(root, entry)).length);
    assert.ok(text.includes('healthCheckPath: /healthz') && text.includes('rootDir: clinicos'));
  }
});
