import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const KEPT_BUILDS = 3;

/**
 * A "Kelola deck" panel for the deck-list page. The list itself is rendered by
 * the bundled SPA, which we deliberately do not modify, so this is injected as
 * an independent element that talks to the JSON API instead.
 */
// A "Hapus" button per deck card on the home list. The list is rendered by the
// bundled SPA, which we do not modify. The button is inserted into the card's
// own footer row (the one with the title and theme chip) so it sits with the
// deck it deletes. React re-renders the list, so the button is re-inserted on
// each pass instead of being cached; cards that ship no footer get one.
const MANAGE_PANEL = (base) => `
<style>
  #slidoo-manage-error {
    position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
    z-index: 60; max-width: min(560px, calc(100vw - 48px));
    padding: 12px 18px; border-radius: 12px;
    background: #fff; color: #b3261e; border: 1px solid rgba(179, 38, 30, .3);
    box-shadow: 0 12px 32px rgba(1, 65, 107, .18);
    font: 700 13px/1.4 'Gama Sans', Arial, sans-serif;
  }
  .slidoo-deck-delete {
    flex: none; margin-left: auto; align-self: center;
    padding: 3px 9px; border-radius: 999px; cursor: pointer;
    border: 1px solid transparent; background: transparent; color: #6b7c8f;
    font: 700 11px/1 'Gama Sans', Arial, sans-serif; letter-spacing: .01em;
  }
  .slidoo-deck-delete:hover { background: #fdecec; border-color: #b3261e; color: #b3261e; }
  .slidoo-deck-delete:focus-visible { outline: 2px solid #01416b; outline-offset: 2px; }
  .slidoo-deck-delete[disabled] { opacity: .5; cursor: progress; }
  /* Footer we add for cards that ship none, so the button is never orphaned. */
  .slidoo-deck-row { display: flex; align-items: center; gap: 8px; margin-top: 12px; }

  #slidoo-signin { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(247,249,251,.96); font: 400 15px/1.5 'Gama Sans', Arial, sans-serif; color: #0e2841; }
  #slidoo-signin[hidden] { display: none; }
  #slidoo-signin .box { max-width: 400px; text-align: center; background: #fff; border: 1px solid rgba(1,65,107,.14); border-radius: 16px; padding: 32px 28px; box-shadow: 0 16px 40px rgba(1,65,107,.12); }
  #slidoo-signin .mark { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 12px; margin-bottom: 14px; background: #01416b; color: #fff; font-weight: 700; }
  #slidoo-signin h2 { margin: 0 0 8px; font-size: 18px; }
  #slidoo-signin p { margin: 0 0 18px; color: #4a5c6e; }
  #slidoo-signin .go { display: inline-block; padding: 12px 22px; border-radius: 999px; background: #01416b; color: #fff; text-decoration: none; font-weight: 700; font-size: 14px; }
  #slidoo-signin .go:hover { background: #012f4e; }
  #slidoo-signin .note { margin: 14px 0 0; color: #b3261e; font-weight: 700; font-size: 13px; }
</style>
<p id="slidoo-manage-error" role="alert" hidden></p>

<div id="slidoo-signin" hidden>
  <div class="box">
    <span class="mark" aria-hidden="true">S</span>
    <h2>Masuk untuk melihat deck</h2>
    <p>Daftar deck terikat pada akun Anda. Masuk dengan akun Google UGM.</p>
    <a class="go" id="slidoo-signin-link" href="#">Masuk dengan Google</a>
    <p class="note" id="slidoo-signin-note" hidden></p>
  </div>
</div>
<script>
  (() => {
    const base = ${JSON.stringify(base)};
    const errorBox = document.getElementById('slidoo-manage-error');
    let errorTimer = null;

    function showError(message, sticky) {
      errorBox.textContent = message;
      errorBox.hidden = false;
      if (errorTimer) clearTimeout(errorTimer);
      if (!sticky) errorTimer = setTimeout(() => { errorBox.hidden = true; }, 6000);
    }

    function deckIdFromLink(link) {
      const href = link.getAttribute('href') || '';
      const marker = href.indexOf('/s/');
      if (marker === -1) return null;
      // No regex and no character literals containing a slash: this code lives
      // inside a template literal in publish.mjs, where such tokens break out.
      let id = href.slice(marker + 3);
      const stops = ['?', '#', '/'];
      for (const stop of stops) {
        const at = id.indexOf(stop);
        if (at !== -1) id = id.slice(0, at);
      }
      return id || null;
    }

    // The card element for a deck: the clickable block that wraps its title.
    function cardFor(link) {
      return link.closest('div.group') || link.parentElement;
    }

    // The card's own footer row: the flex row that holds the theme chip.
    function footerFor(card) {
      const theme = card.querySelector('a[href*="/themes/"]');
      if (theme && theme.parentElement && theme.parentElement !== card) return theme.parentElement;
      return null;
    }

    function makeButton(id) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'slidoo-deck-delete';
      button.textContent = 'Hapus';
      button.title = 'Hapus deck ini';
      button.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!confirm('Hapus deck "' + id + '"? Tindakan ini tidak bisa dibatalkan.')) return;
        button.disabled = true;
        try {
          const response = await fetch(base + 'api/decks/' + encodeURIComponent(id), {
            method: 'DELETE',
            credentials: 'same-origin',
          });
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body?.error?.message || ('HTTP ' + response.status));
          }
          const card = button.closest('div.group');
          if (card) card.remove();
        } catch (error) {
          showError('Gagal menghapus: ' + error.message, true);
          button.disabled = false;
        }
      });
      return button;
    }

    function sweep() {
      for (const link of document.querySelectorAll('#root a[href*="/s/"]')) {
        const id = deckIdFromLink(link);
        if (!id) continue;
        const card = cardFor(link);
        if (!card) continue;
        let row = footerFor(card);
        if (!row) {
          // Card ships no footer: give it one so the button has a home.
          row = document.createElement('div');
          row.className = 'slidoo-deck-row';
          card.append(row);
        }
        // Re-insert every pass: React wipes unknown children on re-render.
        if (!row.querySelector('.slidoo-deck-delete')) row.append(makeButton(id));
      }
    }

    const onHome = () => location.pathname.replace(/\/?$/, '/') === base;
    function tick() {
      if (onHome()) sweep();
      else hideSignin();
    }
    tick();
    new MutationObserver(() => tick()).observe(document.documentElement, { childList: true, subtree: true });
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      history[method] = function (...args) { const result = original.apply(this, args); setTimeout(tick, 0); return result; };
    }
    addEventListener('popstate', () => setTimeout(tick, 0));

    const signin = document.getElementById('slidoo-signin');
    const signinLink = document.getElementById('slidoo-signin-link');
    const signinNote = document.getElementById('slidoo-signin-note');
    if (signinLink) signinLink.href = base + 'api/auth/login?next=' + encodeURIComponent(base);
    const failure = new URLSearchParams(location.search).get('masuk_gagal');
    if (failure && signinNote) { signinNote.textContent = failure; signinNote.hidden = false; }
    function hideSignin() { if (signin) signin.hidden = true; }
    function showSignin() { if (signin) signin.hidden = false; }
    fetch(base + 'api/auth/me', { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((status) => {
        if (!status || !status.authEnabled) return;
        if (status.authenticated) hideSignin();
      })
      .catch(() => {});
    fetch(base + 'api/decks', { credentials: 'same-origin' })
      .then((response) => { if (response.status === 401) showSignin(); else hideSignin(); })
      .catch(() => {});
  })();
</script>
`;

const UPLOAD_LINK = (base) => `
<a id="slidoo-upload-link" href="${base}upload" hidden>+ Unggah dokumen</a>
<style>
  #slidoo-upload-link {
    position: fixed; right: 24px; bottom: 24px; z-index: 50;
    padding: 12px 20px; border-radius: 999px;
    background: #01416b; color: #fff; text-decoration: none;
    font: 700 14px/1 'Gama Sans', Arial, sans-serif;
    box-shadow: 0 8px 24px rgba(1, 65, 107, 0.28);
  }
  #slidoo-upload-link:hover { background: #0e2841; }
  #slidoo-upload-link:focus-visible { outline: 3px solid #fdd402; outline-offset: 3px; }
</style>
<script>
  (() => {
    // Shown on the deck list only, never over a slide or in presenter view.
    const link = document.getElementById('slidoo-upload-link');
    const home = ${JSON.stringify(base)};
    const sync = () => { link.hidden = location.pathname.replace(/\\/?$/, '/') !== home; };
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      history[method] = function (...args) { const result = original.apply(this, args); sync(); return result; };
    }
    addEventListener('popstate', sync);
    sync();
  })();
</script>
`;

/**
 * Builds the static site and keeps track of which build is live. Builds go to
 * `.slidoo/builds/<n>`; the previous one is kept so pages already open in a
 * browser can still load their hashed assets.
 */
export class Publisher {
  constructor(config, log = console) {
    this.config = config;
    this.log = log;
    this.buildsDir = path.join(config.root, '.slidoo', 'builds');
    /** @type {string[]} newest first */
    this.builds = [];
    this.queue = Promise.resolve();
  }

  /** Directories to look a static file up in, newest build first. */
  get roots() {
    return this.builds;
  }

  /** Rebuild the site. Calls are serialised; each resolves when its build is live. */
  publish() {
    const run = this.queue.then(() => this.#build());
    this.queue = run.catch(() => {});
    return run;
  }

  async #build() {
    await fs.mkdir(this.buildsDir, { recursive: true });
    const outDir = path.join(this.buildsDir, String(Date.now()));
    const started = Date.now();
    try {
      await this.#run(outDir);
      await this.#brand(outDir);
    } catch (error) {
      await fs.rm(outDir, { recursive: true, force: true });
      throw error;
    }
    this.builds.unshift(outDir);
    this.log.info(`[build] live in ${Date.now() - started} ms → ${path.relative(this.config.root, outDir)}`);
    await this.#prune();
  }

  #run(outDir) {
    const bin = path.join(this.config.root, 'node_modules', '@open-slide', 'core', 'bin.js');
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [bin, 'build', '--out-dir', outDir], {
        cwd: this.config.root,
        env: { ...process.env, OPEN_SLIDE_BASE: this.config.base, NO_COLOR: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      const collect = (chunk) => {
        output = (output + chunk).slice(-4000);
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`open-slide build exited with code ${code}\n${output}`));
      });
    });
  }

  async #brand(outDir) {
    const file = path.join(outDir, 'index.html');
    let html = await fs.readFile(file, 'utf8');
    html = html.replace('<title>open-slide</title>', '<title>Slidoo</title>');
    html = html.replace('</body>', `${UPLOAD_LINK(this.config.base)}${MANAGE_PANEL(this.config.base)}</body>`);
    await fs.writeFile(file, html, 'utf8');
  }

  /** Delete builds from earlier runs and all but the newest few of this one. */
  async #prune() {
    const live = new Set(this.builds.slice(0, KEPT_BUILDS));
    this.builds = this.builds.filter((dir) => live.has(dir));
    for (const entry of await fs.readdir(this.buildsDir, { withFileTypes: true })) {
      const dir = path.join(this.buildsDir, entry.name);
      if (entry.isDirectory() && /^\d+$/.test(entry.name) && !live.has(dir)) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  }
}
