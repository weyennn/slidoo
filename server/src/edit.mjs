import fs from 'node:fs/promises';
import path from 'node:path';
import { AiError, describeAiError } from './ai.mjs';
import { deckOwner, isDeckId } from './deck.mjs';
import { UserError } from './errors.mjs';

const MAX_CODE_BYTES = 200 * 1024;
const MAX_INSTRUCTION = 500;
const KEEP_VERSIONS = 5;
const EDITS_PER_HOUR = 20;
const ALLOWED_IMPORTS = new Set(['react', '@open-slide/core']);
const RISKY = [
  /\bfetch\s*\(/g, /\beval\s*\(/g, /\bFunction\s*\(/g, /\brequire\s*\(/g, /\bprocess\./g,
  /\bXMLHttpRequest\b/g, /\bWebSocket\b/g, /\blocalStorage\b|\bsessionStorage\b/g,
  /document\.cookie/g, /import\s*\(/g,
];
const SYSTEM = `You edit one presentation deck, a React/TypeScript module for the open-slide framework. Apply the user's instruction to the code and return the complete revised file.
Reply with one JSON object: {"code": "<complete file>", "summary": "<one short sentence in the language of the instruction>"}.
Keep the structure: the imports, the design object, the page components, the meta export, and the final "export default [...] satisfies Page[];".
Import only from "react" and "@open-slide/core". Never use fetch, eval, Function, require, process, XMLHttpRequest, WebSocket, storage APIs or document.cookie.
Change only what the instruction asks; keep everything else as it is. Keep text inside the 1920x1080 canvas. Do not add or remove pages unless asked.`;

const busy = new Set();
const usage = new Map();

function countOf(re, text) {
  return (text.match(re) || []).length;
}

function specifiers(code) {
  return [...code.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

/** @returns {string | null} the reason to reject the edit, or null when it is acceptable */
export function validateEdit(before, after) {
  if (typeof after !== 'string' || !after.trim()) return 'hasil kosong';
  if (Buffer.byteLength(after) > MAX_CODE_BYTES) return 'hasil terlalu besar';
  if (!after.includes('export default [')) return 'daftar halaman hilang';
  if (/export const meta\b/.test(before) && !/export const meta\b/.test(after)) return 'metadata deck hilang';
  const known = new Set(specifiers(before));
  for (const name of specifiers(after)) {
    if (!ALLOWED_IMPORTS.has(name) && !known.has(name)) return `impor tidak diizinkan: ${name}`;
  }
  for (const re of RISKY) {
    if (countOf(re, after) > countOf(re, before)) return 'kode terlarang ditambahkan';
  }
  return null;
}

export function readJsonBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new UserError('Permintaan terlalu besar.', { status: 413, code: 'too_large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new UserError('Format permintaan tidak valid.', { status: 400, code: 'bad_json' }));
      }
    });
    req.on('error', reject);
  });
}

async function ownedDeck(root, { id: raw, email }) {
  let id;
  try {
    id = decodeURIComponent(String(raw));
  } catch {
    throw new UserError('Nama deck tidak valid.', { code: 'bad_deck_id' });
  }
  if (!isDeckId(id)) throw new UserError('Nama deck tidak valid.', { code: 'bad_deck_id' });
  const owner = await deckOwner(root, id);
  if (!owner) throw new UserError('Deck tanpa pemilik tidak bisa disunting.', { status: 403, code: 'no_owner' });
  // Someone else's deck answers like a missing one.
  if (!email || owner !== String(email).trim().toLowerCase()) {
    throw new UserError('Deck tidak ditemukan.', { status: 404, code: 'not_found' });
  }
  return { id, file: path.join(root, 'slides', id, 'index.tsx') };
}

async function withDeckLock(id, work) {
  if (busy.has(id)) throw new UserError('Perubahan sebelumnya pada deck ini masih berjalan.', { status: 409, code: 'busy' });
  busy.add(id);
  try {
    return await work();
  } finally {
    busy.delete(id);
  }
}

function takeQuota(email) {
  const now = Date.now();
  const times = (usage.get(email) ?? []).filter((t) => t > now - 3600000);
  if (times.length >= EDITS_PER_HOUR) {
    throw new UserError('Terlalu banyak perubahan dalam satu jam. Coba lagi nanti.', { status: 429, code: 'rate_limited' });
  }
  times.push(now);
  usage.set(email, times);
}

function historyDir(root, id) {
  return path.join(root, '.slidoo', 'history', id);
}

async function listVersions(root, id) {
  try {
    return (await fs.readdir(historyDir(root, id)))
      .filter((name) => /^\d+\.tsx$/.test(name))
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  } catch {
    return [];
  }
}

async function saveVersion(root, id, code) {
  const dir = historyDir(root, id);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}.tsx`);
  await fs.writeFile(file, code, 'utf8');
  for (const old of (await listVersions(root, id)).slice(0, -KEEP_VERSIONS)) {
    await fs.rm(path.join(dir, old), { force: true });
  }
  return file;
}

async function askModel(current, instruction, config) {
  const base = (process.env.ANTHROPIC_BASE_URL || '').replace(/\/+$/, '');
  const key = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || '';
  let response;
  try {
    response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(120000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: config.ai.model,
        max_tokens: 32000,
        stream: false,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `Instruction:\n${instruction}\n\nFile:\n<<<\n${current}\n>>>` },
        ],
      }),
    });
  } catch (error) {
    throw new UserError(`Layanan AI gagal: ${describeAiError(error)}.`, { status: 502, code: 'ai_failed' });
  }
  if (!response.ok) {
    throw new UserError(`Layanan AI gagal: ${describeAiError(new AiError(response.status, ''))}.`, { status: 502, code: 'ai_failed' });
  }
  const body = await response.json().catch(() => ({}));
  const choice = body.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw new UserError('Perubahan terlalu panjang. Coba perintah yang lebih kecil.', { status: 422, code: 'edit_too_long' });
  }
  let parsed = null;
  try {
    parsed = JSON.parse(choice?.message?.content ?? '');
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed.code !== 'string') {
    throw new UserError('AI tidak mengembalikan hasil yang bisa dipakai. Coba ulangi dengan kalimat lain.', { status: 502, code: 'ai_bad_output' });
  }
  return { code: parsed.code, summary: String(parsed.summary ?? '').slice(0, 200) };
}

export async function editDeck(root, { id: rawId, email, instruction, config, publish }) {
  const { id, file } = await ownedDeck(root, { id: rawId, email });
  const ask = String(instruction ?? '').replace(/\s+/g, ' ').trim();
  if (!ask || ask.length > MAX_INSTRUCTION) {
    throw new UserError(`Perintah harus 1 sampai ${MAX_INSTRUCTION} karakter.`, { status: 400, code: 'bad_instruction' });
  }
  return withDeckLock(id, async () => {
    const current = await fs.readFile(file, 'utf8');
    if (Buffer.byteLength(current) > MAX_CODE_BYTES) {
      throw new UserError('Deck ini terlalu besar untuk disunting lewat perintah.', { status: 413, code: 'deck_too_large' });
    }
    takeQuota(email);
    let attempt = await askModel(current, ask, config);
    let problem = validateEdit(current, attempt.code);
    if (problem) {
      // One retry with the reason, so a single slip does not cost the edit.
      attempt = await askModel(current, `${ask}\n\nYour previous answer was rejected because: ${problem}. Keep every rule and return the complete file.`, config);
      problem = validateEdit(current, attempt.code);
    }
    const { code, summary } = attempt;

    if (problem) throw new UserError(`Perubahan ditolak (${problem}). Deck tidak diubah.`, { status: 422, code: 'edit_rejected' });
    const saved = await saveVersion(root, id, current);
    await fs.writeFile(file, code, 'utf8');
    try {
      await publish();
    } catch {
      await fs.writeFile(file, current, 'utf8');
      await fs.rm(saved, { force: true });
      await publish().catch(() => {});
      throw new UserError('Perubahan tidak bisa dibangun. Deck dikembalikan ke versi sebelumnya.', { status: 422, code: 'build_failed' });
    }
    return { summary, versions: (await listVersions(root, id)).length };
  });
}

export async function undoDeck(root, { id: rawId, email, publish }) {
  const { id, file } = await ownedDeck(root, { id: rawId, email });
  return withDeckLock(id, async () => {
    const versions = await listVersions(root, id);
    if (versions.length === 0) throw new UserError('Tidak ada versi sebelumnya.', { status: 404, code: 'no_history' });
    const last = path.join(historyDir(root, id), versions.at(-1));
    const previous = await fs.readFile(last, 'utf8');
    const current = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, previous, 'utf8');
    try {
      await publish();
    } catch {
      await fs.writeFile(file, current, 'utf8');
      await publish().catch(() => {});
      throw new UserError('Versi sebelumnya tidak bisa dibangun.', { status: 422, code: 'build_failed' });
    }
    await fs.rm(last, { force: true });
    return { versions: versions.length - 1 };
  });
}
