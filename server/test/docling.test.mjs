import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT, loadConfig } from '../src/config.mjs';
import { loadThemePrelude, renderDeck } from '../src/deck.mjs';
import { extractWithDocling, imageSize, parseDoclingMarkdown } from '../src/docling.mjs';
import { blocksToText } from '../src/extract.mjs';
import { normalizeOutline } from '../src/outline.mjs';

const KEY = 'test-key-not-a-real-secret';

/** A buffer that starts like a PNG of the given size; enough for size checks. */
function fakePng(width, height, bytes = 5000) {
  const buffer = Buffer.alloc(bytes, 1);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'latin1');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

/** Minimal zip with stored entries (the reader does not check CRCs). */
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const MARKDOWN = `# Laporan Uji

Penelitian ini membahas pemodelan topik pada berita politik dengan pendekatan NMF.

## Hasil

![Image](images/picture-0001.png)

Grafik di atas menunjukkan distribusi topik.

![Image](images/picture-0002.png)

![Image](images/picture-0003.png)
`;

const pdf = Buffer.from('%PDF-1.4\n% fake\n');

async function mockDoclingo(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      handler(req, res, calls);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const docling = {
    enabled: true,
    baseUrl: `http://127.0.0.1:${server.address().port}/doclingo/`,
    apiKey: KEY,
    timeoutMs: 10_000,
    maxImages: 24,
  };
  return { docling, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('image sizes are read from PNG headers', () => {
  assert.deepEqual(imageSize(fakePng(640, 480)), { width: 640, height: 480 });
  assert.equal(imageSize(Buffer.from('not an image at all')), null);
});

test('markdown pictures become numbered image blocks; tiny ones are dropped', () => {
  const files = new Map([
    ['images/picture-0001.png', fakePng(800, 600)],
    ['images/picture-0002.png', fakePng(32, 32)],
    ['images/picture-0003.png', fakePng(500, 400)],
  ]);
  const { blocks, images } = parseDoclingMarkdown(MARKDOWN, files);
  assert.deepEqual(images.map((i) => [i.id, i.ext]), [[1, 'png'], [2, 'png']]);
  assert.deepEqual(blocks.filter((b) => b.kind === 'image').map((b) => b.id), [1, 2]);
  assert.ok(blocksToText(blocks).includes('[Gambar 1]'));
  assert.ok(!blocksToText(blocks).includes('picture-000'));
});

test('docling client: bearer key, polling, download, and the job is deleted afterwards', async () => {
  const archive = zip({
    'laporan.md': Buffer.from(MARKDOWN),
    'images/picture-0001.png': fakePng(800, 600),
    'images/picture-0002.png': fakePng(32, 32),
    'images/picture-0003.png': fakePng(500, 400),
  });
  let polls = 0;
  const mock = await mockDoclingo((req, res) => {
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && req.url.startsWith('/doclingo/api/convert')) return json(202, { jobId: 'abc123' });
    if (req.url === '/doclingo/api/jobs/abc123') {
      polls += 1;
      return json(200, polls < 2 ? { status: 'running' } : { status: 'done', warnings: ['Gambar 2 kecil.'] });
    }
    if (req.url === '/doclingo/api/jobs/abc123/download') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      return res.end(archive);
    }
    if (req.method === 'DELETE' && req.url === '/doclingo/api/history/abc123') {
      res.writeHead(204);
      return res.end();
    }
    return json(404, {});
  });
  try {
    const doc = await extractWithDocling(pdf, 'Laporan Uji.pdf', mock.docling);
    assert.equal(doc.title, 'Laporan Uji');
    assert.deepEqual(doc.images.map((i) => i.id), [1, 2]);
    assert.deepEqual(doc.warnings, ['Gambar 2 kecil.']);

    const submit = mock.calls[0];
    assert.equal(submit.url, '/doclingo/api/convert?format=md&extract_images=true');
    assert.equal(submit.headers.authorization, `Bearer ${KEY}`);
    assert.equal(submit.headers['x-filename'], encodeURIComponent('Laporan Uji.pdf'));
    assert.deepEqual(submit.body, pdf);
    assert.ok(mock.calls.every((c) => c.headers.authorization === `Bearer ${KEY}`));
    assert.ok(mock.calls.every((c) => !c.url.includes(KEY)), 'the key never appears in a URL');
    assert.equal(mock.calls.at(-1).method, 'DELETE', 'the stored copy is removed');
  } finally {
    await mock.close();
  }
});

test('docling client: a rejected key gives a clear error without leaking it', async () => {
  const mock = await mockDoclingo((req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  try {
    await assert.rejects(extractWithDocling(pdf, 'a.pdf', mock.docling), (error) => {
      assert.equal(error.code, 'docling_auth');
      assert.ok(!error.message.includes(KEY));
      return true;
    });
  } finally {
    await mock.close();
  }
});

test('docling client: a job that fails reports the reason', async () => {
  const mock = await mockDoclingo((req, res) => {
    res.writeHead(req.method === 'POST' ? 202 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.method === 'POST' ? { jobId: 'j1' } : { status: 'error', error: 'PDF terenkripsi' }));
  });
  try {
    await assert.rejects(extractWithDocling(pdf, 'a.pdf', mock.docling), /PDF terenkripsi/);
  } finally {
    await mock.close();
  }
});

test('docling config: needs a key, and refuses plain http beyond localhost', () => {
  assert.equal(loadConfig({}).docling.enabled, false);
  const on = loadConfig({ DOCLINGO_AGENT_KEY: KEY }).docling;
  assert.equal(on.enabled, true);
  assert.equal(on.baseUrl, 'https://dts-lab.web.id/doclingo/');
  assert.equal(loadConfig({ DOCLINGO_AGENT_KEY: KEY, DOCLINGO_BASE_URL: 'http://127.0.0.1:8080/doclingo' }).docling.baseUrl, 'http://127.0.0.1:8080/doclingo/');
  assert.throws(() => loadConfig({ DOCLINGO_AGENT_KEY: KEY, DOCLINGO_BASE_URL: 'http://dts-lab.web.id/doclingo/' }), /https/);
});

test('outline: pictures are used only if they exist, and only once', () => {
  const raw = {
    title: 'T',
    subtitle: '',
    slides: [
      { layout: 'statement', title: 'Grafik', body: 'Distribusi topik.', image: 1 },
      { layout: 'bullets', title: 'Sama', bullets: ['a', 'b'], image: 1 },
      { layout: 'bullets', title: 'Hantu', bullets: ['a', 'b'], image: 9 },
      { layout: 'figure', title: 'Tanpa gambar', body: 'Teks', image: 0 },
      { layout: 'bullets', title: 'Samping', bullets: ['a', 'b', 'c'], image: 2 },
    ],
  };
  const { slides } = normalizeOutline(raw, { pages: 10, fallbackTitle: 'x', imageIds: new Set([1, 2]) });
  assert.deepEqual(slides.map((s) => [s.layout, s.image]), [['figure', 1], ['bullets', 0], ['bullets', 0], ['statement', 0], ['bullets', 2]]);
});

test('deck: figure and side-picture slides import their assets', async () => {
  const outline = normalizeOutline(
    {
      title: 'T',
      subtitle: '',
      slides: [
        { layout: 'figure', title: 'Grafik', body: 'Keterangan.', image: 1 },
        { layout: 'bullets', title: 'Samping', bullets: ['a', 'b'], image: 2 },
        { layout: 'bullets', title: 'Teks', bullets: ['a', 'b'] },
      ],
    },
    { pages: 8, fallbackTitle: 'x', imageIds: new Set([1, 2]) },
  );
  for (const themeId of ['ugm-official', 'ugm-midnight', 'ugm-heritage']) {
    const prelude = await loadThemePrelude(ROOT, themeId);
    const code = renderDeck(outline, {
      slideId: 'uji-abc123', themeId, prelude, createdAt: '2026-01-01T00:00:00.000Z', source: 'a.pdf',
      imageFiles: { 1: 'image-1.png', 2: 'image-2.jpg' },
    });
    assert.ok(code.includes("import image1 from './assets/image-1.png';"));
    assert.ok(code.includes("import image2 from './assets/image-2.jpg';"));
    assert.ok(code.includes('<Figure src={image1} alt="Grafik. Keterangan." height={520} />'));
    assert.ok(code.includes('<Caption>Keterangan.</Caption>'));
    assert.ok(code.includes('<Figure src={image2} alt="Samping" height={540} width={640} />'));
  }
});
