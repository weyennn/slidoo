import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const KEPT_BUILDS = 3;

const UPLOAD_LINK = (base) => `
<a id="slidoo-upload-link" href="${base}upload" hidden>+ Unggah dokumen</a>
<style>
  #slidoo-upload-link {
    position: fixed; right: 24px; bottom: 24px; z-index: 50;
    padding: 12px 18px; border-radius: 12px;
    background: #01416b; color: #fff; text-decoration: none;
    border: 1px solid #01416b;
    font: 700 14.5px/1.2 'Gama Sans', system-ui, Arial, sans-serif;
    box-shadow: 0 4px 14px rgba(1, 65, 107, 0.26);
    transition: background .15s, box-shadow .15s, transform .12s;
  }
  #slidoo-upload-link:hover { background: #013355; box-shadow: 0 6px 18px rgba(1, 65, 107, 0.34); transform: translateY(-1px); }
  #slidoo-upload-link:focus-visible { outline: none; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #01416b; }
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
    // Rebuilds asked for by the text editor are batched: autosave can fire every
    // second, but the site only needs to be rebuilt once the typing pauses.
    this.rebuildDelayMs = 4000;
    this.rebuildTimer = null;
    this.rebuildDirty = false;
    this.rebuilding = false;
    this.rebuildError = null;
  }

  /** Rebuild soon, once; repeated calls while waiting push the build back. */
  requestBuild() {
    if (this.config.mode === 'dev') return; // `open-slide dev` reloads on file changes
    this.rebuildDirty = true;
    clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => this.#flushRebuilds(), this.rebuildDelayMs);
    this.rebuildTimer.unref?.();
  }

  get rebuildStatus() {
    const state = this.rebuilding ? 'building' : this.rebuildDirty ? 'waiting' : 'idle';
    return { state, error: this.rebuildError };
  }

  async #flushRebuilds() {
    if (this.rebuilding) return; // the running loop picks up the new request
    this.rebuilding = true;
    try {
      while (this.rebuildDirty) {
        this.rebuildDirty = false;
        try {
          await this.publish();
          this.rebuildError = null;
        } catch (error) {
          this.rebuildError = 'Tampilan deck gagal diperbarui. Perubahan teks sudah tersimpan.';
          this.log.error('[build] rebuild after edit failed:', error);
        }
      }
    } finally {
      this.rebuilding = false;
    }
  }

  /** Directories to look a static file up in, newest build first. */
  get roots() {
    return this.builds;
  }

  /**
   * Rebuild the site. Calls are serialised; each resolves when its build is live.
   * With `purge`, every older build is deleted as well (used when content must disappear).
   */
  publish({ purge = false } = {}) {
    const run = this.queue.then(() => this.#build(purge));
    this.queue = run.catch(() => {});
    return run;
  }

  async #build(purge) {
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
    await this.#prune(purge ? 1 : KEPT_BUILDS);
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
    if (html.includes('<title>open-slide</title>')) {
      html = html.replace('<title>open-slide</title>', '<title>Slidoo</title>');
    } else {
      this.log.warn('[build] expected <title>open-slide</title> not found while branding index.html');
    }
    html = html.replace('</body>', `${UPLOAD_LINK(this.config.base)}</body>`);
    await fs.writeFile(file, html, 'utf8');
  }

  /** Delete builds from earlier runs and all but the newest few of this one. */
  async #prune(keep = KEPT_BUILDS) {
    const live = new Set(this.builds.slice(0, keep));
    this.builds = this.builds.filter((dir) => live.has(dir));
    for (const entry of await fs.readdir(this.buildsDir, { withFileTypes: true })) {
      const dir = path.join(this.buildsDir, entry.name);
      if (entry.isDirectory() && /^\d+$/.test(entry.name) && !live.has(dir)) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  }
}
