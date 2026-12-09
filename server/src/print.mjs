import fs from 'node:fs/promises';
import path from 'node:path';
import { DECK_TEXT } from './language.mjs';

const THEME_PALETTES = {
  'ugm-official': {
    bg: '#ffffff',
    coverBg: '#01416b',
    closingBg: '#01416b',
    coverInk: '#ffffff',
    coverMuted: 'rgba(255,255,255,0.88)',
    title: '#0e2841',
    eyebrow: '#01416b',
    body: '#0e2841',
    muted: '#5a6b7d',
    rule: '#fdd402',
    cardBg: '#eef3f8',
    cardHeading: '#01416b',
    border: 'rgba(14,40,65,0.16)',
  },
  'ugm-midnight': {
    bg: '#081b33',
    coverBg: '#061529',
    closingBg: '#061529',
    coverInk: '#ffffff',
    coverMuted: '#bcd0e2',
    title: '#ffffff',
    eyebrow: '#fdd402',
    body: '#ffffff',
    muted: '#bcd0e2',
    rule: '#fdd402',
    cardBg: 'rgba(29,79,128,0.55)',
    cardHeading: '#fdd402',
    border: 'rgba(188,208,226,0.24)',
  },
  'ugm-heritage': {
    bg: '#0e2841',
    coverBg: '#091c2e',
    closingBg: '#091c2e',
    coverInk: '#ffffff',
    coverMuted: '#b8cde0',
    title: '#ffffff',
    eyebrow: '#fdd402',
    body: '#ffffff',
    muted: '#b8cde0',
    rule: '#fdd402',
    cardBg: 'rgba(255,255,255,0.06)',
    cardHeading: '#fdd402',
    border: 'rgba(184,205,224,0.28)',
  },
};

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function loadImageDataUris(root, deckId, imageFiles = {}) {
  const uris = new Map();
  for (const [id, file] of Object.entries(imageFiles)) {
    if (!/^image-\d+\.(?:png|jpg|gif|webp)$/.test(file)) continue;
    const full = path.join(root, 'slides', deckId, 'assets', file);
    try {
      const buf = await fs.readFile(full);
      const mime = MIME_BY_EXT[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      uris.set(Number(id), `data:${mime};base64,${buf.toString('base64')}`);
    } catch {
      // missing image is skipped
    }
  }
  return uris;
}

function renderSlideBody(slide, images) {
  if (slide.layout === 'agenda') {
    const items = (slide.bullets ?? [])
      .map((item, i) => `<li><span class="num">${String(i + 1).padStart(2, '0')}</span><span>${esc(item)}</span></li>`)
      .join('');
    return `<ol class="agenda">${items}</ol>`;
  }
  if (slide.layout === 'cards') {
    const cards = (slide.cards ?? [])
      .map((c) => `<div class="card"><h3>${esc(c.heading)}</h3><p>${esc(c.body)}</p></div>`)
      .join('');
    return `<div class="cards">${cards}</div>`;
  }
  if (slide.layout === 'statement') {
    return `<div class="rule"></div><p class="statement">${esc(slide.body)}</p>`;
  }
  if (slide.layout === 'table' && slide.table) {
    const ths = (slide.table.headers ?? []).map((h) => `<th>${esc(h)}</th>`).join('');
    const trs = (slide.table.rows ?? [])
      .map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`)
      .join('');
    const cap = slide.body ? `<p class="caption">${esc(slide.body)}</p>` : '';
    return `<table class="data-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>${cap}`;
  }
  if (slide.layout === 'figure') {
    const src = images.get(slide.image);
    const img = src ? `<div class="figure"><img src="${src}" alt="${esc(slide.title)}" /></div>` : '';
    const cap = slide.body ? `<p class="caption">${esc(slide.body)}</p>` : '';
    return `${img}${cap}`;
  }
  const items = (slide.bullets ?? []).map((b) => `<li><span class="dot"></span><span>${esc(b)}</span></li>`).join('');
  const list = `<ul class="bullets">${items}</ul>`;
  const src = slide.image ? images.get(slide.image) : null;
  if (src) {
    return `<div class="split"><div class="split-text">${list}</div><div class="figure side"><img src="${src}" alt="${esc(slide.title)}" /></div></div>`;
  }
  return list;
}

/**
 * Render a self-contained 16:9 print-ready HTML document for a Slidoo deck.
 * Users can print or Save as PDF directly from any browser.
 */
export async function renderPrintHtml(root, deckId, data) {
  const palette = THEME_PALETTES[data.themeId] ?? THEME_PALETTES['ugm-official'];
  const text = DECK_TEXT[data.language] ?? DECK_TEXT.id;
  const images = await loadImageDataUris(root, deckId, data.imageFiles);
  const { outline } = data;
  const totalPages = outline.slides.length + 2;
  const aiFooter = data.aiNote ? `<div class="ai-note">${esc(text.aiNote)}</div>` : '';

  const cover = `
    <section class="slide cover">
      <div class="accent-bar"></div>
      <div class="cover-inner">
        <h1>${esc(outline.title)}</h1>
        ${outline.subtitle ? `<p class="subtitle">${esc(outline.subtitle)}</p>` : ''}
      </div>
      <div class="page-num">1 / ${totalPages}</div>
    </section>`;

  const middle = outline.slides
    .map((slide, idx) => {
      const pageNum = idx + 2;
      const eyebrow = slide.eyebrow ? `<div class="eyebrow">${esc(slide.eyebrow)}</div>` : '';
      if (slide.layout === 'section') {
        return `
    <section class="slide section">
      <div class="accent-bar"></div>
      <div class="section-inner">
        ${eyebrow}
        <h2>${esc(slide.title)}</h2>
        ${slide.body ? `<p class="section-body">${esc(slide.body)}</p>` : ''}
      </div>
      ${aiFooter}
      <div class="page-num">${pageNum} / ${totalPages}</div>
    </section>`;
      }
      return `
    <section class="slide content">
      <div class="accent-bar"></div>
      ${eyebrow}
      <h2>${esc(slide.title)}</h2>
      ${renderSlideBody(slide, images)}
      ${aiFooter}
      <div class="page-num">${pageNum} / ${totalPages}</div>
    </section>`;
    })
    .join('\n');

  const closing = `
    <section class="slide closing">
      <div class="accent-bar"></div>
      <div class="cover-inner">
        <h2>${esc(text.closing)}</h2>
        <p class="subtitle">${esc(outline.title)}</p>
      </div>
      ${aiFooter}
      <div class="page-num">${totalPages} / ${totalPages}</div>
    </section>`;

  return `<!doctype html>
<html lang="${esc(data.language || 'id')}">
<head>
<meta charset="UTF-8" />
<title>${esc(outline.title)} - Cetak PDF</title>
<style>
  @page { size: 1920px 1080px; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #1a1f26;
    font-family: 'Gama Sans', Arial, Helvetica, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .toolbar {
    position: sticky; top: 0; z-index: 100;
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    padding: 12px 24px; background: #0e2841; color: #fff;
    font-size: 14px;
  }
  .toolbar button {
    padding: 8px 16px; border: 0; border-radius: 6px;
    background: #fdd402; color: #0e2841; font-weight: 700; cursor: pointer;
  }
  .pages { display: flex; flex-direction: column; align-items: center; gap: 24px; padding: 24px 0 48px; }
  .slide {
    position: relative; width: 1920px; height: 1080px;
    padding: 96px 120px 90px; overflow: hidden;
    background: ${palette.bg}; color: ${palette.body};
    page-break-after: always; break-after: page;
  }
  .accent-bar { position: absolute; top: 0; left: 0; right: 0; height: 14px; background: ${palette.rule}; }
  .cover, .closing {
    background: ${palette.coverBg}; color: ${palette.coverInk};
    display: flex; flex-direction: column; justify-content: center;
  }
  .cover h1, .closing h2 { font-size: 72px; line-height: 1.18; margin: 0; max-width: 1440px; }
  .subtitle { font-size: 32px; line-height: 1.5; margin: 28px 0 0; color: ${palette.coverMuted}; max-width: 1200px; }
  .section { display: flex; flex-direction: column; justify-content: center; }
  .section h2 { font-size: 80px; line-height: 1.18; margin: 20px 0 0; color: ${palette.title}; max-width: 1360px; }
  .section-body { font-size: 32px; line-height: 1.5; color: ${palette.muted}; margin: 28px 0 0; max-width: 1000px; }
  .eyebrow { font-size: 24px; font-weight: 700; letter-spacing: 0.2em; text-transform: uppercase; color: ${palette.eyebrow}; }
  .content h2 { font-size: 54px; line-height: 1.2; margin: 20px 0 0; color: ${palette.title}; max-width: 1520px; }
  .rule { width: 122px; height: 6px; background: ${palette.rule}; margin-top: 36px; }
  .statement { font-size: 38px; line-height: 1.5; margin: 44px 0 0; max-width: 1440px; }
  .bullets { list-style: none; margin: 48px 0 0; padding: 0; display: flex; flex-direction: column; gap: 24px; }
  .bullets li { display: flex; gap: 24px; font-size: 32px; line-height: 1.4; }
  .dot { flex: none; width: 14px; height: 14px; margin-top: 16px; background: ${palette.eyebrow}; }
  .agenda { list-style: none; margin: 52px 0 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; column-gap: 72px; row-gap: 28px; }
  .agenda li { display: flex; gap: 24px; font-size: 32px; line-height: 1.4; }
  .agenda .num { flex: none; width: 52px; font-weight: 700; color: ${palette.eyebrow}; }
  .cards { display: flex; gap: 40px; margin-top: 48px; }
  .card { flex: 1; background: ${palette.cardBg}; border-top: 6px solid ${palette.rule}; border-radius: 8px; padding: 36px 32px; }
  .card h3 { font-size: 30px; margin: 0; color: ${palette.cardHeading}; }
  .card p { font-size: 26px; line-height: 1.5; color: ${palette.muted}; margin: 14px 0 0; }
  .data-table { width: 100%; margin-top: 40px; border-collapse: collapse; font-size: 26px; line-height: 1.4; }
  .data-table th { text-align: left; padding: 18px 22px; background: ${palette.cardBg}; color: ${palette.cardHeading}; border-bottom: 4px solid ${palette.rule}; }
  .data-table td { padding: 16px 22px; border-bottom: 1px solid ${palette.border}; vertical-align: top; }
  .figure { display: flex; justify-content: center; align-items: center; height: 540px; margin-top: 36px; }
  .figure.side { width: 640px; flex: none; }
  .figure img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; }
  .split { display: flex; gap: 56px; align-items: flex-start; }
  .split-text { flex: 1; }
  .caption { font-size: 26px; line-height: 1.4; color: ${palette.muted}; text-align: center; margin: 20px 0 0; }
  .ai-note { position: absolute; left: 120px; bottom: 24px; font-size: 20px; color: ${palette.muted}; opacity: 0.85; }
  .closing .ai-note { color: ${palette.coverMuted}; }
  .page-num { position: absolute; right: 120px; bottom: 24px; font-size: 20px; color: ${palette.muted}; }
  .cover .page-num, .closing .page-num { color: ${palette.coverMuted}; }
  @media screen {
    .slide { zoom: 0.48; box-shadow: 0 12px 40px rgba(0,0,0,0.45); }
  }
  @media print {
    body { background: none; }
    .toolbar { display: none; }
    .pages { display: block; padding: 0; gap: 0; }
    .slide { zoom: 1; box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <span>Pratinjau cetak 16:9 (${totalPages} halaman) - pilih "Simpan sebagai PDF" di dialog cetak browser.</span>
    <button type="button" onclick="window.print()">Cetak / Simpan PDF</button>
  </div>
  <div class="pages">
    ${cover}
    ${middle}
    ${closing}
  </div>
</body>
</html>`;
}
