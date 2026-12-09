import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Workspace root: the folder that holds `slides/`, `themes/` and `assets/`. */
export const ROOT = path.resolve(process.env.SLIDOO_ROOT || path.join(here, '..', '..'));

function normalizeBase(value) {
  let base = (value || '/').trim();
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Whole days; 0 turns the feature off. Unset or invalid falls back. */
function days(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function doclingConfig(env) {
  const apiKey = (env.DOCLINGO_AGENT_KEY || '').trim();
  const raw = (env.DOCLINGO_BASE_URL || 'https://dts-lab.web.id/doclingo/').trim();
  const url = new URL(raw);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('DOCLINGO_BASE_URL harus memakai https (http hanya untuk localhost).');
  }
  return {
    enabled: Boolean(apiKey),
    baseUrl: url.toString().replace(/\/*$/, '/'),
    apiKey,
    timeoutMs: Math.round(positiveNumber(env.SLIDOO_DOCLING_TIMEOUT_SEC, 600) * 1000),
    maxImages: Math.round(positiveNumber(env.SLIDOO_MAX_IMAGES, 24)),
  };
}

export function loadConfig(env = process.env) {
  const mode = env.SLIDOO_MODE === 'dev' ? 'dev' : 'prod';
  const base = normalizeBase(env.OPEN_SLIDE_BASE);
  const aiSetting = (env.SLIDOO_AI || 'auto').toLowerCase();
  const hasCredentials = Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  return {
    mode,
    root: ROOT,
    host: env.HOST || '127.0.0.1',
    port: positiveNumber(env.PORT, 8080),
    // Must match the prefix the site is served under; also passed to the build.
    base,
    // In dev the decks are served by `open-slide dev`, on its own origin.
    appUrl: mode === 'dev' ? (env.SLIDOO_APP_URL || 'http://localhost:5173/').trim().replace(/\/*$/, '/') : base,
    maxUploadBytes: Math.round(positiveNumber(env.SLIDOO_MAX_UPLOAD_MB, 20) * 1024 * 1024),
    // Optional shared secret. When set, uploads need `Authorization: Bearer <token>`.
    uploadToken: env.SLIDOO_UPLOAD_TOKEN || '',
    rateLimitPerHour: positiveNumber(env.SLIDOO_RATE_LIMIT_PER_HOUR, 20),
    editRateLimitPerHour: positiveNumber(env.SLIDOO_EDIT_RATE_LIMIT_PER_HOUR, 120),
    maxQueuedJobs: positiveNumber(env.SLIDOO_MAX_QUEUE, 8),
    // Generated decks are deleted after this many days (prod default 30; 0 = keep forever).
    retentionDays: days(env.SLIDOO_RETENTION_DAYS, mode === 'dev' ? 0 : 30),
    // Doclingo (own conversion service) reads PDF/DOCX: tables, scans and pictures.
    // Off unless an agent key is set; the key comes from the environment only.
    docling: doclingConfig(env),
    trustProxy: env.SLIDOO_TRUST_PROXY === '1',
    ai: {
      enabled: aiSetting === 'on' || (aiSetting !== 'off' && hasCredentials),
      model: env.SLIDOO_MODEL || 'claude-sonnet-5-5',
      // Longer documents are still accepted; the job reports that only this
      // much text was sent to the model.
      maxInputChars: positiveNumber(env.SLIDOO_AI_MAX_CHARS, 100_000),
      timeoutMs: Math.round(positiveNumber(env.SLIDOO_AI_TIMEOUT_SEC, 120) * 1000),
    },
  };
}

export const THEMES = [
  { id: 'ugm-official', label: 'Official', mode: 'light' },
  { id: 'ugm-midnight', label: 'Midnight', mode: 'dark' },
  { id: 'ugm-heritage', label: 'Heritage', mode: 'dark' },
];

export const PAGE_OPTIONS = [5, 8, 12, 15];
export const MIN_PAGES = 4;
export const MAX_PAGES = 20;

export const FORMATS = [
  { ext: 'pdf', label: 'PDF' },
  { ext: 'docx', label: 'DOCX' },
  { ext: 'txt', label: 'TXT' },
  { ext: 'md', label: 'MD' },
];

export const STYLES = [
  { id: 'standard', label: 'Standar' },
  { id: 'academic', label: 'Akademik / Seminar' },
  { id: 'executive', label: 'Paparan Pimpinan' },
  { id: 'teaching', label: 'Bahan Ajar' },
];
export const DEFAULT_STYLE = 'standard';
