# Panduan Penyusunan Slide oleh AI Slidoo

Panduan ini menjelaskan aturan yang dipakai AI Slidoo saat menyusun kerangka deck dari dokumen. Sumber kebenarannya adalah `SYSTEM_PROMPT` di `server/src/ai.mjs`; bila panduan ini diubah, ubah prompt itu dan jalankan tesnya.

## 1. Alur cerita

1. Sebelum menulis, AI menentukan satu pesan utama yang harus diingat pendengar dan menebak khalayaknya (mahasiswa, sejawat, pimpinan, publik) dari dokumen.
2. Deck dibuka dengan jawaban atau pokok utama, lalu latar dan tujuan, isi, dan hal yang mengikutinya.
3. Setiap slide harus menggerakkan cerita. Bila dokumen tipis, AI menulis lebih sedikit slide (dalam rentang yang diminta) dan tidak mengisi dengan pengulangan atau nasihat umum.

## 2. Struktur deck

1. Urutan: agenda (opsional), pembuka (latar dan tujuan), isi per bagian dokumen sesuai urutan aslinya, lalu kesimpulan atau rekomendasi. Sampul dan halaman penutup dibuat program.
2. Agenda hanya dipakai bila deck memiliki sedikitnya lima slide, dan hanya sekali sebagai slide pertama.
3. Slide pemisah (`section`) membuka tiap bagian besar bila deck sedikitnya delapan slide.
4. Satu slide membawa satu gagasan. Judul berupa pernyataan ("Biaya turun 30 persen"), bukan label ("Hasil").
5. Jumlah slide mengikuti panjang dokumen: kira-kira satu slide untuk satu sampai dua halaman sumber, dalam rentang yang diminta pengguna.
6. Tidak ada dua slide dengan judul yang sama. Slide dalam satu bagian memakai label atas (`eyebrow`) yang sama.
7. Butir agenda sama dengan judul slide pemisah, dengan urutan yang sama.
8. Kesimpulan berisi poin pelajaran atau rekomendasi yang bisa ditindaklanjuti dan dapat dilacak ke dokumen.

## 3. Pemilihan layout

| Isi | Layout |
|---|---|
| Daftar poin biasa | `bullets` (3 sampai 5 poin) |
| Item paralel (opsi, tahap, temuan) | `cards` (2 atau 3) |
| Definisi, pertanyaan riset, satu hasil utama | `statement` |
| Angka dan perbandingan | `table` (maks. 4 kolom, 5 baris) |
| Gambar lebar (grafik, diagram) | `figure` |

Jangan menaruh tiga slide `bullets` berturut-turut bila isinya cocok untuk layout lain.

## 4. Gambar dari dokumen

1. Pakai gambar hanya bila ia inti argumen: grafik, diagram, gambar tabel, foto objek bahasan, atau tangkapan layar. Lewati logo, hiasan, potret orang yang tidak dibahas, dan gambar yang tidak jelas.
2. Letakkan gambar di slide yang membahas teks di sekitarnya, bukan di akhir deck.
3. Gambar lebar memakai `figure`. Gambar kecil atau sempit memakai slide `bullets` dengan paling banyak 4 poin pendek yang menjelaskannya.
4. Jangan menempelkan gambar pada `agenda`, `section`, `cards`, atau `table`.
5. Satu gambar per slide, setiap gambar sekali, dan tidak lebih dari kira-kira satu slide dari tiga yang bergambar.
6. Keterangan gambar memakai keterangan asli dokumen ("Gambar 3: ...") tanpa labelnya, di bawah 140 karakter. Bila dokumen tidak punya keterangan, biarkan kosong.
7. Catatan pembicara menjelaskan apa yang ditunjukkan gambar dan poin yang didukungnya, hanya dari teks di sekitarnya.
8. Gambar kecil (sisi di bawah 120 piksel, luas di bawah 40.000 piksel persegi, atau berkas di bawah 3 KB) disaring otomatis sebagai logo atau hiasan.

## 5. Isi dan bahasa

Mutu poin:
- Setiap poin spesifik: memuat fakta konkret (angka dengan satuan, nama, tanggal, kondisi), bukan klaim kabur seperti "meningkatkan efisiensi" tanpa dasar.
- Poin berupa frasa pendek yang sejajar bentuknya, kata kunci di depan, bukan kalimat penuh dan bukan potongan menggantung.
- Bila teks melebihi batas, AI menulis ulang lebih ringkas, tidak mengandalkan pemotongan oleh program.
- Singkatan diuraikan saat pertama muncul. Angka ditulis persis seperti di dokumen: tidak dibulatkan, dikonversi, atau digabung.
- Alasan, sebab, dan hasil yang disebut dokumen dipertahankan, karena itulah yang membuat poin layak dipresentasikan.

Aturan umum:

1. Semua klaim, angka, dan nama berasal dari dokumen; bila tidak ada, jangan ditulis.
2. Poin berupa frasa singkat, bukan kalimat panjang. Istilah dan satuan konsisten.
3. Catatan pembicara (tiga sampai lima kalimat) berisi apa yang diucapkan tentang pokok slide, bukti di baliknya (angka rinci, nama, sumber, contoh), dan kalimat penghubung ke slide berikutnya, bukan mengulang poin.
4. Lewati halaman pengesahan, daftar isi, ucapan terima kasih, dan daftar pustaka.
5. Teks polos: tanpa panah, emoji, atau tanda pisah panjang.
6. Bahasa mengikuti pilihan pengguna (Indonesia, sama dengan dokumen, atau Inggris), ditulis ulang secara natural, bukan terjemahan per kata.

## 6. Pemeriksaan sebelum menjawab

AI memeriksa bahwa semua batas terpenuhi, jumlah slide sesuai permintaan, setiap angka, nama, dan klaim ada di dokumen, cerita terbaca runtut dari pokok utama ke kesimpulan, tidak ada slide pengisi, judul berupa pernyataan dan unik, dan tiap gambar dipakai sekali di slide yang cocok. Program lalu merapikan hasilnya sekali lagi (`normalizeOutline`): teks dipotong sesuai batas, gambar yang dipakai dua kali atau ditaruh di layout yang tidak cocok dikembalikan ke layout yang benar.

## 7. Preset gaya

`academic` menonjolkan pertanyaan riset, metode, temuan; `executive` menaruh kesimpulan dan rekomendasi di depan; `teaching` memperkenalkan konsep bertahap dan menutup dengan poin pelajaran. Preset menambah bobot di atas aturan dasar ini, bukan menggantikannya.

## 8. Batas yang tidak dilihat AI

AI tidak melihat isi gambar; ia menilai dari teks sekitar penanda `[Gambar n]`. Hasil akhir tetap perlu diperiksa pengguna di editor sebelum dipresentasikan.
