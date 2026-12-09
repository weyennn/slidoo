import { timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { DEFAULT_STYLE, FORMATS, MAX_PAGES, MIN_PAGES, PAGE_OPTIONS, STYLES, THEMES } from './config.mjs';
import { assertDeckOwner, deckAssetPath, describeDeck, duplicateDeck, loadDeck, saveDeck } from './outline-edit.mjs';
import { UserError } from './errors.mjs';
import { extensionOf } from './extract.mjs';
import {
  AuthError,
  COOKIES,
  STATE_AGE_SECONDS,
  clearCookieHeader,
  cookieHeader,
  finishLogin,
  loadAuthConfig,
  readSession,
  safeNext,
  sessionCookie,
  startLogin,
} from './auth.mjs';
import { deckVisibleTo, isDeckId, listDecks, removeDeck } from './deck.mjs';
import { JobRunner } from './jobs.mjs';
import { DEFAULT_LANGUAGE, LANGUAGES } from './language.mjs';
import { LIMITS } from './outline.mjs';
import { renderPrintHtml } from './print.mjs';
import { Publisher } from './publish.mjs';
import { RetentionSweeper } from './retention.mjs';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
};

// The upload page loads only its own script, stylesheet and fonts.
const UPLOAD_CSP = "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
// Ikon Slidoo. Logo dan favicon open-slide bawaan dijawab dengan ikon ini juga.
const SLIDOO_ICON = (await import('node:fs')).readFileSync(new URL('../../web/slidoo-icon.svg', import.meta.url));
const SLIDOO_ICON_RE = /^(?:slidoo-icon\.svg|favicon\.ico|assets\/(?:open-slide|favicon)-[\w-]+\.(?:png|ico))$/;
const UPLOAD_FILES = {
  upload: 'upload.html',
  'upload.css': 'upload.css',
  'upload.js': 'upload.js',
  'sunting-teks': 'edit.html',
  'edit.css': 'edit.css',
  'edit.js': 'edit.js',
};
const EDIT_BODY_LIMIT = 300 * 1024;
const EDIT_ROUTE_RE = /^api\/decks\/([^/]+)\/(outline|duplicate|print|assets\/[^/]+)$/;
const PRINT_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'";

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

function sendError(res, error) {
  sendJson(res, error.status, { error: { code: error.code, message: error.message } });
}

async function sendFile(req, res, file, headers = {}) {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const etag = `W/"${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}"`;
  const base = {
    'Content-Type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    ETag: etag,
    ...headers,
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, base);
    res.end();
    return true;
  }
  res.writeHead(200, { ...base, 'Content-Length': stat.size });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  return true;
}

/** Resolve `relative` inside `root`, or null if it would escape it. */
function resolveInside(root, relative) {
  const file = path.resolve(root, relative);
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

function formatLimit(limit) {
  return limit >= 1024 * 1024 ? `${Math.floor(limit / 1024 / 1024)} MB` : `${Math.max(1, Math.floor(limit / 1024))} KB`;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const tooLarge = () =>
      new UserError(`Data terlalu besar. Maksimal ${formatLimit(limit)}.`, {
        status: 413,
        code: 'too_large',
      });
    if (Number(req.headers['content-length']) > limit) return reject(tooLarge());
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.removeAllListeners('data');
        req.resume();
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function tokensMatch(given, expected) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * @param {ReturnType<import('./config.mjs').loadConfig>} config
 */
export function createApp(config, log = console) {
  const publisher = new Publisher(config, log);
  const jobs = new JobRunner(config, publisher, log);
  const retention = new RetentionSweeper(config, publisher, log);
  const webDir = path.join(config.root, 'web');
  const fontsDir = path.join(config.root, 'assets', 'fonts');
  /** @type {Map<string, number[]>} upload times per client */
  const recentUploads = new Map();
  /** @type {Map<string, number[]>} edit save times per client */
  const recentEdits = new Map();

  function clientKey(req) {
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
    return forwarded || req.socket.remoteAddress || 'unknown';
  }

  function enforceRateLimit(bucket, req, limit, message) {
    const key = clientKey(req);
    const since = Date.now() - 60 * 60 * 1000;
    const times = (bucket.get(key) ?? []).filter((t) => t > since);
    if (times.length >= limit) {
      throw new UserError(message, {
        status: 429,
        code: 'rate_limited',
      });
    }
    times.push(Date.now());
    bucket.set(key, times);
    if (bucket.size > 5000) {
      for (const [k, v] of bucket) if (v.every((t) => t <= since)) bucket.delete(k);
    }
  }

  function checkRateLimit(req) {
    enforceRateLimit(
      recentUploads,
      req,
      config.rateLimitPerHour,
      'Terlalu banyak unggahan dalam satu jam terakhir. Coba lagi nanti.',
    );
  }

  function checkEditRateLimit(req) {
    enforceRateLimit(
      recentEdits,
      req,
      config.editRateLimitPerHour ?? 120,
      'Terlalu banyak perubahan dalam satu jam terakhir. Coba lagi nanti.',
    );
  }

  function publicConfig() {
    return {
      maxUploadBytes: config.maxUploadBytes,
      formats: FORMATS,
      themes: THEMES,
      languages: LANGUAGES,
      defaultLanguage: DEFAULT_LANGUAGE,
      styles: STYLES,
      defaultStyle: DEFAULT_STYLE,
      pageOptions: PAGE_OPTIONS,
      minPages: MIN_PAGES,
      maxPages: MAX_PAGES,
      maxTitleLength: LIMITS.deckTitle,
      limits: LIMITS,
      ai: config.ai.enabled,
      retentionDays: config.retentionDays,
      documentReader: config.docling.enabled,
      authRequired: Boolean(config.uploadToken),
      homeUrl: config.appUrl,
    };
  }

  /** Uploading and editing share one gate: the access code, when one is set. */
  function requireAccess(req) {
    if (!config.uploadToken) return;
    const given = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!tokensMatch(given, config.uploadToken)) {
      throw new UserError('Kode akses salah atau belum diisi.', { status: 401, code: 'unauthorized' });
    }
  }

  async function editDeck(req, res, [, id, target]) {
    requireAccess(req);
    await assertDeckOwner(config.root, id, currentUser(req)?.email ?? null);
    if (target === 'duplicate') {
      if (req.method !== 'POST') {
        return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Gunakan POST.' } }, { Allow: 'POST' });
      }
      checkRateLimit(req);
      const created = await duplicateDeck(config.root, id);
      publisher.requestBuild();
      return sendJson(res, 201, { ...created, build: publisher.rebuildStatus });
    }
    if (target === 'outline' && req.method === 'PUT') {
      checkEditRateLimit(req);
      let body;
      try {
        body = JSON.parse((await readBody(req, EDIT_BODY_LIMIT)).toString('utf8'));
      } catch (error) {
        if (error instanceof UserError) throw error;
        throw new UserError('Isi perubahan tidak valid.', { code: 'bad_json' });
      }
      if (!body || typeof body !== 'object' || !Number.isInteger(body.rev) || typeof body.outline !== 'object') {
        throw new UserError('Isi perubahan tidak valid.', { code: 'bad_json' });
      }
      const saved = await saveDeck(config.root, id, {
        outline: body.outline,
        themeId: body.themeId,
        rev: body.rev,
        force: body.force === true,
      });
      publisher.requestBuild();
      return sendJson(res, 200, { ...saved, build: publisher.rebuildStatus });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Metode tidak didukung.' } }, { Allow: target === 'outline' ? 'GET, PUT' : 'GET' });
    }
    if (target === 'outline') {
      return sendJson(res, 200, { ...describeDeck(id, await loadDeck(config.root, id)), build: publisher.rebuildStatus });
    }
    if (target === 'print') {
      const deck = await loadDeck(config.root, id);
      const html = await renderPrintHtml(config.root, id, deck.data);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store',
        'Content-Security-Policy': PRINT_CSP,
      });
      return res.end(req.method === 'HEAD' ? undefined : html);
    }
    await loadDeck(config.root, id); // only Slidoo's own decks expose pictures
    const file = deckAssetPath(config.root, id, target.slice('assets/'.length));
    if (file && (await sendFile(req, res, file, { 'Cache-Control': 'private, max-age=300' }))) return;
    throw new UserError('Gambar tidak ditemukan.', { status: 404, code: 'not_found' });
  }

  async function createDeck(req, res, url) {
    requireAccess(req);

    // Requiring a custom header keeps other sites from posting here: a
    // cross-origin request with it needs a CORS preflight, which is never granted.
    const rawName = req.headers['x-filename'];
    if (typeof rawName !== 'string' || !rawName) {
      throw new UserError('Nama file tidak dikirim.', { code: 'missing_filename' });
    }
    let filename;
    try {
      filename = path.basename(decodeURIComponent(rawName).replace(/\\/g, '/')).slice(-200);
    } catch {
      throw new UserError('Nama file tidak valid.', { code: 'bad_filename' });
    }
    if (!FORMATS.some((f) => f.ext === extensionOf(filename))) {
      throw new UserError(
        `Format file tidak didukung. Gunakan ${FORMATS.map((f) => f.label).join(', ')}.`,
        { status: 415, code: 'unsupported_format' },
      );
    }

    const themeId = url.searchParams.get('theme') ?? THEMES[0].id;
    const { isCustomId, getCustomTheme } = await import('./themes.mjs');
    if (isCustomId(themeId)) {
      // A custom theme only counts if it belongs to the person uploading.
      if (!(await getCustomTheme(config.root, currentUser(req)?.email, themeId))) {
        throw new UserError('Tema tidak ditemukan.', { status: 404, code: 'bad_theme' });
      }
    } else if (!THEMES.some((t) => t.id === themeId)) {
      throw new UserError('Tema tidak dikenal.', { code: 'bad_theme' });
    }

    const pagesParam = url.searchParams.get('pages') ?? 'auto';
    let pages = null;
    if (pagesParam !== 'auto') {
      pages = Number(pagesParam);
      if (!Number.isInteger(pages) || pages < MIN_PAGES || pages > MAX_PAGES) {
        throw new UserError(`Jumlah halaman harus antara ${MIN_PAGES} dan ${MAX_PAGES}.`, { code: 'bad_pages' });
      }
    }

    const lang = url.searchParams.get('lang') ?? DEFAULT_LANGUAGE;
    if (!LANGUAGES.some((l) => l.id === lang)) throw new UserError('Bahasa slide tidak dikenal.', { code: 'bad_lang' });

    const style = url.searchParams.get('style') ?? DEFAULT_STYLE;
    if (!STYLES.some((s) => s.id === style)) throw new UserError('Gaya presentasi tidak dikenal.', { code: 'bad_style' });

    const title = (url.searchParams.get('title') ?? '').replace(/\s+/g, ' ').trim();
    if (title.length > LIMITS.deckTitle) {
      throw new UserError(`Judul maksimal ${LIMITS.deckTitle} karakter.`, { code: 'bad_title' });
    }

    if (jobs.full) {
      throw new UserError('Server sedang sibuk menyusun deck lain. Coba lagi sebentar lagi.', {
        status: 503,
        code: 'busy',
      });
    }
    checkRateLimit(req);

    const buffer = await readBody(req, config.maxUploadBytes);
    if (buffer.length === 0) throw new UserError('File kosong.', { code: 'empty_file' });

    // The deck belongs to whoever uploaded it; without auth there is no owner
    // and the deck stays shared.
    // A daily cap per person, kept in the database so it survives a restart.
    const uploader = currentUser(req)?.email;
    if (uploader) {
      const { openStore } = await import('./db.mjs');
      openStore(config.root).take(uploader, 'unggah', Number(process.env.SLIDOO_DAILY_UPLOADS ?? 20) || 0);
    }
    const jobId = jobs.submit({ buffer, filename, themeId, pages, title, lang, style, owner: currentUser(req)?.email ?? null });
    sendJson(res, 202, { jobId });
  }

  /**
   * Remove one deck folder. Ids are validated strictly, so a request can only
   * ever name a folder directly under `slides/`; the site is rebuilt so the
   * deleted deck disappears from the deck list too.
   */
  async function deleteDeck(req, res, rawId) {
    let id;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      throw new UserError('Nama deck tidak valid.', { code: 'bad_deck_id' });
    }
    if (!isDeckId(id)) throw new UserError('Nama deck tidak valid.', { code: 'bad_deck_id' });
    const decks = await listDecks(config.root);
    if (!decks.includes(id)) {
      throw new UserError('Deck tidak ditemukan.', { status: 404, code: 'not_found' });
    }
    // Someone else's deck answers exactly like a missing one, so the API never
    // reveals that a deck with that id exists.
    if (auth.enabled && !(await deckVisibleTo(config.root, id, currentUser(req)?.email))) {
      throw new UserError('Deck tidak ditemukan.', { status: 404, code: 'not_found' });
    }
    // Only the owner may delete. A deck without an owner is shared with everyone,
    // so nobody can remove it from the page.
    if (auth.enabled) {
      const { deckOwner } = await import('./deck.mjs');
      const owner = await deckOwner(config.root, id);
      if (!owner) throw new UserError('Deck bersama tidak bisa dihapus dari sini.', { status: 403, code: 'shared_deck' });
      if (owner !== String(currentUser(req)?.email ?? '').trim().toLowerCase()) {
        throw new UserError('Deck tidak ditemukan.', { status: 404, code: 'not_found' });
      }
    }
    await removeDeck(config.root, id);
    log.info(`[deck] removed slides/${id}`);
    try {
      const { openStore } = await import('./db.mjs');
      const store = openStore(config.root);
      await store.syncDecks(config.root);
      store.record(currentUser(req)?.email, 'hapus', id);
    } catch (error) {
      log.warn('[deck] index update failed: ' + (error && error.message));
    }
    try {
      // The deck is already gone; rebuild in the background so the answer need not wait.
      publisher.version = (publisher.version ?? 0) + 1;
      publisher.pending = (publisher.pending ?? 0) + 1;
      publisher.publish().catch((error) => log.error('[delete] rebuild failed:', error)).finally(() => { publisher.pending -= 1; });
    } catch (error) {
      // The deck is gone either way; report that the site could not be rebuilt
      // instead of pretending the removal failed.
      log.error('[deck] rebuild after delete failed:', error);
      return sendJson(res, 200, { id, removed: true, rebuilt: false });
    }
    return sendJson(res, 200, { id, removed: true, rebuilt: 'pending' });
  }

  // ---- Masuk dengan Google -------------------------------------------------
  // Login mati kecuali server diberi kredensial lengkap, jadi memasang kode ini
  // tidak mengubah perilaku deployment yang belum dikonfigurasi.
  const auth = loadAuthConfig(process.env);
  const secureCookies = process.env.SLIDOO_COOKIE_SECURE === '1' || config.base.startsWith('https://');

  function parsedCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
      const index = part.indexOf('=');
      if (index < 0) continue;
      out[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
    return out;
  }

  /** Pengguna yang sedang login, atau null. */
  // slidoo-login-portal
// Portal masuk. Seluruh aplikasi berada di balik ini: tanpa sesi, pengunjung
// hanya melihat halaman ini. Karena aplikasi tidak pernah dimuat tanpa sesi,
// daftar deck juga tidak pernah dimuat, sehingga tidak ada deck milik orang
// lain yang bocor sebagai pratinjau rusak.
const LOGIN_PORTAL = (base) => `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Masuk - Slidoo</title>
<link rel="icon" type="image/svg+xml" href="${base}slidoo-icon.svg">
<style>
  *,::before,::after{box-sizing:border-box}
  :root{
    --brand:#01416b; --brand-dark:#012f4e; --ink:#0e2841; --muted:#5a6b7c;
    --line:#dce5ec; --accent:#fdd402;
  }
  html,body{height:100%}
  body{
    margin:0; display:flex; align-items:center; justify-content:center; padding:24px;
    background:radial-gradient(1200px 600px at 50% -10%, #eaf2f8 0%, #f7f9fb 55%, #f7f9fb 100%);
    color:var(--ink); font:400 16px/1.6 'Gama Sans',Arial,Helvetica,sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  .card{
    width:100%; max-width:440px; text-align:center; background:#fff;
    border:1px solid var(--line); border-radius:20px; padding:44px 36px 34px;
    box-shadow:0 1px 2px rgba(1,65,107,.04), 0 18px 48px rgba(1,65,107,.10);
  }
  .logo{height:44px;width:44px;border-radius:13px;display:block;margin:0 auto 20px;
    box-shadow:0 4px 14px rgba(1,65,107,.16)}
  h1{margin:0 0 6px;font-size:23px;line-height:1.25;letter-spacing:-.015em;font-weight:700}
  .sub{margin:0 auto 28px;max-width:32ch;color:var(--muted);font-size:15px}
  .go{
    display:flex;align-items:center;justify-content:center;gap:11px;width:100%;
    padding:14px 22px;border-radius:999px;background:var(--brand);color:#fff;
    text-decoration:none;font-weight:700;font-size:15px;
    transition:background .15s ease, transform .15s ease;
  }
  .go:hover{background:var(--brand-dark)}
  .go:active{transform:translateY(1px)}
  .go:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
  .go svg{flex:none}
  .err{
    margin:18px 0 0;padding:11px 14px;border-radius:10px;text-align:left;
    background:#fdecec;border:1px solid #f5c6c4;color:#8c1d18;font-size:13.5px;font-weight:700;
  }
  .note{margin:24px 0 0;color:var(--muted);font-size:13.5px;line-height:1.55}
  .note strong{color:var(--ink)}
  .rule{height:1px;background:var(--line);margin:22px 0 18px}
  .foot{margin:0;color:#93a1af;font-size:12.5px}
  @media (max-width:420px){
    .card{padding:34px 22px 26px;border-radius:16px}
    h1{font-size:20px}
  }
  @media (prefers-reduced-motion: reduce){ *{transition:none !important} }
</style>
</head>
<body>
  <main class="card">
    <img class="logo" src="${base}slidoo-icon.svg" alt="" aria-hidden="true">
    <h1>Masuk ke Slidoo</h1>
    <p class="sub">Buat dan kelola slide dari dokumen Anda dengan akun Google UGM.</p>
    <a class="go" href="${base}api/auth/login?next=${encodeURIComponent(base)}">
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
        <path fill="#fff" d="M44.5 20H24v8.5h11.8C34.7 33.4 30 36.5 24 36.5c-6.9 0-12.5-5.6-12.5-12.5S17.1 11.5 24 11.5c3.1 0 5.9 1.1 8.1 3l6-6C34.5 5.1 29.5 3 24 3 12.4 3 3 12.4 3 24s9.4 21 21 21c12.1 0 20.5-8.5 20.5-20.5 0-1.5-.2-3-.3-4.5z"/>
      </svg>
      Masuk dengan Google
    </a>
    <p class="err" id="err" hidden></p>
    <p class="note">Hanya akun <strong>@ugm.ac.id</strong> dan <strong>@mail.ugm.ac.id</strong> yang dapat masuk.</p>
    <div class="rule" aria-hidden="true"></div>
    <p class="foot">Dokumen dan slide Anda tersimpan pada akun ini.</p>
  </main>
  <script>
    (() => {
      const pesan = new URLSearchParams(location.search).get('masuk_gagal');
      if (pesan) {
        const el = document.getElementById('err');
        el.textContent = pesan;
        el.hidden = false;
      }
    })();
  </script>
</body>
</html>`;

function currentUser(req) {
    if (!auth.enabled) return null;
    return readSession(auth, parsedCookies(req));
  }

  /** Login wajib: dipakai unggah dan hapus. */
  function requireUser(req) {
    if (!auth.enabled) {
      // Tanpa auth, perilaku lama dipertahankan: unggah terbuka (opsional
      // dijaga SLIDOO_UPLOAD_TOKEN) supaya deployment lama tidak rusak.
      return null;
    }
    const user = currentUser(req);
    if (!user) {
      throw new AuthError('Masuk dengan akun Google UGM dulu untuk melanjutkan.', {
        status: 401,
        code: 'login_required',
      });
    }
    return user;
  }

  function redirectUri(req) {
    if (auth.redirectUri) return auth.redirectUri;
    const host = req.headers.host || `localhost:${config.port}`;
    const proto = secureCookies || auth.redirectUri.startsWith('https://') ? 'https' : 'http';
    return `${proto}://${host}${config.base}api/auth/callback`;
  }

  function handleAuth(req, res, url, relative) {
    if (relative === 'api/auth/me') {
      const user = currentUser(req);
      return sendJson(res, 200, {
        authEnabled: auth.enabled,
        authenticated: Boolean(user),
        user: user ? { email: user.email, name: user.name } : null,
      });
    }

    if (relative === 'api/auth/login') {
      if (!auth.enabled) throw new AuthError('Login Google belum diaktifkan di server ini.', { status: 404, code: 'auth_off' });
      const { url: googleUrl, cookie } = startLogin(auth, {
        next: url.searchParams.get('next'),
        redirectUri: redirectUri(req),
      });
      res.writeHead(302, {
        Location: googleUrl,
        'Set-Cookie': cookieHeader(COOKIES.state, cookie, {
          auth,
          maxAge: STATE_AGE_SECONDS,
          secure: secureCookies,
        }),
        'Cache-Control': 'no-store',
      });
      return res.end();
    }

    if (relative === 'api/auth/callback') {
      if (!auth.enabled) throw new AuthError('Login Google belum diaktifkan di server ini.', { status: 404, code: 'auth_off' });
      return handleCallback(req, res, url);
    }

    if (relative === 'api/auth/logout') {
      if (req.method !== 'POST') {
        return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Gunakan POST.' } }, { Allow: 'POST' });
      }
      res.writeHead(204, {
        'Set-Cookie': [
          clearCookieHeader(COOKIES.session, { auth }),
          clearCookieHeader(COOKIES.state, { auth }),
        ],
        'Cache-Control': 'no-store',
      });
      return res.end();
    }

    throw new AuthError('Alamat auth tidak dikenal.', { status: 404, code: 'not_found' });
  }

  async function handleCallback(req, res, url) {
    const failure = (message) => {
      const target = `${config.base}?masuk_gagal=${encodeURIComponent(message)}`;
      res.writeHead(303, { Location: target, 'Cache-Control': 'no-store' });
      res.end();
    };
    const error = url.searchParams.get('error');
    if (error) {
      return failure(error === 'access_denied' ? 'Login Google dibatalkan.' : 'Google menolak permintaan login.');
    }
    try {
      const { user, next } = await finishLogin(auth, {
        code: url.searchParams.get('code') || '',
        state: url.searchParams.get('state') || '',
        cookie: parsedCookies(req)[COOKIES.state],
        redirectUri: redirectUri(req),
      });
      res.writeHead(303, {
        Location: next,
        'Set-Cookie': [
          cookieHeader(COOKIES.session, sessionCookie(auth, user), {
            auth,
            maxAge: auth.sessionMaxAge,
            secure: secureCookies,
          }),
          clearCookieHeader(COOKIES.state, { auth }),
        ],
        'Cache-Control': 'no-store',
      });
      return res.end();
    } catch (err) {
      if (err instanceof AuthError) return failure(err.message);
      log.error('[auth] callback failed:', err);
      return failure('Login Google gagal karena gangguan di server. Coba lagi.');
    }
  }

  /** Deck id behind a requested built asset, or null when it is not a deck bundle. */
  // slidoo-private-deck
const PRIVATE_DECK_PAGE = (base) => `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Deck privat - Slidoo</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f7f9fb;color:#0e2841;font:16px/1.55 Arial,sans-serif}.card{max-width:420px;width:100%;text-align:center;background:white;border:1px solid #dce5ec;border-radius:16px;padding:36px 30px;box-shadow:0 16px 40px #01416b19}h1{font-size:20px}p{color:#4a5c6e;margin-bottom:22px}.actions{display:flex;flex-direction:column;gap:10px}a{display:block;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:bold;font-size:14px}.primary{background:#01416b;color:white}.ghost{color:#01416b;border:1px solid #c8d7e2}</style></head><body><main class="card"><h1>Deck ini privat</h1><p>Deck ini hanya dapat dibuka oleh pemiliknya. Masuk dengan akun pemiliknya, atau kembali ke daftar deck Anda.</p><div class="actions"><a class="primary" href="${base}api/auth/login?next=${encodeURIComponent(base)}">Masuk dengan Google</a><a class="ghost" href="${base}">Lihat deck saya</a></div></main></body></html>`;
// slidoo-private-doc
const PRIVATE_DECK_DOC = (base) => `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Deck privat - Slidoo</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f7f9fb;color:#0e2841;font:16px/1.55 Arial,Helvetica,sans-serif}
  .card{max-width:420px;width:100%;text-align:center;background:#fff;border:1px solid #dce5ec;border-radius:16px;padding:36px 30px;box-shadow:0 16px 40px #01416b19}
  .mark{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:12px;margin-bottom:16px;background:#01416b;color:#fff;font-weight:700;font-size:20px}
  h1{margin:0 0 10px;font-size:20px}
  p{margin:0 0 22px;color:#4a5c6e}
  .actions{display:flex;flex-direction:column;gap:10px}
  a{display:block;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:700;font-size:14px}
  .primary{background:#01416b;color:#fff}
  .ghost{color:#01416b;border:1px solid #c8d7e2}
</style>
</head>
<body>
  <main class="card">
    <span class="mark" aria-hidden="true">S</span>
    <h1>Deck ini privat</h1>
    <p>Deck ini hanya dapat dibuka oleh pemiliknya. Masuk dengan akun pemiliknya, atau kembali ke daftar deck Anda.</p>
    <div class="actions">
      <a class="primary" href="${base}api/auth/login?next=${encodeURIComponent(base)}">Masuk dengan Google</a>
      <a class="ghost" href="${base}">Lihat deck saya</a>
    </div>
  </main>
</body>
</html>`;

function deckIdFromAsset(decoded) {
    const match = /^assets\/(.+)-[A-Za-z0-9_-]{8}\.js$/.exec(decoded);
    return match ? match[1] : null;
  }

  async function serveSite(req, res, relative) {
    // Signed-in users get a build of their own decks only. The shared build
    // stays as a fallback for hashed assets of pages that are already open.
    const viewer = auth.enabled ? currentUser(req)?.email : null;
    const shell = viewer ? await publisher.rootsFor(viewer) : publisher.roots;
    const roots = viewer ? [...shell, ...publisher.roots] : shell;
    let decoded;
    try {
      decoded = decodeURIComponent(relative);
    } catch {
      return false;
    }

    // Enforce ownership before a per-deck bundle can be handed out. A deck that
    // is not visible answers like a missing file: 404, with no hint that the id
    // exists.
    if (auth.enabled) {
      const requestedDeck = deckIdFromAsset(decoded);
      if (requestedDeck && !(await deckVisibleTo(config.root, requestedDeck, currentUser(req)?.email))) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(PRIVATE_DECK_PAGE(config.basePath || '/slidoo/'));
        return true;
      }
    }
    for (const root of roots) {
      const file = decoded ? resolveInside(root, decoded) : null;
      if (!file || file === root) continue;
      // Hashed build output never changes; everything else is revalidated.
      const cache = decoded.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      if (await sendFile(req, res, file, { 'Cache-Control': cache })) return true;
    }
    // Client-side routes (/s/<deck>) fall back to the app shell; a missing
    // file with an extension is a real 404.
    if (path.extname(decoded) || shell.length === 0) return false;
    return sendFile(req, res, path.join(shell[0], 'index.html'), { 'Cache-Control': 'no-cache' });
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');

    // slidoo-private-doc-guard
    // Deck milik orang lain yang dibuka sebagai halaman (/s/<id>) harus
    // menampilkan penjelasan sebagai dokumen. Jalur aset tidak bisa dipakai
    // untuk ini: React memuatnya lewat import(), yang hanya menerima JS.
    if (auth.enabled) {
      const basePath = config.basePath || '/slidoo/';
      const sPrefix = basePath + 's/';
      if (url.pathname.startsWith(sPrefix)) {
        const candidate = url.pathname.slice(sPrefix.length).split('/')[0];
        if (candidate && isDeckId(candidate)
            && !(await deckVisibleTo(config.root, candidate, currentUser(req)?.email))) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(PRIVATE_DECK_DOC(basePath));
          return;
        }
      }
    }

    // Canonicalise the app root: the SPA router requires a trailing slash.
    // slidoo-trailing-slash
    const slashBase = (config.basePath || '/slidoo/').replace(/\/$/, '');
    if (url.pathname === slashBase) {
      res.writeHead(301, { Location: slashBase + '/' + (url.search || '') });
      return res.end();
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');

    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('ok\n');
    }

    // Accept requests with the base prefix (proxy preserves it) or without
    // (proxy strips it).
    const { base } = config;
    let relative = url.pathname.slice(1);
    if (base !== '/' && `${url.pathname}/`.startsWith(base)) relative = url.pathname.slice(base.length);
    const isRead = req.method === 'GET' || req.method === 'HEAD';

    if (relative.startsWith('api/auth/')) return handleAuth(req, res, url, relative);

    if (SLIDOO_ICON_RE.test(relative)) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Length': SLIDOO_ICON.length, 'Cache-Control': 'public, max-age=3600' });
      return res.end(req.method === 'HEAD' ? undefined : SLIDOO_ICON);
    }

    // slidoo-login-portal-gate
    // Portal masuk untuk seluruh aplikasi. Aset statis tetap terbuka supaya
    // halaman ini sendiri bisa tampil; API auth sudah ditangani di atas.
    if (auth.enabled) {
      const basePath = config.basePath || '/slidoo/';
      const isAsset = relative.startsWith('assets/') || relative.startsWith('fonts/')
        || relative === 'favicon.ico';
      if (!isAsset && !currentUser(req)) {
        // API menjawab JSON supaya pemanggil tidak menerima HTML mentah.
        if (relative.startsWith('api/')) {
          return sendJson(res, 401, { error: {
            code: 'login_required',
            message: 'Masuk dengan akun Google UGM dulu untuk melanjutkan.',
          } });
        }
        // Halaman: kirim portal masuk sebagai dokumen.
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(LOGIN_PORTAL(basePath));
      }
    }

    if (relative === 'edit' || relative.startsWith('edit/')) {
      const user = requireUser(req);
      const { liveEditor } = await import('./live.mjs');
      const { deckOwner } = await import('./deck.mjs');
      const live = liveEditor(config, { log, publish: () => publisher.publish() });
      const mine = [];
      if (live.allows(user.email)) {
        // Only decks this person owns can be edited; shared decks stay read-only.
        const email = String(user.email).trim().toLowerCase();
        for (const id of await listDecks(config.root, { email: user.email })) {
          if ((await deckOwner(config.root, id)) === email) mine.push(id);
        }
      }
      return live.handle(req, res, { email: user.email, relative, search: url.search, decks: mine, userOf: currentUser });
    }
    if (relative === 'api/themes/custom' || relative.startsWith('api/themes/custom/')) {
      const user = requireUser(req);
      const { listCustomThemes, saveCustomTheme, deleteCustomTheme } = await import('./themes.mjs');
      const { readJsonBody } = await import('./edit.mjs');
      if (relative === 'api/themes/custom' && req.method === 'GET') {
        return sendJson(res, 200, { themes: await listCustomThemes(config.root, user.email) });
      }
      if (relative === 'api/themes/custom' && req.method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 201, await saveCustomTheme(config.root, user.email, { name: body.name, colors: body.colors }));
      }
      if (relative.startsWith('api/themes/custom/') && req.method === 'DELETE') {
        const id = decodeURIComponent(relative.slice('api/themes/custom/'.length));
        if (!(await deleteCustomTheme(config.root, user.email, id))) {
          throw new UserError('Tema tidak ditemukan.', { status: 404, code: 'not_found' });
        }
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Metode tidak didukung.' } });
    }
    if (relative === 'api/site') {
      // A fingerprint of this person's decks, so an open page can tell when to reload.
      const user = requireUser(req);
      const { createHash } = await import('node:crypto');
      const stamps = [];
      for (const id of await listDecks(config.root, { email: user.email })) {
        let changed = 0;
        try {
          changed = Math.round((await fs.stat(path.join(config.root, 'slides', id, 'index.tsx'))).mtimeMs);
        } catch {
          changed = 0;
        }
        stamps.push(id + ':' + changed);
      }
      const signature = createHash('sha256').update(stamps.sort().join('|')).digest('hex').slice(0, 16);
      return sendJson(res, 200, { signature, busy: (publisher.pending ?? 0) > 0 });
    }

    const editRoute = EDIT_ROUTE_RE.exec(relative);
    if (editRoute) return editDeck(req, res, editRoute);

    if (relative === 'api/decks') {
      if (req.method === 'POST') {
        requireUser(req);
        return createDeck(req, res, url);
      }
      if (req.method === 'GET') {
        // With auth on, a person only ever lists the decks they may open.
        const user = auth.enabled ? requireUser(req) : null;
        const decks = await listDecks(config.root, auth.enabled ? { email: user.email } : {});
        const { deckOwner } = await import('./deck.mjs');
        const owned = [];
        for (const id of decks) {
          if (!auth.enabled || (await deckOwner(config.root, id)) === String(user.email).trim().toLowerCase()) owned.push(id);
        }
        return sendJson(res, 200, { decks, owned });
      }
      return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Gunakan GET atau POST.' } }, { Allow: 'GET, POST' });
    }
    const deckAction = /^api\/decks\/([^/]+)\/(edit|undo)$/.exec(relative);
    if (deckAction) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Gunakan POST.' } }, { Allow: 'POST' });
      const user = requireUser(req);
      const { editDeck, undoDeck, readJsonBody } = await import('./edit.mjs');
      const deps = { root: config.root, email: user.email, config, publish: () => publisher.publish() };
      if (deckAction[2] === 'undo') return sendJson(res, 200, await undoDeck(config.root, { ...deps, id: deckAction[1] }));
      const body = await readJsonBody(req);
      const { openStore } = await import('./db.mjs');
      const store = openStore(config.root);
      store.take(user.email, 'sunting', Number(process.env.SLIDOO_DAILY_EDITS ?? 40) || 0);
      const edited = await editDeck(config.root, { ...deps, id: deckAction[1], instruction: body.instruction });
      store.record(user.email, 'sunting', deckAction[1]);
      return sendJson(res, 200, edited);
    }
    if (relative.startsWith('api/decks/')) {
      if (req.method !== 'DELETE') {
        return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Gunakan DELETE.' } }, { Allow: 'DELETE' });
      }
      requireUser(req);
      return deleteDeck(req, res, relative.slice('api/decks/'.length));
    }
    if (!isRead) {
      return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Metode tidak didukung.' } }, { Allow: 'GET, HEAD' });
    }
    if (relative === 'api/config') return sendJson(res, 200, publicConfig());
    if (relative === 'api/publish-status') return sendJson(res, 200, publisher.rebuildStatus);
    if (relative.startsWith('api/jobs/')) {
      requireAccess(req);
      const job = jobs.get(relative.slice('api/jobs/'.length));
      if (!job) throw new UserError('Pekerjaan tidak ditemukan. Unggah ulang dokumennya.', { status: 404, code: 'not_found' });
      return sendJson(res, 200, job);
    }
    if (relative.startsWith('api/')) throw new UserError('Alamat API tidak dikenal.', { status: 404, code: 'not_found' });

    if (relative === 'upload/' || relative === 'sunting-teks/') {
      res.writeHead(308, { Location: `${base}${relative.slice(0, -1)}` });
      return res.end();
    }
    if (Object.hasOwn(UPLOAD_FILES, relative)) {
      const sent = await sendFile(req, res, path.join(webDir, UPLOAD_FILES[relative]), {
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': UPLOAD_CSP,
      });
      if (sent) return;
    }
    if (relative.startsWith('fonts/')) {
      const file = resolveInside(fontsDir, relative.slice('fonts/'.length));
      if (file && (await sendFile(req, res, file, { 'Cache-Control': 'public, max-age=604800' }))) return;
    }

    if (config.mode === 'dev') {
      // Decks are served by `open-slide dev`; this server only adds the upload flow.
      if (relative === '') {
        res.writeHead(302, { Location: `${base}upload` });
        return res.end();
      }
    } else if (await serveSite(req, res, relative)) {
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Tidak ditemukan\n');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      if (error instanceof UserError) return sendError(res, error);
      // AuthError carries its own status (401 when a session is needed, 403 for
      // a rejected account), so it must not fall through to the 500 handler.
      if (error instanceof AuthError) {
        return sendJson(res, error.status, { error: { code: error.code, message: error.message } });
      }
      log.error('[http] unhandled error:', error);
      sendJson(res, 500, { error: { code: 'internal', message: 'Terjadi kesalahan di server.' } });
    });
  });
  // Uploads on slow connections take a while; the body size is capped instead.
  server.requestTimeout = 5 * 60 * 1000;

  return {
    server,
    jobs,
    publisher,
    retention,
    /** Build the site once so there is something to serve (production only). */
    async prepare() {
      if (config.mode !== 'dev') await publisher.publish();
      retention.start();
      try {
        const { openStore } = await import('./db.mjs');
        await openStore(config.root).syncDecks(config.root);
      } catch (error) {
        log.warn('[db] initial index failed: ' + (error && error.message));
      }
    },
  };
}
