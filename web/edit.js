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
    body: '',
    notes: '',
    image: 0,
  };
}

function toUi(slide) {
  const ui = emptyUiSlide(slide.layout);
  ui.eyebrow = slide.eyebrow ?? '';
  ui.title = slide.title ?? '';
  ui.bulletsText = (slide.bullets ?? []).join('\n');
  (slide.cards ?? []).slice(0, 3).forEach((card, i) => (ui.cards[i] = { heading: card.heading, body: card.body }));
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
  let changed = false;
  outline.slides.forEach((saved, i) => {
    const ui = state.slides[i];
    if (ui.title.trim() !== saved.title || ui.layout === saved.layout) return;
    ui.layout = saved.layout;
    ui.image = saved.image;
    changed = true;
  });
  if (changed) renderSlides({ focus: document.activeElement?.id });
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
    renderSlides({ focus: `${p}-layout` });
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
    { class: 'slide-card', 'data-key': slide.key },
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

function renderSlides({ focus } = {}) {
  $('slides').replaceChildren(...state.slides.map(slideCard));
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
  $('editor').hidden = true;
  $('gate').hidden = false;
  $('gateError').hidden = !error;
  $('gateError').textContent = error || '';
  $('gateToken').focus();
  setStatus('idle', '');
}

function fatal(message) {
  $('editor').hidden = true;
  $('gate').hidden = true;
  $('fatal').textContent = message;
  $('fatal').hidden = false;
  setStatus('idle', '');
}

async function load() {
  if (!/^[a-z0-9-]+$/.test(deckId)) return fatal('Alamat ini tidak menyebut deck yang mau diedit. Buka halaman edit dari daftar deck atau dari hasil unggahan.');
  try {
    config = { ...config, ...(await (await fetch('api/config', { cache: 'no-store' })).json()) };
  } catch {
    return fatal('Server Slidoo tidak bisa dihubungi. Muat ulang halaman ini setelah server berjalan.');
  }
  config.limits = { ...config.limits, maxSlides: (config.maxPages ?? 20) - 2 };
  if (config.homeUrl) $('homeLink').href = config.homeUrl;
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
$('deckTitle').addEventListener('input', (e) => ((state.title = e.target.value), touch()));
$('deckSubtitle').addEventListener('input', (e) => ((state.subtitle = e.target.value), touch()));
$('deckTheme').addEventListener('change', (e) => ((state.themeId = e.target.value), touch()));
$('addSlide').addEventListener('click', addSlide);
$('restore').addEventListener('click', () => {
  if (!state.initial || !confirm('Kembalikan semua teks ke versi saat halaman ini dibuka? Perubahan sesudahnya akan hilang.')) return;
  state.title = state.initial.title;
  state.subtitle = state.initial.subtitle ?? '';
  state.slides = state.initial.slides.map(toUi);
  $('deckTitle').value = state.title;
  $('deckSubtitle').value = state.subtitle;
  renderSlides();
  touch();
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
