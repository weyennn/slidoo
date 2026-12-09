import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.mjs';

/** Custom themes are built from the neutral base; these tokens mark where colours go. */
const TOKENS = { accent: '#000001', background: '#000002', text: '#000003' };
const BASE = 'neutral.demo.tsx';
const HEX = /^#[0-9a-fA-F]{6}$/;
const ID_RE = /^custom-[0-9a-f]{8}-[0-9a-z]{1,16}$/;
export const CUSTOM_LIMIT = 5;
const MUTED = '#5a6b7d';
const CARD = '#f2f2f2';

function channel(value) {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Validate the three colours a person picked. Throws UserError when unusable. */
export function parseColors(input) {
  const colors = {};
  for (const key of Object.keys(TOKENS)) {
    const value = String(input?.[key] ?? '').trim().toLowerCase();
    if (!HEX.test(value)) throw new UserError(`Warna ${key} harus berbentuk #rrggbb.`, { status: 400, code: 'bad_color' });
    colors[key] = value;
  }
  if (contrast(colors.text, colors.background) < 4.5) {
    throw new UserError('Warna teks terlalu mirip dengan warna latar. Pilih warna yang lebih kontras.', { status: 400, code: 'low_contrast' });
  }
  if (contrast(colors.accent, colors.background) < 3) {
    throw new UserError('Warna utama terlalu mirip dengan warna latar. Pilih warna yang lebih kontras.', { status: 400, code: 'low_contrast' });
  }
  return colors;
}

/** The neutral base file, read from the workspace's themes folder. */
export async function readBase(root) {
  return fs.readFile(path.join(root, 'themes', BASE), 'utf8');
}

/** Copy of the base with the three colours filled in. */
export function buildDemo(base, colors) {
  return base
    .split(TOKENS.accent).join(colors.accent)
    .split(TOKENS.background).join(colors.background)
    .split(TOKENS.text).join(colors.text);
}

/** Spec for renderDeck: same frames as the base, ink taken from the picked colours. */
export function themeSpec(colors) {
  return {
    frames: { cover: 'CoverFrame', content: 'ContentFrame', section: 'SeparatorFrame', closing: 'ClosingFrame' },
    ink: {
      title: colors.text,
      eyebrow: colors.accent,
      body: colors.text,
      muted: MUTED,
      marker: colors.accent,
      rule: colors.accent,
      cardBg: CARD,
      cardHeading: colors.accent,
      closingMuted: MUTED,
    },
    coverTitle: [72, 56],
    coverPanel: null,
    sectionCentered: false,
    cardRule: false,
  };
}

export function isCustomId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function ownerKey(email) {
  return createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 8);
}

function dirFor(root, email) {
  return path.join(root, '.slidoo', 'themes', ownerKey(email));
}

async function readMeta(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Only this person's own custom themes, oldest first. */
export async function listCustomThemes(root, email) {
  if (!email) return [];
  let names = [];
  try {
    names = await fs.readdir(dirFor(root, email));
  } catch {
    return [];
  }
  const items = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const meta = await readMeta(path.join(dirFor(root, email), name));
    if (meta && isCustomId(meta.id) && meta.id.startsWith(`custom-${ownerKey(email)}-`)) items.push(meta);
  }
  return items.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** One custom theme, only if it belongs to this person. */
export async function getCustomTheme(root, email, id) {
  if (!email || !isCustomId(id) || !id.startsWith(`custom-${ownerKey(email)}-`)) return null;
  return readMeta(path.join(dirFor(root, email), `${id}.json`));
}

export async function saveCustomTheme(root, email, { name, colors }) {
  if (!email) throw new UserError('Masuk dulu untuk membuat tema.', { status: 401, code: 'login_required' });
  const existing = await listCustomThemes(root, email);
  if (existing.length >= CUSTOM_LIMIT) {
    throw new UserError(`Batas ${CUSTOM_LIMIT} tema tercapai. Hapus salah satu dulu.`, { status: 409, code: 'theme_limit' });
  }
  const clean = String(name ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new UserError('Nama tema wajib diisi.', { status: 400, code: 'bad_name' });
  const picked = parseColors(colors);
  const id = `custom-${ownerKey(email)}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const meta = { id, name: clean, colors: picked, createdAt: new Date().toISOString() };
  await fs.mkdir(dirFor(root, email), { recursive: true });
  await fs.writeFile(path.join(dirFor(root, email), `${id}.json`), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  return meta;
}

export async function deleteCustomTheme(root, email, id) {
  if (!(await getCustomTheme(root, email, id))) return false;
  await fs.rm(path.join(dirFor(root, email), `${id}.json`), { force: true });
  await fs.rm(path.join(root, 'themes', `${id}.demo.tsx`), { force: true });
  return true;
}
