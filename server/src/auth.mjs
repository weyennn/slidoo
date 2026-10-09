/**
 * Masuk dengan Google untuk Slidoo.
 *
 * Pola mengikuti dua aplikasi BTD yang sudah jalan (Pandora/Transcribe dan UGM
 * Analytics): login mati secara default dan tombolnya hanya muncul kalau server
 * diberi kredensial; identitas Google diverifikasi di sisi server; yang boleh
 * masuk hanya email UGM; sesi disimpan di cookie httpOnly bertanda tangan.
 *
 * Slidoo tidak punya basis data, jadi -- seperti Pandora -- profil pengguna
 * disimpan di dalam cookie, bukan di tabel. Dari UGM Analytics diambil PKCE
 * (S256) dan pemeriksaan `nonce`, karena keduanya murah dan menutup penyerangan
 * penukaran kode.
 */

import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUER = new Set(['accounts.google.com', 'https://accounts.google.com']);

const STATE_COOKIE = 'slidoo_oauth';
const SESSION_COOKIE = 'slidoo_session';
const STATE_AGE_SECONDS = 600;
const DEFAULT_SESSION_DAYS = 7;
const DEFAULT_DOMAINS = ['ugm.ac.id', 'mail.ugm.ac.id'];

/** Kesalahan login yang pesannya aman ditampilkan ke pengguna. */
export class AuthError extends Error {
  constructor(message, { status = 400, code = 'auth_error' } = {}) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
  }
}

function normalizeBase(value) {
  let base = (value || '/').trim();
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}

export function loadAuthConfig(env = process.env) {
  const base = normalizeBase(env.OPEN_SLIDE_BASE);
  const clientId = (env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const sessionSecret = (env.SLIDOO_SESSION_SECRET || '').trim();
  const explicitRedirect = (env.GOOGLE_REDIRECT_URI || '').trim();

  const domains = (env.SLIDOO_ALLOWED_DOMAINS || '')
    .split(',')
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

  return {
    base,
    clientId,
    clientSecret,
    sessionSecret,
    redirectUri: explicitRedirect,
    // Kredensial saja belum cukup: tanpa kunci tanda tangan, sesi tidak bisa dipercaya.
    enabled: Boolean(clientId && clientSecret && sessionSecret),
    allowedDomains: domains.length > 0 ? domains : DEFAULT_DOMAINS,
    sessionMaxAge: Math.max(1, Number(env.SLIDOO_SESSION_DAYS) || DEFAULT_SESSION_DAYS) * 86400,
  };
}

/** Alasan konfigurasi belum lengkap, atau null bila siap dipakai. */
export function configurationError(auth) {
  if (!auth.enabled) {
    const missing = [
      ['GOOGLE_CLIENT_ID', auth.clientId],
      ['GOOGLE_CLIENT_SECRET', auth.clientSecret],
      ['SLIDOO_SESSION_SECRET', auth.sessionSecret],
    ]
      .filter(([, value]) => !value)
      .map(([name]) => name);
    return missing.length > 0 ? `Login Google belum lengkap: ${missing.join(', ')}` : null;
  }
  return null;
}

function b64url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

function sign(auth, value) {
  return createHmac('sha256', auth.sessionSecret).update(value).digest('base64url');
}

/** Tanda tangani payload JSON: `<base64url(payload)>.<hmac>`. */
function seal(auth, payload) {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(auth, body)}`;
}

function open(auth, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [body, mac] = parts;
  const expected = sign(auth, body);
  if (mac.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Hanya path di dalam base Slidoo sendiri; mencegah open redirect.
 *
 * Pemeriksaan `startsWith` saja tidak cukup: `/slidoo/../..` lolos secara
 * tekstual padahal setelah dinormalkan keluar dari base. Jadi path dinormalkan
 * dulu (lewat URL, yang juga membuang segmen `..`) lalu dibandingkan lagi.
 */
export function safeNext(auth, value) {
  const fallback = auth.base;
  const raw = String(value || '').trim();
  if (!raw || raw.includes('\\') || raw.includes('\r') || raw.includes('\n')) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;

  let path;
  try {
    // Base palsu supaya path relatif tidak bisa berubah menjadi absolut.
    path = new URL(raw, 'http://slidoo.invalid').pathname;
  } catch {
    return fallback;
  }
  if (!path.startsWith('/') || path.startsWith('//')) return fallback;

  const normalizedPath = path.endsWith('/') ? path : `${path}/`;
  if (!normalizedPath.startsWith(auth.base)) return fallback;
  return path === auth.base.slice(0, -1) ? auth.base : path;
}

function allowedEmail(auth, email, verified) {
  if (!email || !verified) return false;
  return auth.allowedDomains.some((domain) => email.endsWith(`@${domain}`));
}

/** Cookie sesi berisi profil ringkas; dibaca ulang dari kredensial yang sama. */
export function sessionCookie(auth, user) {
  return seal(auth, { user, exp: Date.now() + auth.sessionMaxAge * 1000 });
}

export function readSession(auth, cookies) {
  const token = cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const payload = open(auth, token);
  if (!payload) return null;
  if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
  const user = payload.user;
  if (!user || typeof user !== 'object' || !user.email) return null;
  return user;
}

export function cookieHeader(name, value, { auth, maxAge, secure }) {
  const parts = [
    `${name}=${value}`,
    'Path=' + auth.base.replace(/\/$/, '') || '/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookieHeader(name, { auth }) {
  return `${name}=; Path=${auth.base.replace(/\/$/, '') || '/'}; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export { STATE_COOKIE, SESSION_COOKIE, STATE_AGE_SECONDS };

/** URL Google + nilai cookie state, sudah termasuk PKCE dan nonce. */
export function startLogin(auth, { next, redirectUri }) {
  const state = randomBytes(24).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  const params = new URLSearchParams({
    client_id: auth.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  const cookie = seal(auth, { state, nonce, verifier, next: safeNext(auth, next) });
  return { url: `${AUTH_URL}?${params}`, cookie };
}

function claimsOf(idToken) {
  try {
    const payload = String(idToken || '').split('.')[1];
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw new AuthError('Jawaban Google tidak bisa dibaca.', { code: 'bad_id_token' });
  }
}

export function verifyClaims(claims, { auth, nonce, redirectUri, now = Date.now() }) {
  if (!ISSUER.has(String(claims?.iss))) {
    throw new AuthError('Token Google bukan dari Google.', { code: 'bad_issuer' });
  }
  if (String(claims?.aud) !== auth.clientId) {
    throw new AuthError('Token Google tidak ditujukan untuk aplikasi ini.', { code: 'bad_audience' });
  }
  if (!(Number(claims?.exp) * 1000 > now)) {
    throw new AuthError('Sesi login Google sudah kedaluwarsa. Coba lagi.', { code: 'expired' });
  }
  if (!nonce || claims?.nonce !== nonce) {
    throw new AuthError('Sesi login Google tidak cocok. Coba lagi.', { code: 'bad_nonce' });
  }
  const email = String(claims?.email || '').trim().toLowerCase();
  const verified = claims?.email_verified === true || claims?.email_verified === 'true';
  if (!verified) {
    throw new AuthError('Email akun Google ini belum terverifikasi.', { code: 'unverified' });
  }
  if (!allowedEmail(auth, email, verified)) {
    throw new AuthError(
      `Akun ${email || 'ini'} bukan email UGM. Pilih akun ${auth.allowedDomains.map((d) => `@${d}`).join(' atau ')}.`,
      { code: 'not_ugm', status: 403 },
    );
  }
  const name = String(claims?.name || '').trim() || email.split('@')[0];
  return { email, name: name.slice(0, 100), sub: String(claims?.sub || '') };
}

export async function exchangeCode(auth, { code, verifier, redirectUri, fetchImpl = fetch }) {
  const body = new URLSearchParams({
    code,
    client_id: auth.clientId,
    client_secret: auth.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier,
  });
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) {
    throw new AuthError('Google menolak permintaan login. Coba lagi.', { status: 502, code: 'token_exchange' });
  }
  return response.json();
}

/**
 * Selesaikan callback: cocokkan state, tukar kode, periksa klaim.
 * `now` bisa dititipkan pengujian.
 */
export async function finishLogin(auth, { code, state, cookie, redirectUri, fetchImpl = fetch, now = Date.now() }) {
  const saved = open(auth, cookie);
  if (!saved || !state || typeof saved.state !== 'string' || saved.state.length !== state.length) {
    throw new AuthError('Sesi login Google tidak cocok atau sudah lewat 10 menit. Coba lagi.', { code: 'bad_state' });
  }
  if (!timingSafeEqual(Buffer.from(saved.state), Buffer.from(state))) {
    throw new AuthError('Sesi login Google tidak cocok atau sudah lewat 10 menit. Coba lagi.', { code: 'bad_state' });
  }
  if (!code) throw new AuthError('Login Google dibatalkan.', { code: 'cancelled' });
  const token = await exchangeCode(auth, { code, verifier: saved.verifier, redirectUri, fetchImpl });
  const user = verifyClaims(claimsOf(token.id_token), { auth, nonce: saved.nonce, redirectUri, now });
  return { user, next: safeNext(auth, saved.next) };
}

/** Nama cookie dipakai di luar modul ini. */
export const COOKIES = { state: STATE_COOKIE, session: SESSION_COOKIE };
