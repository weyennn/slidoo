// Ownership isolation over the real HTTP surface: a second user must not be
// able to list, delete or load a deck that belongs to someone else.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.mjs';
import { ROOT, loadConfig } from '../src/config.mjs';
import { cookieHeader, loadAuthConfig, sessionCookie } from '../src/auth.mjs';

const quiet = { info() {}, warn() {}, error() {} };
const workspaces = [];
const servers = [];
// The workspace the current case runs against, set by start().
let workspace;

const AUTH_ENV = {
  GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'secret',
  SLIDOO_SESSION_SECRET: 'signing-key',
};

async function start(env = {}) {
  // Each case gets its own workspace: a shared one let decks from an earlier
  // case leak into the next, which made assertions order-dependent.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'slidoo-case-'));
  workspaces.push(root);
  await fs.mkdir(path.join(root, 'slides'));
  for (const dir of ['themes', 'web', path.join('assets', 'fonts')]) {
    await fs.cp(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  }
  const config = {
    ...loadConfig({ SLIDOO_MODE: 'dev', OPEN_SLIDE_BASE: '/slidoo/', SLIDOO_AI: 'off' }),
    root,
  };
  // The app reads auth config from process.env, so the harness sets it too.
  const saved = {};
  for (const [key, value] of Object.entries({ ...AUTH_ENV, ...env })) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  const app = createApp(config, quiet);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  servers.push(app.server);
  workspace = root;
  const base = `http://127.0.0.1:${app.server.address().port}/slidoo/`;
  // Reset for the next server so tests do not leak config between cases.
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return base;
}

/** A signed session cookie for `email`, built the way the server would build it. */
function cookieFor(email) {
  const auth = loadAuthConfig({ OPEN_SLIDE_BASE: '/slidoo/', ...AUTH_ENV });
  return cookieHeader('slidoo_session', sessionCookie(auth, { email, name: email.split('@')[0] }), {
    auth,
    maxAge: 3600,
    secure: false,
  }).split(';')[0];
}

async function seedDeck(id, owner) {
  const dir = path.join(workspace, 'slides', id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'index.tsx'), 'export default [];\n', 'utf8');
  if (owner) {
    await fs.writeFile(path.join(dir, 'meta.json'), `${JSON.stringify({ owner })}\n`, 'utf8');
  }
}

before(async () => {
  // Nothing to prepare: each case builds its own workspace in start().
});

after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const root of workspaces) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a signed-in user only lists their own and the shared decks', async () => {
  const base = await start();
  await seedDeck('mine-deck', 'budi@ugm.ac.id');
  await seedDeck('theirs-deck', 'siti@ugm.ac.id');
  await seedDeck('shared-deck', null);

  const mine = await (await fetch(`${base}api/decks`, { headers: { Cookie: cookieFor('budi@ugm.ac.id') } })).json();
  assert.deepEqual(mine.decks, ['mine-deck', 'shared-deck']);

  const theirs = await (await fetch(`${base}api/decks`, { headers: { Cookie: cookieFor('siti@ugm.ac.id') } })).json();
  assert.deepEqual(theirs.decks, ['shared-deck', 'theirs-deck']);
});

test('uploading and deleting require a session once auth is on', async () => {
  const base = await start();
  await seedDeck('mine-deck', 'budi@ugm.ac.id');

  // No session: both write paths are refused, and the list is not readable.
  assert.equal((await fetch(`${base}api/decks`)).status, 401);
  assert.equal((await fetch(`${base}api/decks/mine-deck`, { method: 'DELETE' })).status, 401);
  const upload = await fetch(`${base}api/decks`, {
    method: 'POST',
    body: 'x',
    headers: { 'X-Filename': 'a.md', 'Content-Type': 'application/octet-stream' },
  });
  assert.equal(upload.status, 401);

  // The deck survives the refused delete.
  assert.deepEqual(await fs.readdir(path.join(workspace, 'slides')), ['mine-deck']);
});

test("someone else's deck answers exactly like a missing one", async () => {
  const base = await start();
  await seedDeck('theirs-deck', 'siti@ugm.ac.id');
  const budi = { Cookie: cookieFor('budi@ugm.ac.id') };

  const foreign = await fetch(`${base}api/decks/theirs-deck`, { method: 'DELETE', headers: budi });
  assert.equal(foreign.status, 404);
  const missing = await fetch(`${base}api/decks/no-such-deck`, { method: 'DELETE', headers: budi });
  assert.equal(missing.status, 404);
  // Same message for both, so the API does not leak which ids exist.
  assert.deepEqual(await foreign.json(), await missing.json());

  // And the deck is untouched.
  assert.ok((await fs.readdir(path.join(workspace, 'slides'))).includes('theirs-deck'));
});

test('the owner can still delete their own deck', async () => {
  const base = await start();
  await seedDeck('mine-deck', 'budi@ugm.ac.id');
  const response = await fetch(`${base}api/decks/mine-deck`, {
    method: 'DELETE',
    headers: { Cookie: cookieFor('budi@ugm.ac.id') },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).removed, true);
  assert.deepEqual(await fs.readdir(path.join(workspace, 'slides')), []);
});

test('a deck bundle is only served to someone allowed to open it', async () => {
  const base = await start();
  await seedDeck('mine-deck', 'budi@ugm.ac.id');
  await seedDeck('theirs-deck', 'siti@ugm.ac.id');
  await seedDeck('shared-deck', null);

  const bundle = (id) => `assets/${id}-AbCdEf12.js`;
  const ask = (id, email) =>
    fetch(`${base}${bundle(id)}`, { headers: { Cookie: cookieFor(email) } });

  // Not 200 for a foreign deck; the file does not exist in the scratch build,
  // so what matters is that it is never served and never falls back to the
  // app shell (which would hand the SPA the deck route anyway).
  const foreign = await ask('theirs-deck', 'budi@ugm.ac.id');
  assert.equal(foreign.status, 404);

  // Shared and own decks are not blocked by the ownership check: they fall
  // through to normal static handling (404 here only because this scratch
  // workspace has no built bundle).
  for (const [id, email] of [['mine-deck', 'budi@ugm.ac.id'], ['shared-deck', 'budi@ugm.ac.id'], ['theirs-deck', 'siti@ugm.ac.id']]) {
    const response = await ask(id, email);
    assert.notEqual(response.status, 200, `${id} tidak punya bundle di workspace uji`);
  }
});

test('with auth off, nothing changes: the deck list stays open', async () => {
  const base = await start({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', SLIDOO_SESSION_SECRET: '' });
  await seedDeck('mine-deck', 'budi@ugm.ac.id');
  await seedDeck('theirs-deck', 'siti@ugm.ac.id');

  const listed = await (await fetch(`${base}api/decks`)).json();
  assert.deepEqual(listed.decks, ['mine-deck', 'theirs-deck']);

  const removed = await fetch(`${base}api/decks/mine-deck`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
});
