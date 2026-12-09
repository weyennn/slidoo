import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MIN_SIDE = 200;
const MAX_PICTURES = 8;
const MAX_BYTES = 2 * 1024 * 1024;

/** Pictures embedded in a PDF, as PNG with their page number. Small ones (icons, rules) are skipped. */
export async function extractPdfImages(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'slidoo-pdf-'));
  try {
    const pdf = path.join(dir, 'doc.pdf');
    await fs.writeFile(pdf, buffer);
    const { stdout } = await run('pdfimages', ['-list', pdf], { timeout: 20000 });
    const wanted = new Set();
    for (const line of stdout.split('\n').slice(2)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || cols[2] !== 'image') continue;
      const page = Number(cols[0]), num = Number(cols[1]), width = Number(cols[3]), height = Number(cols[4]);
      if (width >= MIN_SIDE && height >= MIN_SIDE) wanted.add(`${page}-${num}`);
    }
    if (wanted.size === 0) return [];
    await run('pdfimages', ['-png', '-p', pdf, path.join(dir, 'img')], { timeout: 60000 });
    const pictures = [];
    for (const name of (await fs.readdir(dir)).sort()) {
      const match = name.match(/^img-(\d+)-(\d+)\.png$/);
      if (!match) continue;
      const page = Number(match[1]);
      if (!wanted.has(`${page}-${Number(match[2])}`)) continue;
      const data = await fs.readFile(path.join(dir, name));
      if (data.length > MAX_BYTES) continue;
      pictures.push({ page, ext: 'png', data });
      if (pictures.length >= MAX_PICTURES) break;
    }
    return pictures;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
