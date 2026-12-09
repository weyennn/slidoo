import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.mjs';
import { ROOT, loadConfig } from '../src/config.mjs';
import { assertDeckOwner } from '../src/outline-edit.mjs';
import { ORIGIN_MARKER, readDeckData, writeDeck } from '../src/deck.mjs';
import { normalizeOutline } from '../src/outline.mjs';
import { Publisher } from '../src/publish.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const quiet = { info() {}, warn() {}, error() {} };
let workspace;
const servers = [];

async function start(env = {}) {
  const config = { ...loadConfig({ SLIDOO_MODE: 'dev', OPEN_SLIDE_BASE: '/slidoo/', SLIDOO_AI: 'off', ...env }), root: workspace };
  const app = createApp(config, quiet);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  servers.push(app.server);
  return `http://127.0.0.1:${app.server.address().port}/slidoo/`;
}

async function uploadDeck(base, headers = {}) {
  const body = await fs.readFile(path.join(fixtures, 'proposal.md'));
  const res = await fetch(`${base}api/decks?pages=8&lang=auto`, {
    method: 'POST',
    body,
    headers: { 'X-Filename': 'proposal.md', 'Content-Type': 'application/octet-stream', ...headers },
  });
  const { jobId } = await res.json();
  for (let i = 0; i < 100; i++) {
    const job = await (await fetch(`${base}api/jobs/${jobId}`, { headers })).json();
    if (job.status === 'done') return job.deckId;
    if (job.status === 'error') throw new Error(job.error.message);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('job did not finish');
}

const put = (base, id, body, headers = {}) =>
  fetch(`${base}api/decks/${id}/outline`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
const get = (base, id, headers = {}) => fetch(`${base}api/decks/${id}/outline`, { headers });
const deckPath = (id) => path.join(workspace, 'slides', id, 'index.tsx');

before(async () => {
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'slidoo-edit-'));
  await fs.mkdir(path.join(workspace, 'slides'));
  for (const dir of ['themes', 'web', path.join('assets', 'fonts')]) {
    await fs.cp(path.join(ROOT, dir), path.join(workspace, dir), { recursive: true });
  }
});

after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await fs.rm(workspace, { recursive: true, force: true });
});

test('edit: load, autosave twice, and the deck file follows', async () => {
  const base = await start();
  const id = await uploadDeck(base);

  const loaded = await (await get(base, id)).json();
  assert.equal(loaded.rev, 1);
  assert.equal(loaded.pristine, true);
  assert.ok(loaded.outline.slides.length >= 3);

  const outline = structuredClone(loaded.outline);
  outline.title = 'Judul Baru dari Editor';
  outline.slides[0].title = 'Slide Pertama Diubah';
  outline.slides[0].notes = 'Catatan pembicara baru.';
  const first = await put(base, id, { rev: 1, themeId: 'ugm-midnight', outline });
  assert.equal(first.status, 200);
  const saved = await first.json();
  assert.equal(saved.rev, 2);
  assert.equal(saved.themeId, 'ugm-midnight');
  assert.equal(saved.outline.title, 'Judul Baru dari Editor');
  assert.equal(saved.build.state, 'idle', 'dev mode has nothing to rebuild');

  const second = await put(base, id, { rev: 2, themeId: 'ugm-midnight', outline: saved.outline });
  assert.equal((await second.json()).rev, 3);

  const source = await fs.readFile(deckPath(id), 'utf8');
  assert.ok(source.startsWith(ORIGIN_MARKER), 'retention still recognises the deck');
  assert.ok(source.includes('Judul Baru dari Editor'));
  assert.ok(source.includes('Catatan pembicara baru.'));
  assert.ok(source.includes("theme: 'ugm-midnight'"));
  const data = readDeckData(source);
  assert.equal(data.pristine, true);
  assert.equal(data.data.rev, 3);
  assert.deepEqual((await fs.readdir(path.join(workspace, 'slides', id))).sort(), ['index.tsx', 'meta.json']);
});

test('edit: stale revisions, parallel saves and manual edits are refused', async () => {
  const base = await start();
  const id = await uploadDeck(base);
  const { outline } = await (await get(base, id)).json();

  const results = await Promise.all([put(base, id, { rev: 1, outline }), put(base, id, { rev: 1, outline })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const loser = await results.find((r) => r.status === 409).json();
  assert.equal(loser.error.code, 'conflict');

  // The deck is changed in another editor: do not overwrite it silently.
  await fs.appendFile(deckPath(id), '\n// edited by hand\n');
  const blocked = await put(base, id, { rev: 2, outline });
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).error.code, 'manual_edit');
  assert.ok((await fs.readFile(deckPath(id), 'utf8')).includes('edited by hand'));
  const forced = await put(base, id, { rev: 2, outline, force: true });
  assert.equal(forced.status, 200);
  assert.ok(!(await fs.readFile(deckPath(id), 'utf8')).includes('edited by hand'));
});

test('edit: only Slidoo decks, valid ids, valid bodies', async () => {
  const base = await start();
  await fs.mkdir(path.join(workspace, 'slides', 'handmade'), { recursive: true });
  await fs.writeFile(path.join(workspace, 'slides', 'handmade', 'index.tsx'), 'export default [];\n');
  const refused = await get(base, 'handmade');
  assert.equal(refused.status, 422);
  assert.equal((await refused.json()).error.code, 'not_editable');
  assert.equal((await get(base, 'tidak-ada')).status, 404);
  assert.equal((await get(base, '..%2Fetc')).status, 404);

  const id = await uploadDeck(base);
  const { outline } = await (await get(base, id)).json();
  assert.equal((await put(base, id, { outline })).status, 400, 'rev is required');
  const empty = await put(base, id, { rev: 1, outline: { title: 'T', subtitle: '', slides: [{ layout: 'bullets', title: '', bullets: ['a', 'b'] }] } });
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error.code, 'empty_deck');
  const huge = await put(base, id, { rev: 1, outline: { title: 'x'.repeat(400_000), slides: [] } });
  assert.equal(huge.status, 413);
  assert.equal((await fs.readFile(deckPath(id), 'utf8')).includes('Judul Baru'), false);
  assert.equal((await fetch(`${base}api/decks/${id}/outline`, { method: 'DELETE' })).status, 405);
});

test('edit: texts are escaped and clipped like generated ones', async () => {
  const base = await start();
  const id = await uploadDeck(base);
  const { outline } = await (await get(base, id)).json();
  outline.slides[0].title = 'Ancaman <script> {kurung} & lainnya';
  outline.slides[0].bullets = ['x'.repeat(500), 'dua', 'tiga'];
  outline.slides[0].layout = 'bullets';
  const res = await put(base, id, { rev: 1, outline });
  assert.equal(res.status, 200);
  const saved = await res.json();
  assert.ok(saved.outline.slides[0].bullets[0].length <= 120);
  const source = await fs.readFile(deckPath(id), 'utf8');
  assert.ok(source.includes('Ancaman &lt;script&gt; &#123;kurung&#125; &amp; lainnya'));
});

test('edit: needs the access code when one is set', async () => {
  const base = await start({ SLIDOO_UPLOAD_TOKEN: 'rahasia-uji' });
  const id = await uploadDeck(base, { Authorization: 'Bearer rahasia-uji' });
  assert.equal((await get(base, id)).status, 401);
  assert.equal((await put(base, id, { rev: 1, outline: {} })).status, 401);
  assert.equal((await get(base, id, { Authorization: 'Bearer rahasia-uji' })).status, 200);
});

test('edit: pictures can be dropped and brought back, and are served to the editor only', async () => {
  const base = await start();
  const png = Buffer.alloc(5000, 1);
  const outline = normalizeOutline(
    { title: 'Bergambar', subtitle: '', slides: [{ layout: 'figure', title: 'Grafik', body: 'Ket.', image: 1 }, { layout: 'bullets', title: 'Teks', bullets: ['a', 'b'] }] },
    { pages: 6, fallbackTitle: 'x', imageIds: new Set([1]) },
  );
  const id = await writeDeck(workspace, outline, { themeId: 'ugm-official', source: 'a.pdf', images: [{ id: 1, ext: 'png', buffer: png }] });

  const loaded = await (await get(base, id)).json();
  assert.deepEqual(loaded.images, { 1: 'image-1.png' });
  const img = await fetch(`${base}api/decks/${id}/assets/image-1.png`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}api/decks/${id}/assets/..%2Findex.tsx`)).status, 404);
  assert.equal((await fetch(`${base}api/decks/${id}/assets/notes.txt`)).status, 404);

  const dropped = structuredClone(loaded.outline);
  dropped.slides[0].image = 0;
  dropped.slides[0].layout = 'statement';
  const r2 = await (await put(base, id, { rev: 1, outline: dropped })).json();
  assert.ok(!(await fs.readFile(deckPath(id), 'utf8')).includes("from './assets/image-1.png'"));
  assert.ok((await fs.stat(path.join(workspace, 'slides', id, 'assets', 'image-1.png'))).isFile(), 'file kept for undo');

  const back = structuredClone(r2.outline);
  back.slides[0].image = 1;
  back.slides[0].layout = 'figure';
  const r3 = await put(base, id, { rev: r2.rev, outline: back });
  assert.equal(r3.status, 200);
  assert.ok((await fs.readFile(deckPath(id), 'utf8')).includes("from './assets/image-1.png'"));
});

test('publisher: edits are batched into one rebuild', async () => {
  const publisher = new Publisher({ mode: 'prod', root: workspace, base: '/' }, quiet);
  publisher.rebuildDelayMs = 40;
  let builds = 0;
  publisher.publish = async () => {
    builds += 1;
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  publisher.requestBuild();
  publisher.requestBuild();
  publisher.requestBuild();
  assert.equal(publisher.rebuildStatus.state, 'waiting');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(publisher.rebuildStatus.state, 'building');
  publisher.requestBuild(); // typed again during the build
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(builds, 2, 'one build for the burst, one for the late edit');
  assert.deepEqual(publisher.rebuildStatus, { state: 'idle', error: null });

  publisher.publish = async () => {
    throw new Error('boom');
  };
  publisher.requestBuild();
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(publisher.rebuildStatus.state, 'idle');
  assert.match(publisher.rebuildStatus.error, /gagal diperbarui/);
});

test('edit page: served with its assets, and may show pictures it fetched itself', async () => {
  const base = await start();
  const page = await fetch(`${base}sunting-teks?deck=abc`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /img-src 'self' data: blob:/);
  assert.match(await page.text(), /Edit teks deck/);
  for (const file of ['edit.css', 'edit.js']) assert.equal((await fetch(`${base}${file}`)).status, 200, file);
  assert.equal((await fetch(`${base}sunting-teks/`, { redirect: 'manual' })).status, 308);
  assert.equal((await (await fetch(`${base}api/config`)).json()).limits.bullet, 120);
  assert.deepEqual(await (await fetch(`${base}api/publish-status`)).json(), { state: 'idle', error: null });
});

test('edit: rate limit rejects excessive PUT saves with 429', async () => {
  const base = await start({ SLIDOO_EDIT_RATE_LIMIT_PER_HOUR: '2' });
  const id = await uploadDeck(base);
  const loaded = await (await get(base, id)).json();
  const r1 = await put(base, id, { rev: 1, outline: loaded.outline });
  assert.equal(r1.status, 200);
  const r2 = await put(base, id, { rev: 2, outline: loaded.outline });
  assert.equal(r2.status, 200);
  const r3 = await put(base, id, { rev: 3, outline: loaded.outline });
  assert.equal(r3.status, 429);
  assert.equal((await r3.json()).error.code, 'rate_limited');
});

test('edit: assertDeckOwner enforces owner match when identity is provided', async () => {
  const base = await start();
  const id = await uploadDeck(base);
  await assertDeckOwner(workspace, id, null);
  await assert.rejects(() => assertDeckOwner(workspace, id, 'alice@ugm.ac.id'), { status: 404 });
  await fs.writeFile(path.join(workspace, 'slides', id, 'meta.json'), JSON.stringify({ owner: 'alice@ugm.ac.id' }));
  await assertDeckOwner(workspace, id, 'alice@ugm.ac.id');
  await assert.rejects(() => assertDeckOwner(workspace, id, 'bob@ugm.ac.id'), { status: 404 });
});

test('edit: table round-trip, duplicate deck, and print/PDF HTML export', async () => {
  const base = await start();
  const id = await uploadDeck(base);
  const loaded = await (await get(base, id)).json();

  // Save a table slide
  const outline = structuredClone(loaded.outline);
  outline.slides.push({
    layout: 'table',
    eyebrow: 'Data',
    title: 'Tabel Ringkas <Uji>',
    bullets: [],
    cards: [],
    table: { headers: ['Indikator', '2025', '2026'], rows: [['Pengguna', '120', '340']] },
    body: 'Catatan tabel.',
    notes: '',
    image: 0,
  });
  const saved = await put(base, id, { rev: loaded.rev, themeId: 'ugm-heritage', outline });
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.equal(savedBody.outline.slides.at(-1).layout, 'table');
  assert.deepEqual(savedBody.outline.slides.at(-1).table.headers, ['Indikator', '2025', '2026']);

  // Duplicate deck
  const dupRes = await fetch(`${base}api/decks/${id}/duplicate`, { method: 'POST' });
  assert.equal(dupRes.status, 201);
  const dup = await dupRes.json();
  assert.notEqual(dup.id, id);
  assert.equal(dup.rev, 1);
  assert.equal(dup.themeId, 'ugm-heritage');
  assert.match(dup.outline.title, /\(Salinan\)$/);
  const dupLoaded = await (await get(base, dup.id)).json();
  assert.equal(dupLoaded.outline.slides.at(-1).layout, 'table');

  // Print / PDF HTML export
  const printRes = await fetch(`${base}api/decks/${id}/print`);
  assert.equal(printRes.status, 200);
  assert.match(printRes.headers.get('content-type'), /text\/html/);
  assert.match(printRes.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await printRes.text();
  assert.match(html, /@page \{ size: 1920px 1080px; margin: 0; \}/);
  assert.match(html, /Tabel Ringkas &lt;Uji&gt;/);
  assert.match(html, /<table class="data-table">/);
  assert.match(html, /<th>Indikator<\/th>/);

  // Unknown presentation style is rejected
  const badStyle = await fetch(`${base}api/decks?style=unknown`, {
    method: 'POST',
    body: Buffer.from('# Judul\n\nParagraf uji.'),
    headers: { 'X-Filename': 'a.md', 'Content-Type': 'application/octet-stream' },
  });
  assert.equal(badStyle.status, 400);
  assert.equal((await badStyle.json()).error.code, 'bad_style');
});
