'use strict';

// Text editor for decks Slidoo generated. Every change is saved on its own:
// a short pause after typing sends the whole outline to the server, which
// rewrites the deck and (in production) rebuilds the site in the background.

const $ = (id) => document.getElementById(id);
const AUTOSAVE_MS = 800;
const MAX_WAIT_MS = 8000;
const RETRY_MS = [3000, 6000, 12000, 20000];
const TOKEN_KEY = 'slidoo-token';

const LAYOUTS = {
  agenda: 'Agenda',
  section: 'Pembatas bagian',
  bullets: 'Poin-poin',
  cards: 'Kartu',
  table: 'Tabel',
  statement: 'Pernyataan',
  figure: 'Gambar',
};

const deckId = new URLSearchParams(location.search).get('deck') || '';
let config = { limits: {}, themes: [], homeUrl: './' };
let token = sessionStorage.getItem(TOKEN_KEY) || '';

const state = {
  rev: 0,
  themeId: '',
  title: '',
  subtitle: '',
  slides: [], // UI model: see toUi()
  images: {}, // image number -> file name
  version: 0, // bumps on every edit
  dirty: false,
  saving: false,
  blocked: false, // conflicts and similar: no autosave until the person decides
  force: false,
  retry: 0,
  initial: null,
};
let saveTimer = null;
let firstDirtyAt = 0;
let uid = 0;
let toastTimer = null;
let previewIndex = -1; // -1 = cover, 0..n-1 = slide index
let previewRaf = 0;
const blobUrls = new Map();

// ── small helpers ───────────────────────────────────────────────────────────
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child) node.append(child);
  return node;
}

const lines = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const headers = (extra = {}) => ({ ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra });
const clock = () => new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

function emptyUiSlide(layout = 'bullets') {
  return {
    key: ++uid,
    layout,
    eyebrow: '',
    title: '',
    bulletsText: '',
    cards: [{ heading: '', body: '' }, { heading: '', body: '' }, { heading: '', body: '' }],
    tableHeaders: '',
    tableRowsText: '',
    body: '',
    notes: '',
    image: 0,
  };
}

function parseTableUi(slide) {
  const headers = slide.tableHeaders.split('|').map((c) => c.trim()).filter(Boolean);
  const rows = slide.tableRowsText
    .split(/\r?\n/)
    .map((line) => line.split('|').map((c) => c.trim()))
    .filter((cells) => cells.some(Boolean));
  if (headers.length < 2 || rows.length === 0) return null;
  return { headers, rows };
}

function toUi(slide) {
  const ui = emptyUiSlide(slide.layout);
  ui.eyebrow = slide.eyebrow ?? '';
  ui.title = slide.title ?? '';
  ui.bulletsText = (slide.bullets ?? []).join('\n');
  (slide.cards ?? []).slice(0, 3).forEach((card, i) => (ui.cards[i] = { heading: card.heading, body: card.body }));
  if (slide.table) {
    ui.tableHeaders = (slide.table.headers ?? []).join(' | ');
    ui.tableRowsText = (slide.table.rows ?? []).map((row) => row.join(' | ')).join('\n');
  }
  ui.body = slide.body ?? '';
  ui.notes = slide.notes ?? '';
  ui.image = slide.image ?? 0;
  return ui;
}

/** The outline the server expects. A picture only goes with layouts that can show one. */
function serialize() {
  return {
    title: state.title,
    subtitle: state.subtitle,
    slides: state.slides.map((s) => ({
      layout: s.layout,
      eyebrow: s.eyebrow.trim(),
      title: s.title.trim(),
      bullets: lines(s.bulletsText),
      cards: s.cards.filter((c) => c.heading.trim() || c.body.trim()).map((c) => ({ heading: c.heading.trim(), body: c.body.trim() })),
      table: s.layout === 'table' ? parseTableUi(s) : null,
      body: s.body.trim(),
      notes: s.notes.trim(),
      image: s.layout === 'bullets' || s.layout === 'figure' ? s.image : 0,
    })),
  };
}

// ── status line ─────────────────────────────────────────────────────────────
function setStatus(kind, text) {
  $('saveStatus').dataset.state = kind;
  if ($('saveText').textContent !== text) $('saveText').textContent = text;
}

function showBanner(text, actions = [], tone = 'danger') {
  clearTimeout(toastTimer);
  $('banner').dataset.tone = tone;
  $('bannerText').textContent = text;
  $('bannerActions').replaceChildren(
    ...actions.map(({ label, onClick }) => el('button', { class: 'ghost', type: 'button', onclick: onClick, text: label })),
  );
  $('banner').hidden = false;
}
const hideBanner = () => {
  $('banner').hidden = true;
  clearTimeout(toastTimer);
};

// ── draft kept in the browser, in case the network or a tab fails ───────────
const draftKey = () => `slidoo-draft:${deckId}`;
function writeDraft() {
  try {
    localStorage.setItem(draftKey(), JSON.stringify({ rev: state.rev, themeId: state.themeId, outline: serialize() }));
  } catch {
    // storage full or blocked: the server copy is still the source of truth
  }
}
const clearDraft = () => {
  try {
    localStorage.removeItem(draftKey());
  } catch {
    // ignore
  }
};

// ── autosave ────────────────────────────────────────────────────────────────
function touch() {
  state.version += 1;
  state.dirty = true;
  schedulePreview();
  if (state.blocked) return;
  if (!firstDirtyAt) firstDirtyAt = Date.now();
  writeDraft();
  setStatus('dirty', 'Perubahan belum tersimpan…');
  clearTimeout(saveTimer);
  // While typing never stops, still save every few seconds.
  const wait = Math.max(0, Math.min(AUTOSAVE_MS, MAX_WAIT_MS - (Date.now() - firstDirtyAt)));
  saveTimer = setTimeout(() => save(), wait);
}

async function save({ keepalive = false } = {}) {
  clearTimeout(saveTimer);
  if (!state.dirty || state.blocked) return;
  if (state.saving) return; // the running save schedules the next one
  state.saving = true;
  firstDirtyAt = 0;
  const sentVersion = state.version;
  setStatus('saving', 'Menyimpan…');

  let response;
  try {
    response = await fetch(`api/decks/${encodeURIComponent(deckId)}/outline`, {
      method: 'PUT',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ rev: state.rev, themeId: state.themeId, outline: serialize(), force: state.force }),
      keepalive: keepalive || undefined,
    });
  } catch {
    state.saving = false;
    return retryLater('Gagal menyimpan, koneksi bermasalah.');
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    // keep null
  }
  state.saving = false;

  if (response.ok) {
    state.retry = 0;
    state.force = false;
    state.rev = body.rev;
    state.themeId = body.themeId;
    if (state.version === sentVersion) {
      mergeServerLayouts(body.outline);
      state.dirty = false;
      clearDraft();
      setStatus('saved', `Tersimpan ${clock()}`);
      watchBuild(body.build);
    } else {
      saveTimer = setTimeout(() => save(), 0); // edited while saving
    }
    return;
  }

  const code = body?.error?.code;
  const message = body?.error?.message || `Server menolak perubahan (HTTP ${response.status}).`;
  if (response.status === 401) return askToken('Kode akses salah atau belum diisi.');
  if (code === 'conflict') {
    state.blocked = true;
    setStatus('error', 'Tidak tersimpan: deck diubah dari tempat lain');
    return showBanner(message, [{ label: 'Muat ulang versi terbaru', onClick: () => location.reload() }]);
  }
  if (code === 'manual_edit') {
    state.blocked = true;
    setStatus('error', 'Tidak tersimpan: deck diedit di editor lain');
    return showBanner(message, [
      {
        label: 'Timpa dengan versi ini',
        onClick: () => {
          state.blocked = false;
          state.force = true;
          hideBanner();
          save();
        },
      },
      { label: 'Muat ulang', onClick: () => location.reload() },
    ]);
  }
  if (response.status >= 500 || response.status === 429) return retryLater(message);
  // The server will not accept this content; wait for the next edit.
  setStatus('error', `Tidak bisa menyimpan: ${message}`);
}

function retryLater(reason) {
  const delay = RETRY_MS[Math.min(state.retry, RETRY_MS.length - 1)];
  state.retry += 1;
  setStatus('error', `${reason} Mencoba lagi dalam ${Math.round(delay / 1000)} detik…`);
  saveTimer = setTimeout(() => save(), delay);
}

/** The server may change a layout (for example, one bullet becomes a statement). */
function mergeServerLayouts(outline) {
  if (!outline || outline.slides.length !== state.slides.length) return;
  const changed = [];
  outline.slides.forEach((saved, i) => {
    const ui = state.slides[i];
    if (ui.title.trim() !== saved.title || ui.layout === saved.layout) return;
    ui.layout = saved.layout;
    ui.image = saved.image;
    changed.push(i);
  });
  const activeId = document.activeElement?.id;
  for (const i of changed) replaceSlideCard(i, { focus: activeId });
}

let buildTimer = null;
function watchBuild(build) {
  clearTimeout(buildTimer);
  const text = (suffix) => `Tersimpan ${clock()}${suffix}`;
  if (!build || build.state === 'idle') return setStatus('saved', text(' · tampilan deck terbaru'));
  setStatus('saved', text(' · memperbarui tampilan deck…'));
  let tries = 0;
  const poll = async () => {
    if (state.dirty || state.saving) return;
    tries += 1;
    try {
      const status = await (await fetch('api/publish-status', { cache: 'no-store' })).json();
      if (status.state === 'idle') {
        return setStatus('saved', status.error ? text(` · ${status.error}`) : text(' · tampilan deck terbaru'));
      }
    } catch {
      // try again below
    }
    if (tries < 90) buildTimer = setTimeout(poll, 2000);
    else setStatus('saved', text(' · tampilan deck masih diperbarui'));
  };
  buildTimer = setTimeout(poll, 2000);
}

// ── building the form ───────────────────────────────────────────────────────
function limit(name, fallback) {
  return config.limits?.[name] ?? fallback;
}

function textField(label, value, { max, onInput, multiline = false, rows, help, id }) {
  const input = multiline
    ? el('textarea', { id, rows: rows ?? 3 })
    : el('input', { id, type: 'text', autocomplete: 'off' });
  input.value = value;
  if (max) input.maxLength = max;
  const count = max ? el('p', { class: 'field-count', 'aria-hidden': 'true' }) : null;
  const refresh = () => {
    if (!count) return;
    count.textContent = `${input.value.length}/${max}`;
    count.classList.toggle('over', input.value.length >= max);
    count.hidden = input.value.length < max * 0.7;
  };
  input.addEventListener('input', () => {
    refresh();
    onInput(input.value);
  });
  refresh();
  return el('div', { class: 'field' }, el('label', { for: id, text: label }), input, help ? el('p', { class: 'field-help', text: help }) : null, count);
}

function bulletsField(slide, id) {
  const perLine = slide.layout === 'agenda' ? limit('agendaItem', 60) : limit('bullet', 120);
  const maxLines = slide.layout === 'agenda' ? limit('agendaItems', 8) : limit('bullets', 5);
  const area = el('textarea', { id, rows: 5 });
  area.value = slide.bulletsText;
  const note = el('p', { class: 'field-count' });
  const refresh = () => {
    const rows = lines(area.value);
    const long = rows.filter((r) => r.length > perLine).length;
    const tooMany = rows.length > maxLines;
    note.textContent =
      `${rows.length} baris (maks ${maxLines}, tiap baris maks ${perLine} karakter).` +
      (long ? ` ${long} baris terlalu panjang dan akan dipotong.` : '') +
      (tooMany ? ' Baris berlebih akan dibuang.' : '');
    const over = long > 0 || tooMany;
    note.classList.toggle('over', over);
    area.classList.toggle('over', over);
  };
  area.addEventListener('input', () => {
    slide.bulletsText = area.value;
    refresh();
    touch();
  });
  refresh();
  return el('div', { class: 'field' }, el('label', { for: id, text: 'Poin (satu per baris)' }), area, note);
}

function pictureField(slide, index, id) {
  const select = el('select', { id });
  select.append(el('option', { value: '0', text: 'Tanpa gambar' }));
  for (const number of Object.keys(state.images)) {
    const usedBy = state.slides.findIndex((s, i) => i !== index && s.image === Number(number) && (s.layout === 'bullets' || s.layout === 'figure'));
    select.append(el('option', { value: number, disabled: usedBy !== -1, text: `Gambar ${number}${usedBy !== -1 ? ` (dipakai di slide ${usedBy + 1})` : ''}` }));
  }
  select.value = String(slide.image);
  const preview = el('img', { alt: '', hidden: true });
  const showPreview = async () => {
    const file = state.images[slide.image];
    preview.hidden = !file;
    if (!file) return;
    preview.alt = `Gambar ${slide.image}`;
    preview.src = await imageUrl(file);
  };
  select.addEventListener('change', () => {
    slide.image = Number(select.value);
    if (slide.layout === 'figure' && !slide.image) slide.layout = 'statement';
    touch();
    // Other slides' pickers show which pictures are taken, so redraw them all.
    renderSlides({ focus: id });
  });
  showPreview();
  const empty = slide.layout === 'figure' && !slide.image ? el('p', { class: 'hint-empty', text: 'Pilih gambar, atau ganti jenis slide.' }) : null;
  return el('div', { class: 'picture-row' }, preview, el('div', { class: 'field' }, el('label', { for: id, text: 'Gambar dari dokumen' }), select, empty));
}

async function imageUrl(file) {
  if (blobUrls.has(file)) return blobUrls.get(file);
  const response = await fetch(`api/decks/${encodeURIComponent(deckId)}/assets/${encodeURIComponent(file)}`, { headers: headers() });
  if (!response.ok) return '';
  const url = URL.createObjectURL(await response.blob());
  blobUrls.set(file, url);
  return url;
}

function tableField(slide, id) {
  const maxCols = limit('tableCols', 4);
  const maxRows = limit('tableRows', 5);
  const headerInput = el('input', {
    id: `${id}-h`,
    type: 'text',
    autocomplete: 'off',
    placeholder: 'Kolom 1 | Kolom 2 | Kolom 3',
  });
  headerInput.value = slide.tableHeaders;
  const rowsInput = el('textarea', {
    id: `${id}-r`,
    rows: 4,
    placeholder: 'Nilai A | Nilai B | Nilai C',
  });
  rowsInput.value = slide.tableRowsText;
  const note = el('p', { class: 'field-count' });
  const refresh = () => {
    const parsed = parseTableUi(slide);
    const cols = slide.tableHeaders.split('|').map((c) => c.trim()).filter(Boolean).length;
    const rows = slide.tableRowsText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).length;
    note.textContent = parsed
      ? `${Math.min(cols, maxCols)} kolom, ${Math.min(rows, maxRows)} baris (maks ${maxCols} kolom x ${maxRows} baris, pisahkan sel dengan |).`
      : `Minimal 2 kolom header dan 1 baris data (pisahkan sel dengan |).`;
    note.classList.toggle('over', !parsed || cols > maxCols || rows > maxRows);
  };
  headerInput.addEventListener('input', () => {
    slide.tableHeaders = headerInput.value;
    refresh();
    touch();
  });
  rowsInput.addEventListener('input', () => {
    slide.tableRowsText = rowsInput.value;
    refresh();
    touch();
  });
  refresh();
  return el(
    'div',
    { class: 'slide-fields' },
    el('div', { class: 'field' }, el('label', { for: `${id}-h`, text: 'Header tabel (pisahkan dengan |)' }), headerInput),
    el('div', { class: 'field' }, el('label', { for: `${id}-r`, text: 'Baris tabel (satu baris per enter, pisahkan sel dengan |)' }), rowsInput, note),
  );
}

// ── live 16:9 preview ───────────────────────────────────────────────────────
function schedulePreview() {
  if (previewRaf) return;
  previewRaf = requestAnimationFrame(() => {
    previewRaf = 0;
    renderPreview();
  });
}

function setPreviewIndex(next, { scroll = false } = {}) {
  const max = state.slides.length; // -1 = cover, 0..n-1 = slides, n = closing
  const clamped = Math.max(-1, Math.min(max, next));
  if (clamped !== previewIndex) {
    previewIndex = clamped;
    renderPreview();
  }
  if (scroll) {
    if (previewIndex === -1) {
      document.querySelector('.edit-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (previewIndex >= 0 && previewIndex < state.slides.length) {
      $('slides').children[previewIndex]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}

function renderPreview() {
  const stage = $('previewStage');
  if (!stage) return;
  const totalPages = state.slides.length + 2; // cover + slides + closing
  stage.dataset.theme = state.themeId || 'ugm-official';
  stage.className = 'lp-stage';

  $('previewPrev').disabled = previewIndex <= -1;
  $('previewNext').disabled = previewIndex >= state.slides.length;

  for (const li of $('slides').children) {
    li.classList.toggle('active-preview', previewIndex >= 0 && previewIndex < state.slides.length && Number(li.dataset.key) === state.slides[previewIndex]?.key);
  }

  if (previewIndex < 0) {
    $('previewLabel').textContent = `Sampul (1 / ${totalPages})`;
    stage.classList.add('lp-cover');
    stage.replaceChildren(
      el('div', { class: 'lp-title', text: state.title.trim() || 'Judul deck' }),
      state.subtitle.trim() ? el('div', { class: 'lp-sub', text: state.subtitle.trim() }) : null,
    );
    return;
  }

  if (previewIndex >= state.slides.length) {
    $('previewLabel').textContent = `Penutup (${totalPages} / ${totalPages})`;
    stage.classList.add('lp-cover');
    stage.replaceChildren(
      el('div', { class: 'lp-title', text: 'Terima Kasih' }),
      el('div', { class: 'lp-sub', text: state.title.trim() || 'Judul deck' }),
    );
    return;
  }

  const slide = state.slides[previewIndex];
  $('previewLabel').textContent = `Slide ${previewIndex + 2} / ${totalPages} (${LAYOUTS[slide.layout] || slide.layout})`;
  if (slide.layout === 'section') {
    stage.classList.add('lp-section');
    stage.replaceChildren(
      slide.eyebrow.trim() ? el('div', { class: 'lp-eyebrow', text: slide.eyebrow.trim() }) : null,
      el('div', { class: 'lp-title', text: slide.title.trim() || 'Judul bagian' }),
      slide.body.trim() ? el('div', { class: 'lp-sub', text: slide.body.trim() }) : null,
    );
    return;
  }

  const children = [
    slide.eyebrow.trim() ? el('div', { class: 'lp-eyebrow', text: slide.eyebrow.trim() }) : null,
    el('div', { class: 'lp-title', text: slide.title.trim() || 'Judul slide' }),
  ];

  const makeImg = (imageNum) => {
    const file = state.images[imageNum];
    if (!file) return null;
    const img = el('img', { alt: `Gambar ${imageNum}` });
    if (blobUrls.has(file)) {
      img.src = blobUrls.get(file);
    } else {
      imageUrl(file).then((url) => {
        if (url) img.src = url;
      });
    }
    return el('div', { class: 'lp-img-wrap' }, img);
  };

  if (slide.layout === 'agenda') {
    const list = el(
      'ol',
      { class: 'lp-list lp-agenda' },
      ...lines(slide.bulletsText)
        .slice(0, limit('agendaItems', 8))
        .map((item, i) => el('li', {}, el('span', { class: 'lp-num', text: String(i + 1).padStart(2, '0') }), el('span', { text: item }))),
    );
    children.push(list);
  } else if (slide.layout === 'cards') {
    const cards = slide.cards.filter((c) => c.heading.trim() || c.body.trim()).slice(0, 3);
    children.push(
      el(
        'div',
        { class: 'lp-cards' },
        ...cards.map((c) =>
          el('div', { class: 'lp-card' }, el('div', { class: 'lp-card-h', text: c.heading.trim() || 'Kartu' }), el('div', { text: c.body.trim() })),
        ),
      ),
    );
  } else if (slide.layout === 'table') {
    const parsed = parseTableUi(slide);
    if (parsed) {
      const cols = Math.min(parsed.headers.length, limit('tableCols', 4));
      const tbl = el(
        'table',
        { class: 'lp-table' },
        el('thead', {}, el('tr', {}, ...parsed.headers.slice(0, cols).map((h) => el('th', { text: h })))),
        el(
          'tbody',
          {},
          ...parsed.rows
            .slice(0, limit('tableRows', 5))
            .map((r) => el('tr', {}, ...Array.from({ length: cols }, (_, i) => el('td', { text: r[i] || '' })))),
        ),
      );
      children.push(tbl);
    }
    if (slide.body.trim()) children.push(el('div', { class: 'lp-cap', text: slide.body.trim() }));
  } else if (slide.layout === 'statement') {
    children.push(el('div', { class: 'lp-rule' }), el('div', { class: 'lp-statement', text: slide.body.trim() }));
  } else if (slide.layout === 'figure') {
    const imgWrap = makeImg(slide.image);
    if (imgWrap) children.push(imgWrap);
    if (slide.body.trim()) children.push(el('div', { class: 'lp-cap', text: slide.body.trim() }));
  } else {
    const list = el(
      'ul',
      { class: 'lp-list' },
      ...lines(slide.bulletsText)
        .slice(0, limit('bullets', 5))
        .map((item) => el('li', {}, el('span', { class: 'lp-dot' }), el('span', { text: item }))),
    );
    const imgWrap = slide.image ? makeImg(slide.image) : null;
    if (imgWrap) children.push(el('div', { class: 'lp-split' }, list, imgWrap));
    else children.push(list);
  }

  stage.replaceChildren(...children.filter(Boolean));
}

function slideCard(slide, index) {
  const p = `s${slide.key}`;
  const total = state.slides.length;
  const hasImages = Object.keys(state.images).length > 0;

  const name = el('span', { class: 'slide-name', text: slide.title.trim() || 'Judul belum diisi' });
  name.classList.toggle('empty', !slide.title.trim());

  const layoutSelect = el('select', { 'aria-label': `Jenis slide ${index + 1}` });
  for (const [value, label] of Object.entries(LAYOUTS)) {
    if (value === 'figure' && !hasImages) continue;
    layoutSelect.append(el('option', { value, text: label }));
  }
  layoutSelect.value = slide.layout;
  layoutSelect.addEventListener('change', () => {
    slide.layout = layoutSelect.value;
    touch();
    replaceSlideCard(index, { focus: `${p}-layout` });
  });
  layoutSelect.id = `${p}-layout`;

  const fields = [
    textField('Label bagian', slide.eyebrow, { id: `${p}-eyebrow`, max: limit('eyebrow', 40), onInput: (v) => ((slide.eyebrow = v), touch()) }),
    textField('Judul slide', slide.title, {
      id: `${p}-title`,
      max: limit('title', 80),
      onInput: (v) => {
        slide.title = v;
        name.textContent = v.trim() || 'Judul belum diisi';
        name.classList.toggle('empty', !v.trim());
        touch();
      },
    }),
  ];

  if (slide.layout === 'agenda' || slide.layout === 'bullets') fields.push(bulletsField(slide, `${p}-bullets`));
  if (slide.layout === 'bullets' && hasImages) fields.push(pictureField(slide, index, `${p}-image`));
  if (slide.layout === 'section') {
    fields.push(textField('Kalimat pembuka (opsional)', slide.body, { id: `${p}-body`, max: limit('subtitle', 160), onInput: (v) => ((slide.body = v), touch()) }));
  }
  if (slide.layout === 'statement') {
    fields.push(textField('Isi pernyataan', slide.body, { id: `${p}-body`, max: limit('body', 330), multiline: true, rows: 4, onInput: (v) => ((slide.body = v), touch()) }));
  }
  if (slide.layout === 'figure') {
    fields.push(pictureField(slide, index, `${p}-image`));
    fields.push(textField('Keterangan gambar (opsional)', slide.body, { id: `${p}-body`, max: limit('caption', 140), onInput: (v) => ((slide.body = v), touch()) }));
  }
  if (slide.layout === 'table') {
    fields.push(tableField(slide, `${p}-table`));
    fields.push(textField('Keterangan tabel (opsional)', slide.body, { id: `${p}-body`, max: limit('caption', 140), onInput: (v) => ((slide.body = v), touch()) }));
  }
  if (slide.layout === 'cards') {
    slide.cards.forEach((card, i) => {
      fields.push(
        el(
          'fieldset',
          { class: 'card-pair' },
          el('legend', { text: `Kartu ${i + 1}` }),
          textField('Judul kartu', card.heading, { id: `${p}-c${i}h`, max: limit('cardHeading', 44), onInput: (v) => ((card.heading = v), touch()) }),
          textField('Isi kartu', card.body, { id: `${p}-c${i}b`, max: limit('cardBody', 170), multiline: true, rows: 3, onInput: (v) => ((card.body = v), touch()) }),
        ),
      );
    });
  }
  fields.push(
    textField('Catatan pembicara (opsional)', slide.notes, {
      id: `${p}-notes`,
      max: limit('notes', 1200),
      multiline: true,
      rows: 3,
      onInput: (v) => ((slide.notes = v), touch()),
    }),
  );

  return el(
    'li',
    {
      class: 'slide-card',
      'data-key': slide.key,
      onfocusin: () => setPreviewIndex(index),
      onclick: (event) => {
        if (!event.target.closest('.icon-btn')) setPreviewIndex(index);
      },
    },
    el(
      'div',
      { class: 'slide-head' },
      el('span', { class: 'slide-num', 'aria-hidden': 'true', text: String(index + 1) }),
      name,
      layoutSelect,
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Naikkan slide ${index + 1}`, disabled: index === 0, onclick: () => move(index, -1), text: '↑' }),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Turunkan slide ${index + 1}`, disabled: index === total - 1, onclick: () => move(index, 1), text: '↓' }),
      el('button', { class: 'icon-btn danger', type: 'button', 'aria-label': `Hapus slide ${index + 1}`, disabled: total === 1, onclick: () => remove(index), text: '✕' }),
    ),
    el('div', { class: 'slide-fields' }, fields),
  );
}

function replaceSlideCard(index, { focus } = {}) {
  const list = $('slides');
  const existing = list.children[index];
  const slide = state.slides[index];
  if (!existing || !slide) return renderSlides({ focus });
  existing.replaceWith(slideCard(slide, index));
  renderPreview();
  if (focus) $(focus)?.focus();
}

function renderSlides({ focus } = {}) {
  $('slides').replaceChildren(...state.slides.map(slideCard));
  renderPreview();
  if (focus) $(focus)?.focus();
}

function move(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= state.slides.length) return;
  const [slide] = state.slides.splice(index, 1);
  state.slides.splice(target, 0, slide);
  touch();
  renderSlides();
  const buttons = $('slides').children[target].querySelectorAll('.icon-btn');
  (delta < 0 ? buttons[0] : buttons[1]).focus();
}

function remove(index) {
  const [gone] = state.slides.splice(index, 1);
  touch();
  renderSlides();
  ($('slides').children[Math.min(index, state.slides.length - 1)]?.querySelector('select') ?? $('addSlide')).focus();
  showBanner(`Slide ${index + 1} dihapus.`, [
    {
      label: 'Urungkan',
      onClick: () => {
        state.slides.splice(index, 0, gone);
        hideBanner();
        touch();
        renderSlides();
      },
    },
  ], 'info');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideBanner, 10000);
}

function addSlide() {
  if (state.slides.length >= limit('maxSlides', 18)) {
    return showBanner(`Satu deck maksimal ${limit('maxSlides', 18)} slide isi.`, [], 'info');
  }
  const slide = emptyUiSlide('bullets');
  state.slides.push(slide);
  renderSlides({ focus: `s${slide.key}-title` });
  $(`s${slide.key}-title`).scrollIntoView({ block: 'center' });
  // An untitled slide is not saved yet; the title field says so. Nothing to send.
}

function fillDeck(data, { draft } = {}) {
  state.rev = data.rev;
  state.themeId = draft?.themeId ?? data.themeId;
  const outline = draft?.outline ?? data.outline;
  state.title = outline.title;
  state.subtitle = outline.subtitle ?? '';
  state.slides = outline.slides.map(toUi);
  state.images = data.images ?? {};
  $('deckTitle').value = state.title;
  $('deckSubtitle').value = state.subtitle;
  const select = $('deckTheme');
  select.replaceChildren(...config.themes.map((t) => el('option', { value: t.id, text: t.label })));
  select.value = state.themeId;
  renderSlides();
}

// ── loading ─────────────────────────────────────────────────────────────────
function askToken(error) {
  if ($('loading')) $('loading').hidden = true;
  $('editor').hidden = true;
  $('gate').hidden = false;
  $('gateError').hidden = !error;
  $('gateError').textContent = error || '';
  $('gateToken').focus();
  setStatus('idle', '');
}

function fatal(message) {
  if ($('loading')) $('loading').hidden = true;
  $('editor').hidden = true;
  $('gate').hidden = true;
  $('fatal').textContent = message;
  $('fatal').hidden = false;
  setStatus('idle', '');
}

async function load() {
  if ($('loading')) $('loading').hidden = false;
  if (!/^[a-z0-9-]+$/.test(deckId)) return fatal('Alamat ini tidak menyebut deck yang mau diedit. Buka halaman edit dari daftar deck atau dari hasil unggahan.');
  try {
    config = { ...config, ...(await (await fetch('api/config', { cache: 'no-store' })).json()) };
  } catch {
    return fatal('Server Slidoo tidak bisa dihubungi. Muat ulang halaman ini setelah server berjalan.');
  }
  config.limits = { ...config.limits, maxSlides: (config.maxPages ?? 20) - 2 };
  if (config.homeUrl) {
    $('homeLink').href = config.homeUrl;
    if ($('brandLink')) $('brandLink').href = config.homeUrl;
  }
  $('openDeck').href = `${config.homeUrl}s/${deckId}`;
  if (config.authRequired && !token) return askToken();

  let response;
  try {
    response = await fetch(`api/decks/${encodeURIComponent(deckId)}/outline`, { headers: headers(), cache: 'no-store' });
  } catch {
    return fatal('Server Slidoo tidak bisa dihubungi. Muat ulang halaman ini setelah server berjalan.');
  }
  if (response.status === 401) return askToken(token ? 'Kode akses salah.' : '');
  const body = await response.json().catch(() => null);
  if (!response.ok) return fatal(body?.error?.message || `Deck tidak bisa dimuat (HTTP ${response.status}).`);

  if ($('loading')) $('loading').hidden = true;
  $('gate').hidden = true;
  $('fatal').hidden = true;
  $('editor').hidden = false;
  state.initial = structuredClone(body.outline);

  let draft = null;
  try {
    draft = JSON.parse(localStorage.getItem(draftKey()) || 'null');
  } catch {
    draft = null;
  }
  const restore = draft && draft.rev === body.rev && JSON.stringify(draft.outline) !== JSON.stringify(body.outline);
  if (!restore) clearDraft();
  fillDeck(body, { draft: restore ? draft : null });
  if (!body.pristine) {
    showBanner('Deck ini pernah diedit manual di editor open-slide. Menyimpan dari halaman ini akan menimpa perubahan itu, dan kamu akan diminta memastikan dulu.', [], 'info');
  }
  if (restore) {
    showBanner('Perubahan yang belum tersimpan dari sesi sebelumnya dipulihkan dan sedang disimpan.', [], 'info');
    touch();
  } else {
    setStatus('saved', 'Semua perubahan tersimpan');
  }
}

// ── wiring ──────────────────────────────────────────────────────────────────
$('deckTitle').addEventListener('focus', () => setPreviewIndex(-1));
$('deckSubtitle').addEventListener('focus', () => setPreviewIndex(-1));
$('deckTitle').addEventListener('input', (e) => ((state.title = e.target.value), touch()));
$('deckSubtitle').addEventListener('input', (e) => ((state.subtitle = e.target.value), touch()));
$('deckTheme').addEventListener('change', (e) => ((state.themeId = e.target.value), touch()));
$('previewPrev').addEventListener('click', () => setPreviewIndex(previewIndex - 1, { scroll: true }));
$('previewNext').addEventListener('click', () => setPreviewIndex(previewIndex + 1, { scroll: true }));
$('addSlide').addEventListener('click', addSlide);

$('duplicate').addEventListener('click', async () => {
  const btn = $('duplicate');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Menduplikat...';
  try {
    const res = await fetch(`api/decks/${encodeURIComponent(deckId)}/duplicate`, {
      method: 'POST',
      headers: headers(),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      showBanner(body?.error?.message || `Gagal menduplikat deck (HTTP ${res.status}).`);
      return;
    }
    location.href = `sunting-teks?deck=${encodeURIComponent(body.id)}`;
  } catch {
    showBanner('Koneksi bermasalah saat menduplikat deck.');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

$('printPdf').addEventListener('click', async () => {
  const btn = $('printPdf');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Menyiapkan PDF...';
  try {
    if (state.dirty && !state.blocked) await save();
    const res = await fetch(`api/decks/${encodeURIComponent(deckId)}/print`, { headers: headers(), cache: 'no-store' });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      showBanner(body?.error?.message || `Gagal membuat halaman cetak (HTTP ${res.status}).`);
      return;
    }
    const html = await res.text();
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html; charset=utf-8' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showBanner('Koneksi bermasalah saat menyiapkan halaman cetak.');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});
$('restore').addEventListener('click', () => {
  if (!state.initial) return;
  showBanner(
    'Kembalikan semua teks ke versi saat halaman ini dibuka? Perubahan sesudahnya akan hilang.',
    [
      {
        label: 'Ya, kembalikan',
        onClick: () => {
          state.title = state.initial.title;
          state.subtitle = state.initial.subtitle ?? '';
          state.slides = state.initial.slides.map(toUi);
          $('deckTitle').value = state.title;
          $('deckSubtitle').value = state.subtitle;
          hideBanner();
          renderSlides();
          touch();
        },
      },
      { label: 'Batal', onClick: hideBanner },
    ],
    'info',
  );
});
$('gate').addEventListener('submit', (event) => {
  event.preventDefault();
  token = $('gateToken').value.trim();
  if (!token) return;
  sessionStorage.setItem(TOKEN_KEY, token);
  if (state.dirty) {
    $('gate').hidden = true;
    $('editor').hidden = false;
    save();
  } else {
    load();
  }
});

window.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    save();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.dirty && !state.blocked) save({ keepalive: true });
});
window.addEventListener('beforeunload', (event) => {
  if (!state.dirty && !state.saving) return;
  if (state.dirty && !state.blocked) save({ keepalive: true });
  event.preventDefault();
  event.returnValue = '';
});

load();
