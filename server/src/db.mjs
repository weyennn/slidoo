import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './errors.mjs';

// An index over the files, not a replacement for them: decks and their
// `meta.json` stay the source of truth, and `syncDecks` can rebuild the deck
// table at any time. Usage counts and the activity log live only here.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY,
  owner TEXT,
  title TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS decks_owner ON decks(owner);
CREATE TABLE IF NOT EXISTS usage (
  email TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, day, kind)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  email TEXT,
  action TEXT NOT NULL,
  deck_id TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS events_at ON events(at);
`;
const KEEP_EVENTS_DAYS = 180;

function norm(email) {
  return String(email ?? '').trim().toLowerCase();
}

function readTitle(block) {
  const match = block.match(/\btitle:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/);
  if (!match) return '';
  if (match[1].startsWith('"')) {
    try {
      return JSON.parse(match[1]);
    } catch {
      return '';
    }
  }
  return match[1].slice(1, -1);
}

export class Store {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    const cutoff = new Date(Date.now() - KEEP_EVENTS_DAYS * 86400000).toISOString();
    this.db.prepare('DELETE FROM events WHERE at < ?').run(cutoff);
  }

  /** The calendar day in Jakarta, so limits reset at local midnight. */
  today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  }

  usage(email, kind, day = this.today()) {
    const row = this.db.prepare('SELECT count FROM usage WHERE email = ? AND day = ? AND kind = ?').get(norm(email), day, kind);
    return row ? row.count : 0;
  }

  /** Count one use; throws when today's limit is reached. A limit of 0 means no limit. */
  take(email, kind, limit = 0, day = this.today()) {
    const used = this.usage(email, kind, day);
    if (limit > 0 && used >= limit) {
      throw new UserError(`Batas harian tercapai (${limit} kali). Coba lagi besok.`, { status: 429, code: 'daily_limit' });
    }
    this.db
      .prepare('INSERT INTO usage (email, day, kind, count) VALUES (?, ?, ?, 1) ON CONFLICT(email, day, kind) DO UPDATE SET count = count + 1')
      .run(norm(email), day, kind);
    return used + 1;
  }

  record(email, action, deckId = null, detail = null) {
    this.db
      .prepare('INSERT INTO events (at, email, action, deck_id, detail) VALUES (?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), norm(email) || null, action, deckId, detail === null ? null : String(detail).slice(0, 200));
  }

  events(limit = 50) {
    return this.db.prepare('SELECT at, email, action, deck_id, detail FROM events ORDER BY id DESC LIMIT ?').all(limit);
  }

  /** Decks this person may open: their own and the ones without an owner. */
  decksOf(email) {
    return this.db.prepare('SELECT id, owner, title, theme, created_at FROM decks WHERE owner = ? OR owner IS NULL ORDER BY created_at DESC, id').all(norm(email));
  }

  /** Make the deck table match the folders under `slides/`. Returns how many decks it saw. */
  async syncDecks(root) {
    const dir = path.join(root, 'slides');
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const names = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name);
    const upsert = this.db.prepare(
      'INSERT INTO decks (id, owner, title, theme, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, title = excluded.title, theme = excluded.theme, created_at = excluded.created_at',
    );
    const seen = new Set();
    for (const id of names) {
      let source;
      try {
        source = await fsp.readFile(path.join(dir, id, 'index.tsx'), 'utf8');
      } catch {
        continue;
      }
      let meta = {};
      try {
        meta = JSON.parse(await fsp.readFile(path.join(dir, id, 'meta.json'), 'utf8'));
      } catch {
        meta = {};
      }
      const block = source.slice(Math.max(0, source.lastIndexOf('export const meta')));
      const owner = typeof meta.owner === 'string' && meta.owner.trim() ? norm(meta.owner) : null;
      const theme = (block.match(/\btheme:\s*'([^']*)'/) ?? [])[1] ?? '';
      const created = typeof meta.createdAt === 'string' ? meta.createdAt : ((block.match(/\bcreatedAt:\s*'([^']*)'/) ?? [])[1] ?? '');
      upsert.run(id, owner, readTitle(block), theme, created);
      seen.add(id);
    }
    for (const row of this.db.prepare('SELECT id FROM decks').all()) {
      if (!seen.has(row.id)) this.db.prepare('DELETE FROM decks WHERE id = ?').run(row.id);
    }
    return seen.size;
  }

  close() {
    this.db.close();
  }
}

const stores = new Map();

/** The one store of a workspace, kept under `.slidoo/data/`. */
export function openStore(root) {
  const file = path.join(root, '.slidoo', 'data', 'slidoo.sqlite');
  if (!stores.has(file)) stores.set(file, new Store(file));
  return stores.get(file);
}
