import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT, loadConfig } from '../src/config.mjs';
import { AI_NOTE, ORIGIN_MARKER, loadThemePrelude, renderDeck, themeIds } from '../src/deck.mjs';
import { normalizeOutline } from '../src/outline.mjs';
import { RetentionSweeper, findExpiredDecks } from '../src/retention.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-01T00:00:00Z');
const deck = (createdAt, marker = true) =>
  `${marker ? `${ORIGIN_MARKER}"a.md". Edit freely.\n` : ''}export const meta = {\n  title: "x",\n  createdAt: '${createdAt}',\n};\n`;

async function workspace(decks) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'slidoo-retention-'));
  for (const [id, source] of Object.entries(decks)) {
    await fs.mkdir(path.join(root, 'slides', id), { recursive: true });
    await fs.writeFile(path.join(root, 'slides', id, 'index.tsx'), source);
  }
  return root;
}

test('only old decks that Slidoo generated are expired', async () => {
  const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();
  const root = await workspace({
    'old-generated': deck(iso(31)),
    'new-generated': deck(iso(29)),
    'old-handmade': deck(iso(400), false),
    'no-date': `${ORIGIN_MARKER}"a.md".\nexport default [];\n`,
  });
  try {
    assert.deepEqual(await findExpiredDecks(root, 30, NOW), ['old-generated']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('sweep deletes expired decks, republishes with purge, and is off when days is 0', async () => {
  const root = await workspace({
    'old-generated': deck(new Date(NOW - 40 * DAY).toISOString()),
    keep: deck(new Date(NOW - DAY).toISOString()),
  });
  try {
    const calls = [];
    const publisher = { publish: async (options) => calls.push(options) };
    const log = { info() {}, warn() {}, error() {} };

    const off = new RetentionSweeper({ root, retentionDays: 0, mode: 'prod' }, publisher, log);
    assert.deepEqual(await off.sweep(NOW), []);
    assert.equal(calls.length, 0);

    const on = new RetentionSweeper({ root, retentionDays: 30, mode: 'prod' }, publisher, log);
    assert.deepEqual(await on.sweep(NOW), ['old-generated']);
    assert.deepEqual(calls, [{ purge: true }]);
    assert.deepEqual(await fs.readdir(path.join(root, 'slides')), ['keep']);
    assert.deepEqual(await on.sweep(NOW), []);
    assert.equal(calls.length, 1, 'nothing to remove means no rebuild');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('retention defaults: 30 days in prod, off in dev, overridable', () => {
  assert.equal(loadConfig({}).retentionDays, 30);
  assert.equal(loadConfig({ SLIDOO_MODE: 'dev' }).retentionDays, 0);
  assert.equal(loadConfig({ SLIDOO_RETENTION_DAYS: '7' }).retentionDays, 7);
  assert.equal(loadConfig({ SLIDOO_RETENTION_DAYS: '0' }).retentionDays, 0);
  assert.equal(loadConfig({ SLIDOO_RETENTION_DAYS: 'abc' }).retentionDays, 30);
});

test('AI footnote appears on every page except the cover, and only when asked', async () => {
  const outline = normalizeOutline(
    {
      title: 'Uji',
      subtitle: '',
      slides: [
        { layout: 'agenda', title: 'Agenda', bullets: ['Satu', 'Dua'] },
        { layout: 'section', title: 'Bagian', body: 'Pembuka.' },
        { layout: 'bullets', title: 'Poin', bullets: ['a', 'b'] },
      ],
    },
    { pages: 8, fallbackTitle: 'x' },
  );
  const pageCount = outline.slides.length + 1; // content pages + closing
  for (const themeId of themeIds) {
    const prelude = await loadThemePrelude(ROOT, themeId);
    const base = { slideId: 'uji-abc123', themeId, prelude, createdAt: '2026-01-01T00:00:00.000Z', source: 'a.md' };
    const withNote = renderDeck(outline, { ...base, aiNote: true });
    assert.equal(withNote.split('<AiNote ').length - 1, pageCount, themeId);
    assert.ok(withNote.includes(AI_NOTE));
    assert.ok(withNote.startsWith(ORIGIN_MARKER));
    assert.ok(!renderDeck(outline, base).includes('<AiNote '), 'no footnote for rule-based drafts');
  }
});

test('language: detection, output choice, and deck text', async () => {
  const { detectLanguage, outputLanguage, DECK_TEXT } = await import('../src/language.mjs');
  const id = 'Penelitian ini bertujuan untuk mengetahui pengaruh model dari data yang dikumpulkan dengan cara yang baik.';
  const en = 'This study aims to determine the effect of the model on the data that is collected in the best way.';
  assert.equal(detectLanguage(id), 'id');
  assert.equal(detectLanguage(en), 'en');
  assert.equal(detectLanguage(''), 'id');

  assert.equal(outputLanguage('id', 'en', true), 'id', 'AI translates to the chosen language');
  assert.equal(outputLanguage('auto', 'en', true), 'en');
  assert.equal(outputLanguage('id', 'en', false), 'en', 'rule-based drafts cannot translate');

  const outline = normalizeOutline({ title: 'T', subtitle: '', slides: [{ layout: 'bullets', title: 'A', bullets: ['a', 'b', 'c'] }] }, { pages: 5, fallbackTitle: 'x' });
  const prelude = await loadThemePrelude(ROOT, 'ugm-official');
  const base = { slideId: 'uji-abc123', themeId: 'ugm-official', prelude, createdAt: '2026-01-01T00:00:00.000Z', source: 'a.md', aiNote: true };
  const english = renderDeck(outline, { ...base, language: 'en' });
  assert.ok(english.includes(DECK_TEXT.en.closing) && english.includes(DECK_TEXT.en.aiNote));
  assert.ok(!english.includes('Terima Kasih'));
  assert.ok(renderDeck(outline, base).includes('Terima Kasih'), 'Indonesian is the default');
});
