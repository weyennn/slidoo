import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { THEMES } from './config.mjs';
import { loadThemePrelude, newSlideId, readDeckData, renderDeckFile } from './deck.mjs';
import { UserError } from './errors.mjs';
import { LIMITS, clip, normalizeOutline } from './outline.mjs';

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ASSET_RE = /^image-\d+\.(?:png|jpg|gif|webp)$/;

const notFound = () => new UserError('Deck tidak ditemukan.', { status: 404, code: 'not_found' });

function deckFile(root, id) {
  if (typeof id !== 'string' || id.length > 80 || !ID_RE.test(id)) throw notFound();
  return path.join(root, 'slides', id, 'index.tsx');
}

/**
 * Enforce per-owner isolation when an authenticated user identity is supplied
 * (for integration with Google login). Returns 404 for another user's deck.
 */
export async function assertDeckOwner(root, id, owner) {
  if (!owner) return;
  deckFile(root, id); // validates the id
  const metaPath = path.join(root, 'slides', id, 'meta.json');
  let raw;
  try {
    raw = await fs.readFile(metaPath, 'utf8');
  } catch {
    throw notFound();
  }
  let meta;
  try {
    meta = JSON.parse(raw);
  } catch {
    throw notFound();
  }
  if (!meta?.owner || meta.owner !== owner) throw notFound();
}

/** Read a deck and its embedded data; decks Slidoo did not generate are refused. */
export async function loadDeck(root, id) {
  const file = deckFile(root, id);
  let source;
  try {
    source = await fs.readFile(file, 'utf8');
  } catch {
    throw notFound();
  }
  const parsed = readDeckData(source);
  if (!parsed) {
    throw new UserError('Deck ini dibuat di luar Slidoo atau sebelum fitur edit ada, jadi tidak bisa diedit dari halaman ini.', {
      status: 422,
      code: 'not_editable',
    });
  }
  return { file, ...parsed };
}

/** What the editor needs to show a deck. */
export function describeDeck(id, { data, pristine }) {
  return {
    id,
    rev: data.rev,
    themeId: data.themeId,
    pristine,
    outline: data.outline,
    images: Object.fromEntries(Object.entries(data.imageFiles ?? {}).map(([n, file]) => [n, file])),
  };
}

/** Path of one picture of a deck, or null when the name is not one Slidoo writes. */
export function deckAssetPath(root, id, name) {
  deckFile(root, id); // validates the id
  return ASSET_RE.test(name) ? path.join(root, 'slides', id, 'assets', name) : null;
}

// Saves and deletions on one deck run one after another, so revisions and cleanup never race.
const chains = new Map();
export function withDeckLock(id, task) {
  const run = (chains.get(id) ?? Promise.resolve()).then(task, task);
  const tail = run.catch(() => {});
  chains.set(id, tail);
  tail.then(() => chains.get(id) === tail && chains.delete(id));
  return run;
}

/**
 * Rebuild a deck from an edited outline and write it to disk.
 * @param {{ outline: object, themeId?: string, rev: number, force?: boolean }} change
 */
export function saveDeck(root, id, change) {
  return withDeckLock(id, async () => {
    const deck = await loadDeck(root, id);
    const { data } = deck;
    if (change.rev !== data.rev) {
      throw new UserError('Deck ini diubah dari tempat lain. Muat ulang halaman untuk melihat versi terbaru.', {
        status: 409,
        code: 'conflict',
      });
    }
    if (!deck.pristine && !change.force) {
      throw new UserError('Deck ini sudah diedit manual di editor open-slide. Menyimpan dari sini akan menimpa perubahan itu.', {
        status: 409,
        code: 'manual_edit',
      });
    }

    const themeId = THEMES.some((theme) => theme.id === change.themeId) ? change.themeId : data.themeId;
    const available = new Set(Object.keys(data.imageFiles ?? {}).map(Number));
    let outline;
    try {
      outline = normalizeOutline(change.outline, { pages: null, fallbackTitle: data.outline.title, imageIds: available });
    } catch (error) {
      if (error instanceof UserError) throw new UserError('Deck harus punya minimal satu slide dengan judul.', { code: 'empty_deck' });
      throw error;
    }
    const used = new Set(outline.slides.map((slide) => slide.image).filter(Boolean));
    const imageFiles = Object.fromEntries(Object.entries(data.imageFiles ?? {}).filter(([n]) => used.has(Number(n))));

    const prelude = await loadThemePrelude(root, themeId);
    const rev = data.rev + 1;
    const code = renderDeckFile(outline, {
      slideId: id,
      themeId,
      prelude,
      createdAt: data.createdAt,
      source: data.source,
      aiNote: data.aiNote,
      language: data.language,
      imageFiles,
      allImageFiles: data.imageFiles ?? {},
      rev,
    });

    // Write beside the target and rename, so a reader never sees half a file.
    const temp = path.join(path.dirname(deck.file), `.index.${randomBytes(4).toString('hex')}.tmp`);
    try {
      await fs.writeFile(temp, code, 'utf8');
      await fs.rename(temp, deck.file);
    } catch (error) {
      await fs.rm(temp, { force: true });
      throw error;
    }
    // Pictures dropped from the deck stay on disk so the editor can offer them again.
    return { rev, themeId, outline, images: data.imageFiles ?? {} };
  });
}

/**
 * Duplicate a Slidoo deck (outline, theme, assets, and owner metadata) into a new id.
 */
export async function duplicateDeck(root, id) {
  const { data } = await loadDeck(root, id);
  const copyTitle = clip(`${data.outline.title} (Salinan)`, LIMITS.deckTitle);
  const outline = { ...structuredClone(data.outline), title: copyTitle };
  const slidesRoot = path.join(root, 'slides');
  let newId = newSlideId(copyTitle);
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.mkdir(path.join(slidesRoot, newId));
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt >= 4) throw error;
      newId = newSlideId(copyTitle);
    }
  }

  const srcDir = path.join(slidesRoot, id);
  const dstDir = path.join(slidesRoot, newId);
  try {
    const allImageFiles = data.imageFiles ?? {};
    const assetEntries = Object.values(allImageFiles).filter((file) => ASSET_RE.test(file));
    if (assetEntries.length > 0) {
      await fs.mkdir(path.join(dstDir, 'assets'), { recursive: true });
      for (const file of assetEntries) {
        await fs.copyFile(path.join(srcDir, 'assets', file), path.join(dstDir, 'assets', file)).catch(() => {});
      }
    }
    await fs.copyFile(path.join(srcDir, 'meta.json'), path.join(dstDir, 'meta.json')).catch(() => {});

    const used = new Set(outline.slides.map((slide) => slide.image).filter(Boolean));
    const imageFiles = Object.fromEntries(Object.entries(allImageFiles).filter(([n]) => used.has(Number(n))));
    const prelude = await loadThemePrelude(root, data.themeId);
    const code = renderDeckFile(outline, {
      slideId: newId,
      themeId: data.themeId,
      prelude,
      createdAt: new Date().toISOString(),
      source: data.source,
      aiNote: data.aiNote,
      language: data.language,
      imageFiles,
      allImageFiles,
      rev: 1,
    });
    await fs.writeFile(path.join(dstDir, 'index.tsx'), code, 'utf8');
  } catch (error) {
    await fs.rm(dstDir, { recursive: true, force: true });
    throw error;
  }

  return { id: newId, rev: 1, themeId: data.themeId, outline, images: data.imageFiles ?? {} };
}
