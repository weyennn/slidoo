import fs from 'node:fs/promises';
import path from 'node:path';
import { ORIGIN_MARKER } from './deck.mjs';
import { withDeckLock } from './outline-edit.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Ids of decks Slidoo generated that are older than `days`. A deck counts only
 * if its file opens with the marker Slidoo writes and carries a readable
 * `createdAt`, so hand-made decks (and anything unreadable) are never listed.
 */
export async function findExpiredDecks(root, days, now = Date.now()) {
  const slidesRoot = path.join(root, 'slides');
  const cutoff = now - days * DAY_MS;
  const expired = [];
  for (const entry of await fs.readdir(slidesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-z0-9-]+$/.test(entry.name)) continue;
    let source;
    try {
      source = await fs.readFile(path.join(slidesRoot, entry.name, 'index.tsx'), 'utf8');
    } catch {
      continue;
    }
    if (!source.startsWith(ORIGIN_MARKER)) continue;
    const created = Date.parse(/createdAt:\s*'([^']+)'/.exec(source)?.[1] ?? '');
    if (Number.isFinite(created) && created < cutoff) expired.push(entry.name);
  }
  return expired;
}

/**
 * Deletes generated decks after `config.retentionDays` and republishes the site
 * so the deleted content is gone from the served build too.
 */
export class RetentionSweeper {
  constructor(config, publisher, log = console) {
    this.config = config;
    this.publisher = publisher;
    this.log = log;
    this.timer = null;
  }

  get enabled() {
    return this.config.retentionDays > 0;
  }

  start() {
    if (!this.enabled || this.timer) return;
    this.sweep().catch((error) => this.log.error('[retention] sweep failed:', error));
    this.timer = setInterval(() => {
      this.sweep().catch((error) => this.log.error('[retention] sweep failed:', error));
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** @returns {Promise<string[]>} ids of the decks that were removed */
  async sweep(now = Date.now()) {
    if (!this.enabled) return [];
    const { root, retentionDays, mode } = this.config;
    const expired = await findExpiredDecks(root, retentionDays, now);
    if (expired.length === 0) return [];
    for (const id of expired) {
      await withDeckLock(id, () => fs.rm(path.join(root, 'slides', id), { recursive: true, force: true }));
    }
    this.log.info(`[retention] removed ${expired.length} deck(s) older than ${retentionDays} days: ${expired.join(', ')}`);
    // Older builds still contain the removed decks, so they go too.
    if (mode !== 'dev') await this.publisher.publish({ purge: true });
    return expired;
  }
}
