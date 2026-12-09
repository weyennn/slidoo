# Riset rujukan: penyusunan slide yang baik, dan adaptasinya di Slidoo

Dikumpulkan 9 Des 2026 dari pencarian web. Sebagian besar sumber sekunder (panduan universitas, blog, ringkasan); buku aslinya belum dibaca. Kolom "Dipakai di Slidoo" menunjuk aturan di `SYSTEM_PROMPT` (`server/src/ai.mjs`) atau kode.

## 1. Ringkasan temuan dan adaptasinya

| Rujukan | Temuan | Dipakai di Slidoo |
|---|---|---|
| Assertion-evidence (Michael Alley) | Judul berupa kalimat pernyataan, satu gagasan per slide, bukti berupa visual. Catatan: peneliti lain belum bisa mereplikasi hasil recall Alley; bukti masih menjanjikan, belum pasti. | Judul pernyataan; judul `figure`/`table` menyebut apa yang perlu dilihat pembaca; satu gagasan per slide |
| Pyramid Principle (Barbara Minto) | Jawaban dulu, lalu argumen pendukung, lalu bukti. Alur tanya-jawab: situasi, komplikasi, pertanyaan, jawaban. | Pembuka memuat situasi, masalah, pertanyaan, jawaban bila dokumen menyebutnya; bagian yang tidak mendukung pesan utama dibuang |
| Prinsip pembelajaran multimedia (Richard Mayer) | Koherensi (buang yang tidak perlu), pemberian isyarat, redundansi (jangan ulangi narasi di layar), segmentasi (pecah jadi bagian pendek). | Slide pengisi dilarang; catatan tidak mengulang poin; slide pemisah per bagian; batas kata per slide |
| Panduan ceramah ilmiah | Sekitar satu slide per menit (dua menit untuk slide tabel, grafik, persamaan); teks 5 sampai 7 baris; aturan 6x6 atau 7x7 hanya patokan praktis, bukan standar. | Bidikan poin 8 sampai 12 kata dan kurang dari 45 kata per slide. Jumlah slide per menit belum dipakai (belum ada input durasi) |
| Aksesibilitas (WCAG dan panduan universitas) | Judul slide unik dan deskriptif, teks alternatif untuk gambar, kontras 4,5:1 (3:1 untuk teks besar), huruf badan 18 sampai 24 pt, jangan hanya mengandalkan warna. Ukuran huruf itu praktik terbaik, bukan syarat WCAG. | Judul unik; teks alternatif gambar kini memakai judul plus keterangan; kontras tema UGM sudah dicek WCAG AA |
| Visualisasi data (Storytelling with Data, think-cell, Duarte) | Judul berupa takeaway, buang elemen dekoratif, tabel dengan garis minimal dan header tebal, pilih bentuk sesuai tugas analitik. | Tabel hanya memuat baris dan kolom yang dibutuhkan, satuan di header; `table` untuk 3 item atau lebih dengan ukuran sama |
| Catatan pembicara (Toastmasters, GVSU, Microsoft) | Catatan berupa frasa ringkas, bukan naskah; detail di luar slide ditaruh di catatan; transisi antarslide berguna. | Catatan jadi poin bicara 3 sampai 5 kalimat atau frasa, memuat bukti dan penghubung |
| Sembilan peristiwa instruksi (Robert Gagne) | Nyatakan tujuan di awal dan kaitkan dengan penilaian; pakai sebagai daftar periksa cakupan; slide saja tidak menjamin belajar. | Preset `teaching` membuka dengan slide tujuan pembelajaran dan menutup dengan takeaway yang cermin tujuan |
| Kesetiaan pada sumber (PresentBench, SlideBot, AquiLLM) | Kegagalan umum: statistik karangan dan pergeseran halus ("subtle drift", kualifikasi hilang). Penilaian LLM-as-judge cenderung terlalu optimis; daftar periksa biner per deck lebih andal. | Angka dipertahankan persis; kualifikasi ("sekitar", "hanya", "pada kelompok A") wajib dipertahankan; pemeriksaan diri sebelum menjawab |

## 2. Belum diadaptasi (usulan)

1. **Input durasi presentasi** di form unggah (misalnya 10, 20, 45 menit) untuk menghitung jumlah slide, sekitar satu slide per menit dan dua menit untuk tabel atau gambar.
2. **Pemeriksa angka otomatis**: bandingkan setiap angka di slide dengan teks dokumen, tandai yang tidak ditemukan sebagai peringatan di halaman hasil. Ini menjawab risiko statistik karangan.
3. **Daftar periksa biner per deck** (gaya PresentBench) sebagai tes: judul unik, setiap angka ada di sumber, tiap gambar sekali.
4. **Batas teks lebih ketat di kode** (`LIMITS`): poin 120 karakter dan 5 poin masih melebihi patokan 6x6; mengubahnya memengaruhi editor dan tes, jadi perlu keputusan.
5. **Isyarat visual (signaling)**: cetak tebal istilah kunci pada poin.
6. **Deskripsi gambar lewat model** untuk teks alternatif yang lebih baik (kode lama sudah ada di riwayat git).
7. **Standar berbahasa Indonesia**: belum ada pedoman resmi jumlah kata per slide yang saya temukan; buku Priyanto (2009, UNY) membahas "jumlah kata per slide dan penggunaan bullet" tetapi isinya belum diverifikasi.

## 3. Sumber

- Assertion-evidence: Harvard Catalyst, [Slides](https://catalyst.harvard.edu/writing-communication-center/visualize-science/slides); Penn State, [Scientific presentations](https://writing.engr.psu.edu/research.html); UNM, [Checklist for assertion evidence slides](https://cpl.health.unm.edu/AssetListing/Using-PowerPoint-Effectively-4223/Checklist-for-Assertion-Evidence-Slides-11213); Northeastern, [Guidelines for better slides](https://course.khoury.northeastern.edu/cs7976f19/Materials/Slide-guidelines.html)
- Pyramid Principle: [think-cell](https://www.think-cell.com/en/resources/content-hub/using-the-pyramid-principle-to-build-better-powerpoint-presentations); [SlideModel](https://slidemodel.com/presenting-using-the-pyramid-principle/); [Management Consulted](https://managementconsulted.com/pyramid-principle/)
- Mayer: [UNH ringkasan](https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf); [Dartmouth](https://services.dartmouth.edu/TDClient/1806/Portal/KB/PrintArticle?ID=171655); [NUS](https://medicine.nus.edu.sg/medixperience/scholarly-article/mayers-12-principles-of-multimedia-instruction/)
- Ceramah ilmiah: Michael Ernst, [How to give a technical presentation](https://homes.cs.washington.edu/~mernst/advice/giving-talk.html); Naegle, [10 simple rules for effective presentation slides](https://www.ayoob.csb.pitt.edu/wp-content/uploads/2023/10/10-Simple-rules-for-effective-presentation-slides-Naegle-1.pdf); [Harvard slide checklist](https://hsph.harvard.edu/research/health-communication/resources/slide-checklist/)
- Aksesibilitas: NYC MOPD, [Accessible slidedecks guide](https://www.nyc.gov/site/mopd/publications/guides/accessible-slidedecks-guide.page); Ohio State, [Accessible PowerPoint](https://it.osu.edu/das/getting-started/producing-accessible-digital-content/powerpoint-presentations); Texas Tech, [Quick guide](https://www.ttu.edu/accessibility/digital-accessibility/docs/accessible-powerpoint-guide.html)
- Data: [Storytelling with Data, structure your slides](https://www.storytellingwithdata.com/blog/structuring-a-slide); [think-cell, data story](https://www.think-cell.com/en/blog/how-to-tell-a-better-data-story-one-slide-at-a-time); [Duarte](https://www.duarte.com/?p=13241); [Throughline](https://www.throughlinegroup.com/client-resources/public-speaking-report-8-5-ways-to-design-better-data-slides/)
- Catatan pembicara: [Toastmasters, Good notes](https://toastmasters.org/magazine/magazine-issues/2018/mar2018/good-notes); [GVSU Speech Lab](https://www.gvsu.edu/speechlab/speakers-notes-14); [The Speaker Lab](https://thespeakerlab.com/blog/speaker-notes/)
- Gagne: [UF CITT](https://citt.it.ufl.edu/resources/course-development/the-learning-process/designing-the-learning-experience/gagnes-9-events-of-instruction/); [NIU](https://www.niu.edu/citl/resources/guides/instructional-guide/gagnes-nine-events-of-instruction.shtml)
- Kesetiaan pada sumber: [PresentBench](https://arxiv.org/pdf/2603.07244); [SlideBot](https://arxiv.org/html/2511.09804v1); [SlideModel, hallucination checker](https://slidemodel.com/ai-hallucination-checker-for-presentations/)
- Indonesia: [Priyanto 2009, UNY](https://eprints.uny.ac.id/51379/1/Desain%20Visual%20Presentasi%20Multimedia-Priyanto%202009.pdf); [Smallppt, aturan teks](https://smallppt.com/id/blog/presentation-tips/how-much-text-is-too-much); [AhaSlides, aturan 7x7](https://ahaslides.com/id/blog/what-is-7x7)
