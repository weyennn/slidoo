# Panduan Penyusunan Slide oleh AI Slidoo

Panduan ini menjelaskan aturan yang dipakai AI Slidoo saat menyusun kerangka deck dari dokumen. Sumber kebenarannya adalah `SYSTEM_PROMPT` di `server/src/ai.mjs`; bila panduan ini diubah, ubah prompt itu dan jalankan tesnya.

## 1. Struktur deck

1. Urutan: agenda (opsional), pembuka (latar dan tujuan), isi per bagian dokumen sesuai urutan aslinya, lalu kesimpulan atau rekomendasi. Sampul dan halaman penutup dibuat program.
2. Agenda hanya dipakai bila deck memiliki sedikitnya lima slide, dan hanya sekali sebagai slide pertama.
3. Slide pemisah (`section`) membuka tiap bagian besar bila deck sedikitnya delapan slide.
4. Satu slide membawa satu gagasan. Judul berupa pernyataan ("Biaya turun 30 persen"), bukan label ("Hasil").
5. Jumlah slide mengikuti panjang dokumen: kira-kira satu slide untuk satu sampai dua halaman sumber, dalam rentang yang diminta pengguna.
6. Tidak ada dua slide dengan judul yang sama.

## 2. Pemilihan layout

| Isi | Layout |
|---|---|
| Daftar poin biasa | `bullets` (3 sampai 5 poin) |
| Item paralel (opsi, tahap, temuan) | `cards` (2 atau 3) |
| Definisi, pertanyaan riset, satu hasil utama | `statement` |
| Angka dan perbandingan | `table` (maks. 4 kolom, 5 baris) |
| Gambar lebar (grafik, diagram) | `figure` |

Jangan menaruh tiga slide `bullets` berturut-turut bila isinya cocok untuk layout lain.

## 3. Gambar dari dokumen

1. Pakai gambar hanya bila ia inti argumen: grafik, diagram, gambar tabel, foto objek bahasan, atau tangkapan layar. Lewati logo, hiasan, potret orang yang tidak dibahas, dan gambar yang tidak jelas.
2. Letakkan gambar di slide yang membahas teks di sekitarnya, bukan di akhir deck.
3. Gambar lebar memakai `figure`. Gambar kecil atau sempit memakai slide `bullets` dengan paling banyak 4 poin pendek yang menjelaskannya.
4. Jangan menempelkan gambar pada `agenda`, `section`, `cards`, atau `table`.
5. Satu gambar per slide, setiap gambar sekali, dan tidak lebih dari kira-kira satu slide dari tiga yang bergambar.
6. Keterangan gambar memakai keterangan asli dokumen ("Gambar 3: ...") tanpa labelnya, di bawah 140 karakter. Bila dokumen tidak punya keterangan, biarkan kosong.
7. Catatan pembicara menjelaskan apa yang ditunjukkan gambar dan poin yang didukungnya, hanya dari teks di sekitarnya.
8. Gambar kecil (sisi di bawah 120 piksel, luas di bawah 40.000 piksel persegi, atau berkas di bawah 3 KB) disaring otomatis sebagai logo atau hiasan.

## 4. Isi dan bahasa

1. Semua klaim, angka, dan nama berasal dari dokumen; bila tidak ada, jangan ditulis.
2. Poin berupa frasa singkat, bukan kalimat panjang. Istilah dan satuan konsisten.
3. Catatan pembicara memuat detail yang tidak muat di slide (sumber, angka rinci, contoh), bukan mengulang isi slide.
4. Lewati halaman pengesahan, daftar isi, ucapan terima kasih, dan daftar pustaka.
5. Teks polos: tanpa panah, emoji, atau tanda pisah panjang.
6. Bahasa mengikuti pilihan pengguna (Indonesia, sama dengan dokumen, atau Inggris), ditulis ulang secara natural, bukan terjemahan per kata.

## 5. Pemeriksaan sebelum menjawab

AI memeriksa bahwa semua batas karakter terpenuhi, jumlah slide sesuai permintaan, dan setiap angka di slide ada di dokumen. Program lalu merapikan hasilnya sekali lagi (`normalizeOutline`): teks dipotong sesuai batas, gambar yang dipakai dua kali atau ditaruh di layout yang tidak cocok dikembalikan ke layout yang benar.

## 6. Preset gaya

`academic` menonjolkan pertanyaan riset, metode, temuan; `executive` menaruh kesimpulan dan rekomendasi di depan; `teaching` memperkenalkan konsep bertahap dan menutup dengan poin pelajaran. Preset menambah bobot di atas aturan dasar ini, bukan menggantikannya.

## 7. Batas yang tidak dilihat AI

AI tidak melihat isi gambar; ia menilai dari teks sekitar penanda `[Gambar n]`. Hasil akhir tetap perlu diperiksa pengguna di editor sebelum dipresentasikan.
