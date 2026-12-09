import { createHash } from 'node:crypto';
import { isDeckId, listDecks } from './deck.mjs';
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
  .slidoo-deck-delete { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border-radius: 999px; }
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
      button.dataset.id = id;
      button.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'; button.setAttribute('aria-label', 'Hapus deck');
      button.title = 'Hapus deck ini';
      button.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!(await askDelete(id))) return;
        button.disabled = true;
        removed.add(id);
        setTimeout(() => checkSite(true), 800);
        sweep();
        try {
          const response = await fetch(base + 'api/decks/' + encodeURIComponent(id), {
            method: 'DELETE',
            credentials: 'same-origin',
          });
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body?.error?.message || ('HTTP ' + response.status));
          }
          
          
        } catch (error) {
          showError('Gagal menghapus: ' + error.message, true);
          button.disabled = false;
          removed.delete(id);
          for (const link of document.querySelectorAll('#root a[href*="/s/"]')) {
            if (deckIdFromLink(link) !== id) continue;
            const back = cardFor(link);
            if (back) back.style.display = '';
          }
          sweep();
        }
      });
      return button;
    }

    // Delete buttons live in their own layer above the page, positioned over
    // each card. React re-renders cards and wipes foreign children, so buttons
    // injected into the cards kept disappearing and reappearing elsewhere.
    const layer = document.createElement('div');
    layer.id = 'slidoo-delete-layer';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:40;';
    document.body.append(layer);
    const buttons = new Map();
    const removed = new Set();
    // Reload on its own when this person's decks changed on the server, once the site is rebuilt.
    let siteMark = null;
    let siteTimer = 0;
    function checkSite(soon) {
      clearTimeout(siteTimer);
      if (!onHome() || document.hidden) return;
      fetch(base + 'api/site', { credentials: 'same-origin', cache: 'no-store' })
        .then((reply) => (reply.ok ? reply.json() : null))
        .then((site) => {
          if (!site) return;
          if (siteMark === null) siteMark = site.signature;
          const changed = site.signature !== siteMark;
          if (changed && !site.busy) {
            location.reload();
            return;
          }
          siteTimer = setTimeout(() => checkSite(), changed || soon ? 1000 : 15000);
        })
        .catch(() => {
          siteTimer = setTimeout(() => checkSite(), 15000);
        });
    }
    document.addEventListener('visibilitychange', () => checkSite());
    setTimeout(() => checkSite(), 0);
    function refreshOwned() {
      fetch(base + 'api/decks', { credentials: 'same-origin' })
        .then((reply) => (reply.ok ? reply.json() : null))
        .then((data) => {
          if (!data || !Array.isArray(data.owned)) return;
          owned = new Set(data.owned);
          sweep();
        })
        .catch(() => {});
    }
    // The list scrolls inside its own panel, so a card can be laid out but out of sight.
    function frameOf(node) {
      for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
        const flow = getComputedStyle(el).overflowY;
        if (flow === 'auto' || flow === 'scroll') return el.getBoundingClientRect();
      }
      return { top: 0, bottom: innerHeight };
    }
    function titleOf(id) {
      let best = '';
      for (const link of document.querySelectorAll('#root a[href*="/s/"]')) {
        if (deckIdFromLink(link) !== id) continue;
        const text = (link.textContent || '').trim();
        if (text.length > best.length && text.length <= 120) best = text;
      }
      return best || id;
    }
    // An in-page dialog instead of the browser's own confirm box.
    function askDelete(id) {
      return new Promise((resolve) => {
        const veil = document.createElement('div');
        veil.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(14,40,65,.45);';
        const box = document.createElement('div');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-labelledby', 'slidoo-ask-title');
        box.style.cssText = 'width:100%;max-width:420px;padding:24px;border-radius:16px;background:#fff;color:#0e2841;font:400 15px/1.5 Arial,Helvetica,sans-serif;box-shadow:0 24px 60px rgba(14,40,65,.3);';
        const heading = document.createElement('h2');
        heading.id = 'slidoo-ask-title';
        heading.textContent = 'Hapus deck ini?';
        heading.style.cssText = 'margin:0 0 8px;font-size:18px;font-weight:700;';
        const name = document.createElement('p');
        name.textContent = titleOf(id);
        name.style.cssText = 'margin:0 0 6px;font-weight:700;overflow-wrap:anywhere;';
        const note = document.createElement('p');
        note.textContent = 'Deck yang dihapus tidak bisa dikembalikan.';
        note.style.cssText = 'margin:0 0 20px;color:#5a6b7c;';
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = 'Batal';
        cancel.style.cssText = 'padding:10px 18px;border-radius:999px;border:1px solid #c8d7e2;background:#fff;color:#01416b;font:700 14px/1 Arial,sans-serif;cursor:pointer;';
        const go = document.createElement('button');
        go.type = 'button';
        go.textContent = 'Hapus';
        go.style.cssText = 'padding:10px 18px;border-radius:999px;border:1px solid #b3261e;background:#b3261e;color:#fff;font:700 14px/1 Arial,sans-serif;cursor:pointer;';
        row.append(cancel, go);
        box.append(heading, name, note, row);
        veil.append(box);
        const previous = document.activeElement;
        function close(answer) {
          document.removeEventListener('keydown', onKey, true);
          veil.remove();
          if (previous && previous.focus) previous.focus();
          resolve(answer);
        }
        function onKey(event) {
          // Keep the slide app's own shortcuts quiet while the dialog is open.
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            close(false);
          } else if (event.key === 'Tab') {
            event.preventDefault();
            (document.activeElement === cancel ? go : cancel).focus();
          }
        }
        cancel.addEventListener('click', () => close(false));
        go.addEventListener('click', () => close(true));
        veil.addEventListener('click', (event) => { if (event.target === veil) close(false); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(veil);
        cancel.focus();
      });
    }
    setInterval(() => { if (!document.hidden) schedule(); }, 400);
    // Only decks this person owns get a delete button.
    let owned = null;
    fetch(base + 'api/decks', { credentials: 'same-origin' })
      .then((reply) => (reply.ok ? reply.json() : null))
      .then((data) => {
        if (!data || !Array.isArray(data.owned)) return;
        owned = new Set(data.owned);
        tick();
      })
      .catch(() => {});
    function sweep() {
      const seen = new Set();
      for (const link of document.querySelectorAll('#root a[href*="/s/"]')) {
        const id = deckIdFromLink(link);
        if (!id || seen.has(id)) continue;
        if (removed.has(id)) {
          // Deleted a moment ago: keep its card hidden even if React draws it again.
          const gone = cardFor(link);
          if (gone) gone.style.display = 'none';
          continue;
        }
        const card = cardFor(link);
        if (!card) continue;
        if (!owned || !owned.has(id)) continue;
        seen.add(id);
        let button = buttons.get(id);
        if (!button) {
          button = makeButton(id);
          button.style.position = 'fixed';
          button.style.pointerEvents = 'auto';
          buttons.set(id, button);
          layer.append(button);
        }
        const rect = card.getBoundingClientRect();
        const frame = frameOf(card);
        const visible = rect.width > 0 && rect.top + 8 >= frame.top && rect.top + 40 <= frame.bottom;
        button.style.display = visible ? '' : 'none';
        button.style.left = (rect.right - 44) + 'px';
        button.style.top = (rect.top + 8) + 'px';
      }
      for (const [id, button] of buttons) {
        if (!seen.has(id)) {
          button.remove();
          buttons.delete(id);
        }
      }
    }
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; tick(); });
    };
    document.addEventListener('scroll', schedule, { passive: true, capture: true });
    addEventListener('resize', schedule);

    const onHome = () => location.pathname.replace(/\\/?$/, '/') === base;
    function tick() {
      if (onHome()) { if (layer.hidden) { refreshOwned(); checkSite(); } layer.hidden = false; sweep(); } else { layer.hidden = true; hideSignin(); }
    }
    tick();
    let tickQueued = false;
    new MutationObserver(() => { if (tickQueued) return; tickQueued = true; requestAnimationFrame(() => { tickQueued = false; tick(); }); }).observe(document.documentElement, { childList: true, subtree: true });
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

// Daftar deck milik pengguna. Grid bawaan open-slide tidak dapat kita filter
// (satu build memuat semua folder di slides/), jadi setelah masuk daftar ini
// yang dipakai: sumbernya /api/decks, yang sudah disaring per pemilik.
const MY_DECKS = (base) => `
<div id="slidoo-my-decks" hidden>
  <header><h2>Deck saya</h2><p id="slidoo-my-decks-count"></p></header>
  <ul id="slidoo-my-decks-list"></ul>
  <p id="slidoo-my-decks-empty" hidden>Belum ada deck. Unggah dokumen untuk membuat deck pertama Anda.</p>
</div>
<style>
  #slidoo-my-decks { position: fixed; inset: 0; z-index: 45; overflow: auto; background: #f7f9fb; padding: 40px 28px 120px; font: 400 15px/1.5 Arial, Helvetica, sans-serif; color: #0e2841; }
  #slidoo-my-decks header { max-width: 780px; margin: 0 auto 22px; }
  #slidoo-my-decks h2 { margin: 0 0 4px; font-size: 22px; }
  #slidoo-my-decks-count { margin: 0; color: #5a6b7c; font-size: 14px; }
  #slidoo-my-decks-list { max-width: 780px; margin: 0 auto; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
  #slidoo-my-decks-list li { display: flex; align-items: center; gap: 14px; padding: 16px 18px; background: #fff; border: 1px solid #dce5ec; border-radius: 14px; }
  #slidoo-my-decks-list a.deck { flex: 1; min-width: 0; color: inherit; text-decoration: none; font-weight: 700; font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #slidoo-my-decks-list a.deck:hover { color: #01416b; text-decoration: underline; }
  #slidoo-my-decks-empty { max-width: 780px; margin: 0 auto; color: #5a6b7c; }
  #slidoo-my-decks .del { flex: none; padding: 6px 12px; border-radius: 999px; cursor: pointer; border: 1px solid #c8d7e2; background: #fff; color: #01416b; font: 700 12px/1 Arial, sans-serif; }
  #slidoo-my-decks .del:hover { background: #fdecec; border-color: #b3261e; color: #b3261e; }
  #slidoo-my-decks .del[disabled] { opacity: .5; cursor: progress; }
</style>
<script>
  (() => {
    const base = ${JSON.stringify(base)};
    const panel = document.getElementById('slidoo-my-decks');
    const list = document.getElementById('slidoo-my-decks-list');
    const empty = document.getElementById('slidoo-my-decks-empty');
    const count = document.getElementById('slidoo-my-decks-count');
    const rootPath = base.slice(0, -1);
    let loaded = false;

    function label(id) {
      return id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
    }

    function render(decks) {
      list.replaceChildren();
      empty.hidden = decks.length > 0;
      count.textContent = decks.length === 0 ? '' : (decks.length + ' deck');
      for (const id of decks) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.className = 'deck';
        link.href = base + 's/' + encodeURIComponent(id);
        link.textContent = label(id);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del';
        del.textContent = 'Hapus';
        del.addEventListener('click', async (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!confirm('Hapus deck "' + id + '"? Tindakan ini tidak bisa dibatalkan.')) return;
          del.disabled = true;
          try {
            const response = await fetch(base + 'api/decks/' + encodeURIComponent(id), { method: 'DELETE', credentials: 'same-origin' });
            if (!response.ok) { del.disabled = false; return; }
            item.remove();
            count.textContent = list.children.length === 0 ? '' : (list.children.length + ' deck');
            if (list.children.length === 0) empty.hidden = false;
          } catch (_) { del.disabled = false; }
        });
        item.append(link, del);
        list.append(item);
      }
    }

    async function load() {
      if (loaded) return;
      try {
        const response = await fetch(base + 'api/decks', { credentials: 'same-origin' });
        if (!response.ok) return;
        const body = await response.json();
        loaded = true;
        render(Array.isArray(body.decks) ? body.decks : []);
      } catch (_) { }
    }

    const onHome = () => location.pathname === base || location.pathname === rootPath;
    function sync() {
      const home = onHome();
      panel.hidden = !home;
      if (home) load();
    }
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      history[method] = function (...args) { const result = original.apply(this, args); sync(); return result; };
    }
    addEventListener('popstate', sync);
    sync();
  })();
</script>
`;
  const CHAT_PANEL = (base) => `
<div id="slidoo-chat" hidden>
  <div class="head"><strong>Ubah deck</strong><button id="slidoo-chat-toggle" type="button" aria-label="Lipat atau buka">−</button></div>
  <div id="slidoo-chat-body">
    <p class="hint">Contoh: "ganti judul halaman 2 jadi Tujuan Penelitian".</p>
    <textarea id="slidoo-chat-input" rows="3" maxlength="500" placeholder="Tulis perubahan…"></textarea>
    <div class="row">
      <button id="slidoo-chat-send" type="button" class="primary">Kirim</button>
      <button id="slidoo-chat-undo" type="button">Batalkan</button>
    </div>
    <p id="slidoo-chat-status" role="status" aria-live="polite"></p>
    <a id="slidoo-chat-live" hidden>Sunting langsung di slide</a>
  </div>
  <div id="slidoo-chat-grip" aria-hidden="true"></div>
</div>
<style>
  #slidoo-chat { position: fixed; top: 84px; right: 16px; z-index: 60; width: 260px; padding: 10px 12px 14px; background: #fff; color: #0e2841; border: 1px solid #dce5ec; border-radius: 12px; box-shadow: 0 10px 26px rgba(1, 65, 107, .16); font: 400 13px/1.4 Arial, Helvetica, sans-serif; }
  #slidoo-chat[hidden], #slidoo-chat-body[hidden] { display: none; }
  #slidoo-chat .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; cursor: move; touch-action: none; user-select: none; }
  #slidoo-chat .hint { margin: 0 0 6px; color: #5a6b7c; font-size: 12px; }
  #slidoo-chat textarea { width: 100%; resize: vertical; padding: 6px 8px; border: 1px solid #c8d7e2; border-radius: 8px; font: inherit; color: inherit; }
  #slidoo-chat .row { display: flex; gap: 6px; margin-top: 6px; }
  #slidoo-chat button { flex: 1; padding: 7px 10px; border-radius: 999px; border: 1px solid #c8d7e2; background: #fff; color: #01416b; font: 700 12px/1 Arial, sans-serif; cursor: pointer; }
  #slidoo-chat button.primary { background: #01416b; border-color: #01416b; color: #fff; }
  #slidoo-chat button:disabled { opacity: .5; cursor: progress; }
  #slidoo-chat #slidoo-chat-toggle { flex: none; width: 24px; height: 24px; padding: 0; }
  #slidoo-chat-status { margin: 6px 0 0; min-height: 1.3em; font-size: 12px; }
  #slidoo-chat-live { display: block; margin-top: 8px; padding: 7px 10px; border-radius: 999px; border: 1px dashed #9fb3c6; color: #01416b; font: 700 12px/1 Arial, sans-serif; text-align: center; text-decoration: none; }
  #slidoo-chat-live[hidden] { display: none; }
  #slidoo-chat-grip { position: absolute; right: 2px; bottom: 2px; width: 14px; height: 14px; cursor: nwse-resize; touch-action: none; border-radius: 2px; background: linear-gradient(135deg, transparent 50%, #9fb3c6 50%); }
  @media (max-width: 560px) { #slidoo-chat { left: 12px; right: 12px; width: auto; top: 72px; } #slidoo-chat-grip { display: none; } }
</style>
<script>
  (() => {
    const base = ${JSON.stringify(base)};
    const panel = document.getElementById('slidoo-chat');
    const head = panel.querySelector('.head');
    const toggle = document.getElementById('slidoo-chat-toggle');
    const content = document.getElementById('slidoo-chat-body');
    const grip = document.getElementById('slidoo-chat-grip');
    const input = document.getElementById('slidoo-chat-input');
    const send = document.getElementById('slidoo-chat-send');
    const undo = document.getElementById('slidoo-chat-undo');
    const status = document.getElementById('slidoo-chat-status');
    const KEY = 'slidoo-chat-box';
    let deckId = null;
    let busy = false;
    let drag = null;
    let resize = null;

    const small = () => matchMedia('(max-width: 560px)').matches;
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const say = (text, error) => {
      status.textContent = text;
      status.style.color = error ? '#b3261e' : '#0e2841';
    };
    const lock = (locked) => {
      busy = locked;
      send.disabled = locked;
      undo.disabled = locked;
    };
    function loadBox() {
      try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; }
    }
    function saveBox() {
      try {
        localStorage.setItem(KEY, JSON.stringify({
          left: parseInt(panel.style.left, 10),
          top: parseInt(panel.style.top, 10),
          width: parseInt(panel.style.width, 10),
        }));
      } catch (_) { }
    }
    function placeBox() {
      if (small()) return;
      const saved = loadBox();
      if (!saved || !Number.isFinite(saved.left) || !Number.isFinite(saved.top)) return;
      const width = clamp(Number.isFinite(saved.width) ? saved.width : 260, 220, 520);
      panel.style.width = width + 'px';
      panel.style.left = clamp(saved.left, 0, innerWidth - width) + 'px';
      panel.style.top = clamp(saved.top, 0, innerHeight - 40) + 'px';
      panel.style.right = 'auto';
    }
    function deckFromPath() {
      const prefix = base + 's/';
      if (!location.pathname.startsWith(prefix)) return null;
      const id = location.pathname.slice(prefix.length).split('/')[0];
      try { return id ? decodeURIComponent(id) : null; } catch (_) { return null; }
    }
    async function sync() {
      const id = deckFromPath();
      if (!id || document.fullscreenElement) { panel.hidden = true; deckId = null; return; }
      if (id === deckId) return;
      deckId = id;
      panel.hidden = true;
      try {
        const response = await fetch(base + 'api/decks', { credentials: 'same-origin' });
        if (!response.ok) return;
        const data = await response.json();
        if (deckFromPath() === id && Array.isArray(data.decks) && data.decks.includes(id)) {
          panel.hidden = false;
          placeBox();
          say('');
          const live = document.getElementById('slidoo-chat-live');
          live.hidden = true;
          fetch(base + 'edit/__status', { credentials: 'same-origin' })
            .then((reply) => (reply.ok ? reply.json() : null))
            .then((info) => {
              if (!info || !info.enabled || deckFromPath() !== id) return;
              live.href = base + 'edit/s/' + encodeURIComponent(id);
              live.hidden = false;
            })
            .catch(() => {});
        }
      } catch (_) { }
    }
    async function call(action, payload) {
      const response = await fetch(base + 'api/decks/' + encodeURIComponent(deckId) + '/' + action, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((data.error && data.error.message) || ('Gagal (HTTP ' + response.status + ').'));
      return data;
    }
    async function run(action, payload, pending, fallback) {
      if (busy) return;
      lock(true);
      say(pending);
      try {
        const data = await call(action, payload);
        say((data.summary || fallback) + ' Memuat ulang…');
        setTimeout(() => location.reload(), 1200);
      } catch (error) {
        say(error.message, true);
        lock(false);
      }
    }

    head.addEventListener('pointerdown', (event) => {
      if (small() || event.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      head.setPointerCapture(event.pointerId);
    });
    head.addEventListener('pointermove', (event) => {
      if (!drag) return;
      panel.style.left = clamp(event.clientX - drag.dx, 0, innerWidth - panel.offsetWidth) + 'px';
      panel.style.top = clamp(event.clientY - drag.dy, 0, innerHeight - 40) + 'px';
      panel.style.right = 'auto';
    });
    const endDrag = () => { if (drag) { drag = null; saveBox(); } };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);

    grip.addEventListener('pointerdown', (event) => {
      if (small()) return;
      resize = { x: event.clientX, w: panel.offsetWidth };
      grip.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    grip.addEventListener('pointermove', (event) => {
      if (!resize) return;
      panel.style.width = clamp(resize.w + event.clientX - resize.x, 220, 520) + 'px';
    });
    const endResize = () => { if (resize) { resize = null; saveBox(); } };
    grip.addEventListener('pointerup', endResize);
    grip.addEventListener('pointercancel', endResize);

    send.addEventListener('click', () => {
      const text = input.value.trim();
      if (!text) { say('Tulis dulu perubahannya.', true); return; }
      run('edit', { instruction: text }, 'Sedang mengubah deck, bisa 10-20 detik', 'Perubahan tersimpan.');
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) send.click();
    });
    undo.addEventListener('click', () => run('undo', null, 'Memulihkan versi sebelumnya…', 'Versi sebelumnya dipulihkan.'));
    toggle.addEventListener('click', () => {
      const collapsed = content.hidden;
      content.hidden = !collapsed;
      toggle.textContent = collapsed ? '−' : '+';
    });
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      history[method] = function (...args) { const result = original.apply(this, args); sync(); return result; };
    }
    addEventListener('popstate', sync);
    document.addEventListener('fullscreenchange', sync);
    sync();
  })();
</script>
`;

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
    const run = this.queue.then(() => this.#build(purge)).then(() => { this.version = (this.version ?? 0) + 1; });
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

  #run(outDir, slidesDir = null) {
    const bin = path.join(this.config.root, 'node_modules', '@open-slide', 'core', 'bin.js');
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [bin, 'build', '--out-dir', outDir], {
        cwd: this.config.root,
        env: { ...process.env, OPEN_SLIDE_BASE: this.config.base, NO_COLOR: '1', ...(slidesDir ? { SLIDOO_SLIDES_DIR: slidesDir } : {}) },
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

  /**
   * Build roots for one signed-in user, newest first: a site that holds only
   * the decks this user may see. Rebuilt lazily after every publish().
   */
  async rootsFor(email) {
    const key = createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 32);
    this.userBuilds ??= new Map();
    let entry = this.userBuilds.get(key);
    if (!entry) {
      entry = { roots: [], version: -1, pending: null, failedAt: 0, error: null };
      this.userBuilds.set(key, entry);
    }
    if (entry.version === (this.version ?? 0) && entry.roots.length > 0) return entry.roots;
    // A deck that breaks this user's build would otherwise be rebuilt on every request.
    if (entry.error && Date.now() - entry.failedAt < 15000) throw entry.error;
    if (!entry.pending) {
      const run = this.queue.then(() => this.#buildFor(key, email, entry));
      this.queue = run.catch(() => {});
      entry.pending = run
        .then(() => { entry.error = null; })
        .catch((error) => { entry.error = error; entry.failedAt = Date.now(); throw error; })
        .finally(() => { entry.pending = null; });
    }
    await entry.pending;
    return entry.roots;
  }

  /** One user's site: a folder of links to their decks, built on its own. */
  async #buildFor(key, email, entry) {
    const version = this.version ?? 0;
    const started = Date.now();
    const slidesDir = path.join(this.config.root, '.slidoo', 'users', key, 'slides');
    await fs.rm(slidesDir, { recursive: true, force: true });
    await fs.mkdir(slidesDir, { recursive: true });
    const decks = await listDecks(this.config.root, { email });
    let linked = 0;
    for (const deck of decks) {
      const id = typeof deck === 'string' ? deck : deck?.id;
      if (!id || !isDeckId(id)) continue;
      await fs.symlink(path.join(this.config.root, 'slides', id), path.join(slidesDir, id), 'dir');
      linked += 1;
    }
    const userBuilds = path.join(this.buildsDir, 'u-' + key);
    const outDir = path.join(userBuilds, String(Date.now()));
    await fs.mkdir(userBuilds, { recursive: true });
    try {
      await this.#run(outDir, path.relative(this.config.root, slidesDir));
      await this.#brand(outDir);
    } catch (error) {
      await fs.rm(outDir, { recursive: true, force: true });
      throw error;
    }
    entry.roots = [outDir, ...entry.roots].slice(0, 2);
    entry.version = version;
    for (const dirent of await fs.readdir(userBuilds, { withFileTypes: true })) {
      const dir = path.join(userBuilds, dirent.name);
      if (dirent.isDirectory() && !entry.roots.includes(dir)) await fs.rm(dir, { recursive: true, force: true });
    }
    this.log.info('[build] user ' + key.slice(0, 8) + ': ' + linked + ' deck, live in ' + (Date.now() - started) + ' ms');
  }

  async #brand(outDir) {
    const file = path.join(outDir, 'index.html');
    let html = await fs.readFile(file, 'utf8');
    html = html.replace(/<link rel="icon" href="([^"]*)assets\/favicon-[^"]*"[^>]*>/, '<link rel="icon" type="image/svg+xml" href="$1slidoo-icon.svg" />');
    if (html.includes('<title>open-slide</title>')) {
      html = html.replace('<title>open-slide</title>', '<title>Slidoo</title><script>(function(){try{if(!localStorage.getItem("slidoo-theme-v1")){localStorage.setItem("theme","light");localStorage.setItem("slidoo-theme-v1","1");}}catch(e){}})();</script><script>(function(){function fix(){var imgs=document.querySelectorAll("img[src*=open-slide-],img[data-slidoo-logo]");for(var i=0;i<imgs.length;i++){var s=imgs[i].getAttribute("src")||"";var k=s.indexOf("assets/open-slide-");if(k>=0){imgs[i].setAttribute("data-slidoo-logo","1");imgs[i].removeAttribute("srcset");imgs[i].setAttribute("src",s.slice(0,k)+"slidoo-icon.svg");}var box=imgs[i].parentElement;if(!box)continue;if(box.parentElement)box=box.parentElement;var w=document.createTreeWalker(box,NodeFilter.SHOW_TEXT);var n;while((n=w.nextNode())){if(n.nodeValue.trim()==="open-slide")n.nodeValue="Slidoo";}}}setInterval(fix,500);document.addEventListener("DOMContentLoaded",fix);})();</script>');
    } else {
      this.log.warn('[build] expected <title>open-slide</title> not found while branding index.html');
    }
    html = html.replace('</body>', `${UPLOAD_LINK(this.config.base)}${CHAT_PANEL(this.config.base)}${MANAGE_PANEL(this.config.base)}</body>`);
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
