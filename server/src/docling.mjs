import { setTimeout as sleep } from 'node:timers/promises';
import { UserError } from './errors.mjs';
import { assertFileSignature, extensionOf, finishDocument, markdownToBlocks } from './extract.mjs';
import { readZipEntries } from './zip.mjs';

/** Formats Slidoo sends to Doclingo; plain text formats are read locally. */
export const DOCLINGO_FORMATS = new Set(['pdf', 'docx']);

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const POLL_MS = 1500;
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

// Smaller pictures are almost always logos, bullets or rules, not figures.
const MIN_SIDE = 120;
const MIN_AREA = 40_000;
const MIN_BYTES = 3_000;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Width and height read from a PNG, JPEG or GIF header; null when unknown. */
export function imageSize(buffer) {
  if (buffer.length > 24 && buffer.readUInt32BE(0) === 0x89504e47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length > 10 && buffer.toString('latin1', 0, 3) === 'GIF') {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let i = 2;
    while (i + 3 < buffer.length) {
      if (buffer[i] !== 0xff) return null;
      while (i < buffer.length && buffer[i] === 0xff) i += 1;
      if (i >= buffer.length) return null;
      const marker = buffer[i];
      i += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > buffer.length) return null;
      const segLen = buffer.readUInt16BE(i);
      if (segLen < 2 || i + segLen > buffer.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (i + 7 > buffer.length) return null;
        return { height: buffer.readUInt16BE(i + 3), width: buffer.readUInt16BE(i + 5) };
      }
      i += segLen;
    }
  }
  return null;
}

function worthKeeping(buffer) {
  if (buffer.length < MIN_BYTES || buffer.length > MAX_IMAGE_BYTES) return false;
  const size = imageSize(buffer);
  if (!size) return buffer.length >= 8_000;
  return size.width >= MIN_SIDE && size.height >= MIN_SIDE && size.width * size.height >= MIN_AREA;
}

/**
 * Turn Doclingo's Markdown (pictures as `![](images/picture-0001.png)`) and
 * the files next to it into blocks plus a list of image files. Image blocks
 * carry the image's number in `id`; numbers start at 1 in reading order.
 * @param {string} markdown
 * @param {Map<string, Buffer>} files archive entries other than the Markdown, by path
 * @returns {{ blocks: import('./extract.mjs').Block[], images: { id: number, ext: string, buffer: Buffer }[] }}
 */
export function parseDoclingMarkdown(markdown, files = new Map(), { maxImages = 24 } = {}) {
  const images = [];
  const byRef = new Map();
  const blocks = [];
  for (const block of markdownToBlocks(markdown, { images: true })) {
    if (block.kind !== 'image') {
      blocks.push(block);
      continue;
    }
    let ref = block.ref;
    try {
      ref = decodeURIComponent(ref);
    } catch {
      // keep the raw reference
    }
    ref = ref.replace(/^\.\//, '');
    if (!byRef.has(ref)) {
      const buffer = files.get(ref);
      const ext = /\.([a-z0-9]+)$/i.exec(ref)?.[1].toLowerCase();
      const keep = buffer && IMAGE_EXT.has(ext) && images.length < maxImages && worthKeeping(buffer);
      // `push` returns the new length, which is also the new image's number.
      byRef.set(ref, keep ? images.push({ id: images.length + 1, ext: ext === 'jpeg' ? 'jpg' : ext, buffer }) : 0);
    }
    const id = byRef.get(ref);
    if (id) blocks.push({ ...block, id, alt: block.alt.toLowerCase() === 'image' ? '' : block.alt });
  }
  return { blocks, images };
}

function endpoint(docling, route) {
  return new URL(route, docling.baseUrl).toString();
}

async function request(docling, route, init = {}) {
  let response;
  try {
    response = await fetch(endpoint(docling, route), {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${docling.apiKey}` },
      // A redirect would forward the key to another host.
      redirect: 'error',
      signal: AbortSignal.timeout(Math.min(docling.timeoutMs, 120_000)),
    });
  } catch (error) {
    const why = error?.name === 'TimeoutError' ? 'waktu habis' : 'koneksi gagal';
    throw new UserError(`Layanan Doclingo tidak bisa dihubungi (${why}).`, { code: 'docling_unreachable' });
  }
  if (response.status === 401) throw new UserError('Kunci akses Doclingo ditolak.', { code: 'docling_auth' });
  if (response.status === 503) throw new UserError('Doclingo sedang sibuk.', { code: 'docling_busy' });
  return response;
}

async function readResponseWithLimit(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new UserError('Hasil Doclingo terlalu besar.', { code: 'docling_failed' });
  }
  if (!response.body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      await response.body.cancel().catch(() => {});
      throw new UserError('Hasil Doclingo terlalu besar.', { code: 'docling_failed' });
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, total);
}

/**
 * Send a document to Doclingo and return what it made of it.
 * @returns {Promise<{ markdown: string, files: Map<string, Buffer>, warnings: string[] }>}
 */
export async function convertWithDocling(buffer, filename, docling, log = console) {
  const safeName = filename.split(/[\\/]/).pop() || 'dokumen';
  const submitted = await request(docling, 'api/convert?format=md&extract_images=true', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(safeName) },
    body: buffer,
  });
  if (submitted.status !== 202) {
    throw new UserError(`Doclingo menolak dokumen (HTTP ${submitted.status}).`, { code: 'docling_failed' });
  }
  const { jobId } = (await submitted.json().catch(() => ({}))) ?? {};
  if (typeof jobId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(jobId)) {
    throw new UserError('Doclingo tidak mengembalikan nomor pekerjaan.', { code: 'docling_failed' });
  }

  // Doclingo keeps finished jobs for days; the document should not stay there.
  let job;
  let bytes;
  let downloaded;
  try {
    const deadline = Date.now() + docling.timeoutMs;
    for (;;) {
      const polled = await request(docling, `api/jobs/${jobId}`);
      if (!polled.ok) throw new UserError(`Doclingo gagal melaporkan status (HTTP ${polled.status}).`, { code: 'docling_failed' });
      job = await polled.json().catch(() => ({}));
      if (job.status === 'done') break;
      if (job.status === 'error') {
        throw new UserError(`Doclingo gagal membaca dokumen${job.error ? `: ${String(job.error).slice(0, 200)}` : '.'}`, { code: 'docling_failed' });
      }
      if (Date.now() > deadline) throw new UserError('Doclingo terlalu lama membaca dokumen.', { code: 'docling_timeout' });
      await sleep(POLL_MS);
    }

    downloaded = await request(docling, `api/jobs/${jobId}/download`);
    if (!downloaded.ok) throw new UserError(`Hasil Doclingo tidak bisa diunduh (HTTP ${downloaded.status}).`, { code: 'docling_failed' });
    bytes = await readResponseWithLimit(downloaded, MAX_DOWNLOAD_BYTES);
  } finally {
    const removed = await request(docling, `api/history/${jobId}`, { method: 'DELETE' }).catch((error) => error);
    const status = removed?.status ?? removed?.code;
    if (status !== 204 && status !== 404) log.warn(`[doclingo] job ${jobId} could not be deleted afterwards (${status ?? 'unknown'})`);
  }

  const warnings = Array.isArray(job.warnings) ? job.warnings.map((w) => String(w).slice(0, 300)) : [];
  const isZip = /zip/i.test(downloaded.headers.get('content-type') ?? '') || bytes.readUInt32LE(0) === 0x04034b50;
  if (!isZip) return { markdown: bytes.toString('utf8'), files: new Map(), warnings };

  const entries = readZipEntries(bytes, (name) => !name.endsWith('/') && !name.includes('..'), { label: 'hasil Doclingo', maxEntries: 1100 });
  const mdName = [...entries.keys()].find((name) => !name.includes('/') && name.endsWith('.md'));
  if (!mdName) throw new UserError('Hasil Doclingo tidak berisi Markdown.', { code: 'docling_empty' });
  const files = new Map([...entries].filter(([name]) => name !== mdName));
  return { markdown: entries.get(mdName).toString('utf8'), files, warnings };
}

/**
 * Read a PDF or DOCX through Doclingo: text, tables, scans (OCR) and pictures.
 * Throws when the service cannot do it, so the caller can fall back.
 * @returns {Promise<import('./extract.mjs').ExtractedDocument>}
 */
export async function extractWithDocling(buffer, filename, docling, log = console) {
  assertFileSignature(buffer, extensionOf(filename));
  const { markdown, files, warnings } = await convertWithDocling(buffer, filename, docling, log);
  const { blocks, images } = parseDoclingMarkdown(markdown, files, { maxImages: docling.maxImages });
  return { ...finishDocument({ title: '', blocks }), images, warnings };
}
