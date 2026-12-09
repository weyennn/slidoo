# Panduan Penggunaan Slidoo

**Slidoo** mengubah dokumen Anda menjadi draf presentasi. Anda mengunggah dokumen berformat PDF, DOCX, TXT, atau MD. Slidoo menyusun kerangka slide dan isinya, lalu menerbitkannya sebagai *deck* yang bisa langsung dipresentasikan dari browser.

> **Status panduan:** draf. Bagian login dan daftar deck per pengguna perlu dicek ulang di server sebelum dibagikan (lihat bagian 2 dan 6).

---

## 1. Sebelum mulai

### Yang Anda perlukan

- Browser modern (Chrome, Edge, atau Firefox).
- Dokumen sumber dalam format PDF, DOCX, TXT, atau MD, dengan ukuran maksimal **20 MB**.
- Kode akses bila halaman unggah meminta. Kode diberikan oleh pengelola Slidoo.
- Akun UGM (`@ugm.ac.id` atau `@mail.ugm.ac.id`) bila halaman meminta login.

### Yang perlu diketahui

- **Draf, bukan hasil akhir.** Slidoo menyusun kerangka dan isi awal dari dokumen Anda. Periksa, perbaiki, dan lengkapi sebelum dipresentasikan.
- **Format lama tidak didukung.** File `.doc` harus disimpan ulang sebagai `.docx` di Word.
- **Antrean.** Hanya beberapa dokumen diproses bersamaan. Bila ada dokumen lain sedang diproses, halaman menampilkan pesan *Menunggu giliran*.
- **Batas unggahan per jam.** Setiap pengguna dibatasi sejumlah unggahan dalam satu jam. Bila terlampaui, tunggu beberapa saat lalu coba lagi.

---

## 2. Masuk ke Slidoo

1. Buka alamat Slidoo yang diberikan pengelola, misalnya `/slidoo/`.
2. Bila halaman meminta login, masuk dengan akun Google UGM Anda.
3. Setelah masuk, Anda dapat membuka halaman unggah dan deck Anda sendiri.

Deck yang Anda buat bersifat privat. Orang lain tidak dapat membukanya dengan tautan biasa. Bila Anda membuka tautan deck milik orang lain, Slidoo menampilkan halaman *Deck ini privat*.

> **Catatan untuk pengelola:** pada catatan pengembangan, login dan isolasi deck per pemilik sudah berjalan di server. Daftar deck milik Anda di halaman utama belum tersambung pada salinan lokal terakhir. Periksa di server sebelum panduan ini dibagikan.

---

## 3. Mengunggah dokumen

Halaman unggah memuat tiga bagian: dokumen, pilihan, dan kode akses.

### Langkah 1: Pilih dokumen

- Seret dokumen ke kotak unggah, atau klik **pilih file**.
- Nama dan ukuran file tampil setelah dipilih. Klik **Hapus file** bila salah pilih.

### Langkah 2: Atur pilihan

| Pilihan | Isi | Keterangan |
|---|---|---|
| Judul | Opsional, maksimal 110 karakter | Bila dikosongkan, judul diambil dari dokumen |
| Jumlah halaman | Otomatis, 5, 8, 12, atau 15 | Otomatis membiarkan Slidoo menentukan jumlah halaman |
| Tema | Official, Midnight, atau Heritage | Mengatur warna dan suasana deck |

Tema **Official** berlatar terang. Tema **Midnight** dan **Heritage** berlatar gelap. Pratinjau di halaman memperlihatkan tampilan tema yang dipilih.

### Langkah 3: Isi kode akses

Bila pengelola menyediakan kode akses, isi kolom **Kode akses** sebelum mengunggah. Tanpa kode yang benar, Slidoo menolak unggahan dengan pesan kode akses salah.

### Langkah 4: Mulai

Klik **Buat draf slide**. Tombol ini aktif setelah dokumen dipilih dan, bila diminta, kode akses sudah diisi.

---

## 4. Memantau proses

Setelah unggahan dimulai, halaman menampilkan lima langkah berurutan:

1. **Mengunggah dokumen.** Berkas dikirim ke server.
2. **Membaca isi dokumen.** Teks, judul, dan bagian dokumen diambil.
3. **Menyusun kerangka slide.** Isi dibagi menjadi bagian dan halaman.
4. **Menulis halaman.** Isi setiap halaman disusun.
5. **Menerbitkan deck.** Deck dibangun dan dipublikasikan.

Bila sudah selesai, halaman menampilkan **Deck siap** dan tombol **Buka deck**. Bila gagal, halaman menampilkan **Deck belum berhasil dibuat** beserta alasannya, dan tombol **Coba lagi** tersedia.

Jika proses terlalu lama, biarkan halaman terbuka sampai langkah terakhir. Bila koneksi terputus, catat judul dokumen dan hubungi pengelola untuk memeriksa apakah deck sudah terbentuk.

### Kerangka AI atau aturan otomatis

Slidoo dapat menyusun kerangka dengan dua cara.
- **Dengan AI.** Kerangka disusun dari isi dokumen, lengkap dengan catatan pembicara.
- **Dengan aturan otomatis.** Dipakai bila layanan AI tidak aktif atau gagal. Hasilnya lebih sederhana, dan catatan pembicara biasanya tidak ada.

Halaman menampilkan peringatan bila penyusunan dengan AI gagal dan Slidoo beralih ke aturan otomatis. Cara ini tidak menghentikan proses.

---

## 5. Menyajikan deck

Setelah deck siap, buka tautannya di browser.

| Tindakan | Cara |
|---|---|
| Pindah halaman | Tombol panah kiri dan kanan, PageUp, atau PageDown |
| Mode layar penuh | Tekan **F** |
| Keluar layar penuh | Tekan **Esc** |
| Pindah halaman saat layar penuh | Spasi atau panah kanan untuk maju, panah kiri untuk mundur |

Catatan pembicara tampil di tampilan presenter. Bila Anda ingin mengubah catatan itu, tanyakan kepada pengelola atau gunakan alur penyuntingan yang disediakan tim Anda.

---

## 6. Mengelola deck

- **Membuka deck.** Gunakan tautan yang muncul di halaman **Deck siap**, atau buka dari daftar deck bila tersedia.
- **Menghapus deck.** Catatan pengembangan menyebut tombol hapus pada kartu deck sudah ada di server. Penghapusan tidak dapat dibatalkan. Pastikan kembali bahwa tombol itu tampil di server sebelum mengandalkannya.
- **Mengunggah dokumen lain.** Klik **Unggah dokumen lain** setelah deck selesai.

Sebelum menghapus deck, pastikan Anda sudah menyimpan salinan bila diperlukan.

---

## 7. Penyuntingan isi

Halaman unggah menyebut bahwa semua teks bisa diedit setelah deck dibuat. Namun cara penyuntingannya belum tercantum di kode lokal yang dipakai untuk menyusun panduan ini. Konfirmasi dengan pengelola sebelum Anda mengandalkannya untuk perbaikan.

---

## 8. Masalah umum

| Gejala | Kemungkinan penyebab | Yang bisa dilakukan |
|---|---|---|
| Pesan *Kode akses salah* | Kode belum diisi atau keliru | Periksa kode dari pengelola |
| Pesan *Format file tidak didukung* | Format bukan PDF, DOCX, TXT, atau MD | Simpan ulang dokumen dalam format yang didukung |
| Pesan *File .doc lama belum didukung* | File masih `.doc` | Simpan sebagai `.docx` di Word |
| Pesan ukuran melebihi batas | Lebih dari 20 MB | Kurangi ukuran dokumen, misalnya dengan mengompres gambar di dalamnya |
| Pesan *Terlalu banyak unggahan* | Batas per jam tercapai | Tunggu beberapa saat, lalu coba lagi |
| Pesan *Server sedang sibuk* | Antrean penuh | Coba lagi beberapa menit kemudian |
| Deck belum muncul setelah proses | Koneksi terputus atau server dimulai ulang | Muat ulang halaman, lalu periksa daftar deck |
| Peringatan AI gagal | Layanan AI tidak bisa dihubungi | Deck tetap dibuat dengan aturan otomatis; periksa isinya |

---

## 9. Batas dan kehati-hatian

- **Hasil adalah draf.** Periksa setiap angka, nama, dan kutipan terhadap dokumen asli.
- **Dokumen Anda bersifat rahasia.** Unggah hanya dokumen yang boleh diproses. Ketentuan penggunaan data mengikuti kebijakan instansi.
- **Jangan membagikan kode akses** kepada pihak yang tidak berwenang.

---

## Bantuan

Bila menemui masalah yang tidak tercantum di sini, catat langkah yang dilakukan, pesan yang muncul, dan judul dokumen yang diunggah, lalu hubungi pengelola Slidoo.
