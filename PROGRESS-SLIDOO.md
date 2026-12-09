# Progress Slidoo - Google login + deck per pemilik

### SNAPSHOT 2026-12-09 - audit menyeluruh, fitur lokal, visual Krayon, hardening BE & UI/UX (baca ini dulu)

**Cabang lokal `feature/upload-flow`, di atas commit `40d93a3`** (seluruh perubahan sesi 9 Des masih di working tree lokal, **belum di-commit / belum di-push**, **tidak menyentuh server**).

**Selesai & terbukti (tes lokal + build 3 tema)**
- **Audit & Docker**: dibuat `.env.example`, diperbarui `compose.yaml` (`env_file: .env`, volume `slidoo_slides:/app/slides`, `start_period: 60s`), `DEPLOY-DOCKER.md` diperbarui, `deploy/nginx.conf` usang dihapus; ~50 berkas yang hanya berubah bit eksekusi dipulihkan ke `644`.
- **Dependensi & build 3 tema**: `npm ci` (root) dan `npm ci --prefix server` terpasang; verifikasi `npm run build` pada 3 deck uji (`ugm-official`, `ugm-midnight`, `ugm-heritage`) termasuk layout `table` dan footnote AI berhasil dalam **2.842 ms** (bundle Vite 828 ms) dengan `<title>Slidoo</title>`.
- **Fitur baru lokal (tanpa dependensi tambahan)**:
  - **Layout `table`** end-to-end (`outline.mjs`, `ai.mjs`, `deck.mjs` `<DataTable>`, `edit.js`, `print.mjs`), maks 4 kolom x 5 baris.
  - **Preset gaya presentasi (`style`)**: `standard`, `academic`, `executive`, `teaching` (`config.mjs`, `app.mjs`, `jobs.mjs`, `ai.mjs`, `upload.html`, `upload.js`).
  - **Duplikat deck** (`POST /api/decks/<id>/duplicate` di `edit.mjs` & `app.mjs`) dan **ekspor cetak / PDF 16:9** (`GET /api/decks/<id>/print` di `print.mjs`, HTML mandiri dengan gambar base64 data URI dan CSP ketat).
  - **Pratinjau 16:9 langsung di `/edit`** (Sampul, semua 7 layout, hingga Penutup `Terima Kasih`) dengan sinkronisasi scroll kartu slide, `requestAnimationFrame`, cache gambar sinkron, dan `replaceSlideCard` agar tidak berkedip saat pindah kolom.
- **Visual Krayon (`peta-riset-ugm`) diadaptasi ke identitas UGM** (`web/upload.css`, `web/edit.css`): kanvas Ice-Slate `#f6f9fc`, kartu putih berlapis, header sticky, pil status simpan kontekstual, fokus ring jelas; seluruh 8 pasangan warna utama lulus kontras WCAG AA (`5.63:1` s.d. `15.02:1`).
- **Hardening BE**:
  - Default AI diturunkan ke `claude-sonnet-5-5` dan `SLIDOO_AI_MAX_CHARS=100000`, ditambah timeout `SLIDOO_AI_TIMEOUT_SEC` (default 120 dtk) via `AbortSignal.timeout`.
  - `assertDeckOwner` di `edit.mjs` & `app.mjs` (siap pakai saat merge `feature/google-login`), rate limit `PUT /api/decks/<id>/outline` (`120`/jam), dan `requireAccess` pada `GET /api/jobs/<id>` (terhubung di `web/upload.js`).
  - Streaming cap `MAX_DOWNLOAD_BYTES` di `docling.mjs`, guard parser JPEG korup, total byte cap + bounds check di `zip.mjs`, format `KB`/`MB` di `readBody`, preservasi struktur tabel Markdown di `extract.mjs`, penguncian `withDeckLock` untuk `retention.mjs`, `retention.stop()` saat shutdown di `index.mjs`, dan `log.warn` branding di `publish.mjs`.
- **Hardening UI/UX**: loading state awal `/edit`, penerusan `sessionStorage` token `/upload` -> `/edit`, indikator proses tombol Duplikat/PDF, penggantian `confirm()` dengan banner in-page, skip-link keyboard + tautan logo brand, tombol mengambang `publish.mjs` diselaraskan, dan 0 em dash di seluruh UI.
- **Klaim privasi Doclingo** di `web/upload.js` dilunakkan menjadi *"Slidoo meminta penghapusan salinan di layanan itu setelah selesai dibaca."*
- **Tes**: **51/51 lulus** (`node --test server/test/*.test.mjs`, 0 gagal) dan semua berkas JS/MJS lulus `node --check`.

**Belum dikerjakan / sisa pekerjaan**
1. Tinjau perubahan di browser lokal (`npm run dev` + `npm run dev --prefix server`), lalu putuskan commit & push `feature/upload-flow` (serta status untracked `bahan-ajar/`, `docs/`, `CLAUDE.md`, `.claude/skills/*`).
2. Gabungkan `feature/upload-flow` dengan `feature/google-login` di server (sambungkan `MY_DECKS` di `publish.mjs` dan isi `req.user.email` agar `assertDeckOwner` aktif penuh di rute edit).
3. Buktikan penghapusan otomatis job di layanan Doclingo dan uji dokumen nyata Inggris -> Indonesia.

---

### SNAPSHOT 2026-11-26 - sesi `feature/upload-flow` (lama, digantikan snapshot 2026-12-09)

**Cabang lokal `feature/upload-flow`, commit `40d93a3`** (di atas `c6a85fd`; 1 commit di depan `origin`, **belum di-push**). Dikerjakan 25 Nov 2026. Cabang ini terpisah dari `feature/google-login` di server.

**Selesai & terbukti (tes lokal)**
- Pembaca dokumen **Doclingo** (`server/src/docling.mjs`): PDF/DOCX dikirim ke `https://dts-lab.web.id/doclingo/` dengan `Authorization: Bearer` dari env `DOCLINGO_AGENT_KEY`, `DOCLINGO_BASE_URL` (https saja, tanpa redirect). Hasil berupa Markdown + ZIP gambar; gambar kecil disaring; gagal -> kembali ke pembaca bawaan + peringatan. Uji nyata dengan PDF sintetis: teks + 1 gambar terbaca (±21 dtk).
- **Gambar di slide:** layout baru `figure` dan poin dengan gambar di samping; outline AI memakai penanda `[Gambar n]`; tiap gambar dipakai paling banyak sekali; gambar disimpan di `slides/<id>/assets/`.
- **Bahasa:** pilihan Indonesia (default) / sama dengan dokumen / English; prompt meminta tulis ulang natural, bukan terjemahan kata per kata (`language.mjs`).
- **Footnote AI** di setiap halaman kecuali sampul bila outline disusun AI.
- **Retensi:** deck buatan Slidoo dihapus setelah `SLIDOO_RETENTION_DAYS` (default 30 di produksi, 0 di dev), build lama ikut dibuang (`retention.mjs`); halaman upload menerangkan alur data.
- **Editor teks dengan autosave** di `/edit?deck=<id>` (`edit.mjs`, `web/edit.*`): outline ditanam di berkas deck, revisi + penyimpanan berurutan, deteksi edit manual di editor open-slide, build ulang situs digabung (4 dtk), draf cadangan di browser, urungkan hapus. Diuji di Chrome headless (ketik -> berkas berubah -> reload).
- **Tes:** 44 lulus (modul baru + `http.test.mjs`) dengan SDK Anthropic di-stub di folder sementara di luar repo.

**Keputusan pengguna**
- Parsing memakai Doclingo; gambar ikut masuk slide.
- Editor: pilihan 3 (editor teks sendiri dengan autosave), bukan membuka server dev.
- Hemat token: model default `claude-opus-5-5` dan batas 400.000 karakter (`SLIDOO_AI_MAX_CHARS`) belum diubah; saran: Sonnet + batas sekitar 100 ribu karakter, menunggu keputusan.
- Riset: open-slide upstream `open-slide/open-slide`, rilis terbaru `@open-slide/core@2.4.0` (25 Nov 2026); tidak ada autosave dan tidak ada multi-pengguna; repo ini memakai `^2.0.0`. Arah ke depan (Konva vs jalur DOM, pratinjau langsung) baru dibahas, **belum diputuskan**.

**Belum terbukti / risiko**
- `node_modules` lokal tidak lengkap (`@open-slide/core`, `@anthropic-ai/sdk`): build situs, tampilan slide bergambar/footnote/hasil edit di tiga tema, dan waktu build **belum pernah dilihat**.
- Penghapusan job di Doclingo setelah dibaca **belum terbukti**: dua job uji (`uji-gambar.pdf`) masih ada di riwayat; penghapusan manual diblokir pemeriksa izin. Keterangan privasi di halaman upload mengklaim salinan dihapus, jadi klaim itu perlu dibuktikan atau dilunakkan.
- Kualitas terjemahan dan penempatan gambar oleh model belum diuji dengan dokumen asli.
- **Penggabungan dengan `feature/google-login`:** kedua cabang menyentuh `app.mjs` dan `publish.mjs`, jadi konflik kemungkinan ada (belum dicek). API edit hanya dijaga kode akses upload; **isolasi pemilik deck dari Google login belum berlaku di rute edit** dan harus ditambahkan saat digabung.
- Editor tanpa riwayat versi; deck lama (sebelum fitur ini) tidak bisa diedit.

**Sisa pekerjaan (urutan saran)**
1. `npm install`, ukur waktu build, lihat satu deck per tiga tema; coba naik ke open-slide 2.4.0 di cabang terpisah.
2. Putuskan job uji di Doclingo (hapus lewat riwayat Doclingo atau izinkan saya menghapus) lalu buktikan penghapusan otomatis.
3. Uji satu dokumen Inggris -> Indonesia dan penempatan gambar; putuskan model default.
4. Tulis draf panduan penggunaan AI untuk tata kelola (#8) di `docs/panduan` dan perbarui panduan pengguna.
5. Push + PR; gabungkan dengan login Google (rute edit harus memeriksa pemilik).

**Catatan keamanan/kebersihan:** kunci Doclingo ada di `~/Downloads/agent key dolingo.md` (jangan disalin ke repo; sebaiknya dipindah ke tempat aman). Saya sempat salah menimpa `core.fileMode` di `.git/config` dan sudah mengembalikannya ke `true` (tebakan dari urutan bawaan `git init`). Tidak ikut commit: `CLAUDE.md` (jenis berkas berubah), tautan `.claude/skills/*` yang dihapus, aset biner, 37 berkas yang hanya berubah mode izin, `bahan-ajar/`, `docs/`.

---

> (bagian Google login, lama; sesi upload-flow lokal ada di snapshot 2026-11-26 di atas) Update terakhir: 2026-10-09.
> **Penting:** salinan lokal ini tertinggal. HEAD lokal = `e5a9597` (upload flow).
> Pekerjaan Google login **belum ada di sini** — ada di server `/home/magangbtd/slidoo`,
> branch `feature/google-login`, commit terakhir `3b577e8`. Sinkronkan dulu sebelum
> menyunting di lokal.
>
> **Kondisi terkini di server:** `publish.mjs` sudah **tidak identik** dengan `3b577e8` —
> ada patch escape regex pada `MANAGE_PANEL` yang belum di-commit. Status sambungan
> `MY_DECKS` ke perakitan halaman belum diketahui saat sesi ditutup. Cek dulu:
> `git status --short`, `grep -n 'MY_DECKS' server/src/publish.mjs`, `grep -n 'html.replace' server/src/publish.mjs`.

## Selesai & terbukti (di server, terdeploy)

- Login Google UGM dengan OAuth client **khusus Slidoo** (bukan Pandora/UGM Analytics).
- PKCE S256, `nonce`, `state`, session cookie HMAC httpOnly.
- Domain: `ugm.ac.id`, `mail.ugm.ac.id`; `email_verified` wajib `true`.
- Portal login wajib sebelum aplikasi — open-slide tidak dimuat tanpa sesi.
- Isolasi deck per pemilik lewat `meta.json` (`owner`).
- API: `GET /api/decks` → 401 tanpa sesi; `DELETE /api/decks/<id>` → 404 untuk deck orang lain.
- Halaman "Deck ini privat" pada `/s/<id>`.
- Tombol hapus per kartu + panel kelola (`slidoo-signin` 15, `slidoo-deck-delete` 6).
- Tes: auth 9/9, HTTP 24/24, penuh di image Docker 39/39.
- `.gitignore`: `.env`, `slides/`, `.slidoo/`.

## Belum terbukti — Tahap 1 (panel daftar deck per-user)

Tujuan: ganti grid bawaan open-slide (menampilkan **semua** deck) dengan daftar deck sendiri.

- Blok `<script>` panel **sudah diuji berdiri sendiri di Mac**: sintaks OK + uji DOM lulus
  (panel tampil, 2 deck dirender, `href` = `/slidoo/s/<id>`, tombol Hapus ada).
- **Belum tersambung ke halaman.** `MY_DECKS` didefinisikan di `publish.mjs:186`, tetapi
  baris 376 hanya memasang `UPLOAD_LINK` + `MANAGE_PANEL`.
- Bukti: marker ada di file & image (20), tetapi **0** di `.slidoo/builds/<n>/index.html`;
  `curl /slidoo/ | grep -c slidoo-my-decks` → `0`.
- Grid bawaan open-slide masih tampil; memfilter API tidak mengubahnya.

## Fakta arsitektur

1. Halaman utama disajikan dari **build statis** `.slidoo/builds/<n>`, bukan dirender per
   permintaan. Ubah `publish.mjs` saja tidak mengubah halaman sampai build dijalankan ulang;
   restart container memicu build baru.
2. `publish.mjs` tetap tempat yang benar — dialah yang merakit HTML.
3. Grid deck dibuat `open-slide build` (memindai seluruh `slides/`), tidak bisa difilter
   per pengguna di sana.
4. `docker compose up -d --build` bisa memakai layer `CACHED`; verifikasi isi image dengan
   `docker run --rm slidoo:local grep ...`.

## Langkah berikutnya

1. Sambungkan: baris 376 → `` html.replace('</body>', `${MY_DECKS(this.config.base)}${UPLOAD_LINK(this.config.base)}${MANAGE_PANEL(this.config.base)}</body>`) ``
2. Uji **HTML hasil rakitan** (bukan blok terpisah): `count('slidoo-my-decks') >= 5` +
   `node --check` tiap blok `<script>`.
3. `docker compose up -d --build slidoo` → `grep -c slidoo-my-decks` pada build terbaru ≥ 1.
4. Uji jalur: `root=200`, `authme=200`, `decks=401`.
5. Tes penuh di image (`node --test`).
6. Buka `https://dts-lab.web.id/slidoo/` — pastikan grid tergantikan daftar deck sendiri.
7. Tahap 2 (bila perlu): folder slide per pengguna + build per pengguna.
8. Belum ada push branch `feature/google-login` ke remote.

## Pelajaran teknis (mahal)

1. **Uji HTML hasil rakitan, bukan blok terpisah** — kesalahan "didefinisikan tapi tidak
   dipasang" lolos dua kali.
2. Backslash di template literal `publish.mjs` harus `\\`; menulis `\/` merusak **seluruh**
   blok `<script>` (gejala senyap: skrip ada di DOM, tidak berefek).
3. Hindari regex berisi slash di dalam template; pakai `indexOf`/`slice`/`split`.
4. Komentar `// x` tanpa newline sebelum `const` menelan deklarasi → `ReferenceError` →
   server tidak membalas → Cloudflare **502**.
5. Jangan bikin penanda substitusi sendiri (`%BASE%`); pakai `${JSON.stringify(base)}`.
6. Lebih aman menambah blok `<script>` baru daripada memecah IIFE yang ada.

## Percobaan yang di-rollback

Patch Tahap 1 pertama (penanda `%BASE%` + regex merusak blok script) — dibatalkan dengan
`git checkout -- server/src/publish.mjs`; `node --check` lolos (`PUBLISH OK`).

## Catatan keamanan

- `.env` (600) memuat credential OAuth dan session secret. Jangan dibaca, dicetak, atau
  di-commit; selalu `[REDACTED]`.
- Deck pengguna (`slides/`) adalah data runtime — jangan dipindah/migrasi tanpa
  pencadangan dan persetujuan eksplisit.
