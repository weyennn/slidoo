// Live editing: one `open-slide dev` server per signed-in user, reached through
// the Slidoo server under `<base>edit/`. Each server runs in its own workspace
// that links only that user's decks, so Vite's file-serving rules keep other
// people's decks and the server source out of reach.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

// Dev-server routes that live at the site root. Anything not listed here
// (creating or deleting decks, restarting, installing packages) is never
// forwarded.
const ROOT_ROUTES = new Set(['__edit', '__comments', '__design', '__notes', '__assets', '__server-status', '__folders', '__gfonts', '__svgl']);
const DECK_ID = /^[a-z0-9-]+$/;
const SKIP_MODULES = new Set(['.vite', '.vite-temp', '.open-slide']);
const HOP_HEADERS = ['cookie', 'authorization', 'origin', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'cf-connecting-ip'];

function positive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function keyOf(email) {
  return createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 32);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(`${text}\n`);
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

/** Link `target` at `link` unless something is already there. */
async function ensureLink(target, link) {
  try {
    await fs.symlink(target, link);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

class LiveEditor {
  constructor(config, { log = console, publish = async () => {}, env = process.env } = {}) {
    this.root = config.root;
    this.base = config.base;
    this.prefix = `${config.base}edit`;
    this.log = log;
    this.publish = publish;
    this.enabled = String(env.SLIDOO_LIVE_EDIT || '').trim().toLowerCase() === 'on';
    this.emails = new Set(String(env.SLIDOO_LIVE_EDIT_EMAILS || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean));
    this.max = positive(env.SLIDOO_LIVE_MAX, 3);
    this.idleMs = positive(env.SLIDOO_LIVE_IDLE_MIN, 20) * 60 * 1000;
    /** @type {Map<string, any>} */
    this.sessions = new Map();
    this.servers = new WeakSet();
    this.timer = setInterval(() => this.#sweep(), 30000);
    this.timer.unref();
    process.once('exit', () => {
      for (const session of this.sessions.values()) session.child.kill();
    });
  }

  /** Whether this person may use the live editor at all. */
  allows(email) {
    if (!this.enabled || !email) return false;
    return this.emails.size === 0 || this.emails.has(String(email).trim().toLowerCase());
  }

  /**
   * Handle a request under `<base>edit`. `relative` is the path after the base
   * (still percent-encoded), `decks` the ids this person may open.
   */
  async handle(req, res, { email, relative, search = '', decks = [], userOf }) {
    if (userOf) this.#attach(req.socket.server, userOf);
    const rest = relative === 'edit' ? null : relative.slice('edit/'.length);

    if (rest === '__status') return sendJson(res, 200, { enabled: this.allows(email) });
    if (!this.allows(email)) return sendText(res, 404, 'Tidak ditemukan');
    if (rest === null) {
      res.writeHead(308, { Location: `${this.prefix}/${search}` });
      return res.end();
    }

    const method = req.method ?? 'GET';
    const isRead = method === 'GET' || method === 'HEAD';
    if (!isRead && String(req.headers['sec-fetch-site'] || 'same-origin').toLowerCase() !== 'same-origin') {
      return sendText(res, 403, 'Permintaan lintas situs ditolak');
    }

    if (rest === '__done') {
      await this.stop(email);
      const next = new URLSearchParams(search).get('next') || '';
      const safe = next.startsWith(this.base) && !next.startsWith('//') && !next.startsWith(`${this.prefix}/`) ? next : this.base;
      res.writeHead(303, { Location: safe, 'Cache-Control': 'no-store' });
      return res.end();
    }

    let target = `${this.prefix}/${rest}${search}`;
    let writes = false;
    if (rest.startsWith('__')) {
      const name = rest.split(/[/?]/)[0];
      if (!ROOT_ROUTES.has(name)) return sendJson(res, 404, { error: 'not available' });
      // Shared assets belong to everyone; a user may only change their own decks.
      if (!isRead && name === '__assets' && decodeURIComponent(rest).includes('@global')) {
        return sendJson(res, 403, { error: 'shared assets are read-only' });
      }
      target = `/${rest}${search}`;
      writes = !isRead;
    }

    let session;
    try {
      session = await this.#ensure(email, decks);
    } catch (error) {
      if (error.code === 'LIVE_FULL') {
        return sendText(res, 503, 'Penyunting sedang dipakai banyak orang. Coba lagi beberapa menit lagi.', { 'Retry-After': '120' });
      }
      this.log.error('[live] start failed:', error);
      return sendText(res, 502, 'Penyunting tidak bisa dijalankan.');
    }
    session.last = Date.now();
    if (writes) session.dirty = true;
    return this.#forward(req, res, session, target);
  }

  /** Stop this person's editor and publish what they changed. */
  async stop(email) {
    const key = keyOf(email);
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    session.child.kill();
    this.log.info(`[live] ${key.slice(0, 8)} stopped`);
    if (session.dirty) {
      try {
        await this.publish();
      } catch (error) {
        this.log.error('[live] publish after editing failed:', error);
      }
    }
  }

  #sweep() {
    const cutoff = Date.now() - this.idleMs;
    for (const session of this.sessions.values()) {
      if (session.last < cutoff) this.stop(session.email).catch(() => {});
    }
  }

  async #ensure(email, decks) {
    const key = keyOf(email);
    const existing = this.sessions.get(key);
    if (existing) {
      await existing.ready;
      await this.#linkDecks(existing.dir, decks);
      return existing;
    }
    if (this.sessions.size >= this.max) throw Object.assign(new Error('live editor is full'), { code: 'LIVE_FULL' });

    const session = { email, key, dir: path.join(this.root, '.slidoo', 'live', key), port: 0, child: null, ready: null, last: Date.now(), dirty: false };
    this.sessions.set(key, session);
    session.ready = this.#start(session, decks).catch((error) => {
      if (this.sessions.get(key) === session) this.sessions.delete(key);
      session.child?.kill();
      throw error;
    });
    await session.ready;
    return session;
  }

  async #start(session, decks) {
    await this.#workspace(session.dir);
    await this.#linkDecks(session.dir, decks);
    session.port = await freePort();
    const bin = path.join(this.root, 'node_modules', '@open-slide', 'core', 'bin.js');
    // The dev server gets none of this process's secrets.
    const env = { NO_COLOR: '1', OPEN_SLIDE_BASE: `${this.prefix}/` };
    for (const name of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ']) if (process.env[name]) env[name] = process.env[name];
    const child = spawn(process.execPath, [bin, 'dev', '--port', String(session.port), '--host', '127.0.0.1'], {
      cwd: session.dir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    session.child = child;
    let output = '';
    const collect = (chunk) => {
      output = (output + chunk).slice(-2000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let exited = false;
    child.on('exit', () => {
      exited = true;
      if (this.sessions.get(session.key) === session) this.sessions.delete(session.key);
    });
    child.on('error', () => {
      exited = true;
    });

    const deadline = Date.now() + 20000;
    for (;;) {
      if (exited) throw new Error(`open-slide dev exited early\n${output}`);
      if (await this.#answers(session.port)) break;
      if (Date.now() > deadline) throw new Error(`open-slide dev did not start in time\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    this.log.info(`[live] ${session.key.slice(0, 8)} ready on port ${session.port}`);
  }

  #answers(port) {
    return new Promise((resolve) => {
      const probe = http.get({ host: '127.0.0.1', port, path: `${this.prefix}/`, timeout: 1500 }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      probe.on('error', () => resolve(false));
      probe.on('timeout', () => {
        probe.destroy();
        resolve(false);
      });
    });
  }

  /** A folder Vite treats as the project: shared code is linked, never copied. */
  async #workspace(dir) {
    await fs.mkdir(path.join(dir, 'slides'), { recursive: true });
    // `node_modules` is a real folder of links so each user gets their own Vite cache.
    const modules = path.join(dir, 'node_modules');
    await fs.mkdir(modules, { recursive: true });
    const source = path.join(this.root, 'node_modules');
    for (const name of await fs.readdir(source)) {
      if (!SKIP_MODULES.has(name)) await ensureLink(path.join(source, name), path.join(modules, name));
    }
    for (const name of ['themes', 'assets']) await ensureLink(path.join(this.root, name), path.join(dir, name));
    for (const name of ['package.json', 'tsconfig.json']) {
      try {
        await fs.copyFile(path.join(this.root, name), path.join(dir, name));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await fs.writeFile(path.join(dir, 'open-slide.config.ts'), `export default { base: ${JSON.stringify(`${this.prefix}/`)} };\n`, 'utf8');
  }

  /** Make `slides/` hold links to exactly these decks. Only links are ever removed. */
  async #linkDecks(dir, decks) {
    const slides = path.join(dir, 'slides');
    const wanted = new Set(decks.map((deck) => (typeof deck === 'string' ? deck : deck?.id)).filter((id) => id && DECK_ID.test(id)));
    for (const entry of await fs.readdir(slides, { withFileTypes: true })) {
      if (entry.isSymbolicLink() && !wanted.has(entry.name)) await fs.unlink(path.join(slides, entry.name));
    }
    for (const id of wanted) await ensureLink(path.join(this.root, 'slides', id), path.join(slides, id));
  }

  #forward(req, res, session, target) {
    const headers = { ...req.headers, host: `127.0.0.1:${session.port}`, 'accept-encoding': 'identity' };
    for (const name of HOP_HEADERS) delete headers[name];
    const upstream = http.request({ host: '127.0.0.1', port: session.port, method: req.method, path: target, headers }, (reply) => {
      const type = String(reply.headers['content-type'] || '');
      if (reply.statusCode === 200 && type.startsWith('text/html')) {
        const chunks = [];
        reply.on('data', (chunk) => chunks.push(chunk));
        reply.on('end', () => {
          const html = this.#decorate(Buffer.concat(chunks).toString('utf8'));
          const out = { ...reply.headers, 'content-length': Buffer.byteLength(html), 'cache-control': 'no-store' };
          delete out['transfer-encoding'];
          delete out['content-encoding'];
          res.writeHead(200, out);
          res.end(html);
        });
        return;
      }
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) sendText(res, 502, 'Penyunting tidak menjawab.');
      else res.destroy();
    });
    req.pipe(upstream);
  }

  /** The dev app calls `/__…` at the site root; send those through `<base>edit/`. */
  #decorate(html) {
    const shim = `<script>
(() => {
  const P = ${JSON.stringify(this.prefix)};
  const HOME = ${JSON.stringify(this.base)};
  const fix = (u) => (typeof u === 'string' && u.startsWith('/__') ? P + u : u);
  const local = (u) => u.origin === location.origin && u.pathname.startsWith('/__');
  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string') input = fix(input);
    else if (input instanceof URL) { if (local(input)) input = new URL(P + input.pathname + input.search, location.origin); }
    else if (input instanceof Request) { const u = new URL(input.url); if (local(u)) input = new Request(P + u.pathname + u.search, input); }
    return nativeFetch.call(this, input, init);
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { return nativeOpen.call(this, method, fix(url), ...rest); };
  const fixNode = (node) => {
    for (const name of ['src', 'href']) {
      const value = node.getAttribute && node.getAttribute(name);
      if (value && value.startsWith('/__')) node.setAttribute(name, P + value);
    }
  };
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') fixNode(record.target);
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        fixNode(node);
        for (const child of node.querySelectorAll('[src^="/__"],[href^="/__"]')) fixNode(child);
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href'] });
  addEventListener('DOMContentLoaded', () => {
    const done = document.createElement('a');
    done.id = 'slidoo-live-done';
    done.textContent = 'Selesai menyunting';
    done.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483000;padding:10px 16px;border-radius:999px;background:#01416b;color:#fff;font:700 13px/1 Arial,sans-serif;text-decoration:none;box-shadow:0 8px 24px rgba(1,65,107,.28)';
    const target = () => P + '/__done?next=' + encodeURIComponent(HOME + location.pathname.slice(P.length + 1));
    done.href = target();
    done.addEventListener('click', () => { done.href = target(); done.textContent = 'Menyimpan…'; });
    document.body.append(done);
  });
})();
</script>`;
    const at = html.indexOf('<head>');
    return at < 0 ? shim + html : html.slice(0, at + 6) + shim + html.slice(at + 6);
  }

  /** Hot-reload sockets go to the same user's dev server. */
  #attach(server, userOf) {
    if (!server || this.servers.has(server)) return;
    this.servers.add(server);
    server.on('upgrade', (req, socket, head) => {
      let session = null;
      let target = req.url ?? '/';
      try {
        const { pathname } = new URL(target, 'http://local');
        const stripped = pathname === '/edit' || pathname.startsWith('/edit/');
        if (pathname === this.prefix || pathname.startsWith(`${this.prefix}/`) || stripped) {
          const user = userOf(req);
          const email = typeof user === 'string' ? user : user?.email;
          if (this.allows(email)) session = this.sessions.get(keyOf(email)) ?? null;
          if (stripped && this.base !== '/') target = this.base.slice(0, -1) + target;
        }
      } catch {
        session = null;
      }
      if (!session || !session.port) return socket.destroy();
      session.last = Date.now();

      const lines = [`${req.method} ${target} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i];
        const lower = name.toLowerCase();
        if (HOP_HEADERS.includes(lower)) continue;
        lines.push(`${name}: ${lower === 'host' ? `127.0.0.1:${session.port}` : req.rawHeaders[i + 1]}`);
      }
      const upstream = net.connect(session.port, '127.0.0.1', () => {
        upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (head?.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      const close = () => {
        socket.destroy();
        upstream.destroy();
      };
      upstream.on('error', close);
      socket.on('error', close);
      upstream.on('close', close);
      socket.on('close', close);
    });
  }
}

let shared = null;

/** The one live editor of this server process. */
export function liveEditor(config, deps) {
  shared ??= new LiveEditor(config, deps);
  return shared;
}

export { LiveEditor };
