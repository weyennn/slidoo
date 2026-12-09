# Riset rujukan: tata letak (layout) slide, dan audit layout Slidoo

Dikumpulkan 9 Des 2026 dari pencarian web. Sumber sebagian besar panduan universitas dan blog praktisi, bukan standar baku; angka di bawah patokan praktis. Pendamping dari `RISET-PENYUSUNAN-SLIDE.md` (isi dan struktur).

## 1. Temuan

| Topik | Temuan | Catatan kekuatan bukti |
|---|---|---|
| Grid dan perataan | Susun elemen di atas grid; perataan buruk menciptakan kekacauan visual. Prinsip CRAP (kontras, pengulangan, perataan, kedekatan). | Panduan didaktik, konsisten |
| Ruang kosong | Ruang kosong membuat isi menonjol; tambah ruang di sekitar hal terpenting; beri satu gambar utama ruang di sekelilingnya. | Konsisten |
| Hierarki visual | Ukuran, ketebalan, dan posisi menunjukkan kepentingan; teks lebih besar dan tebal menandai pokok. Judul kira-kira dua kali ukuran isi, isi kira-kira 1,5 kali keterangan. | Konsisten |
| Kedekatan (Gestalt) | Judul dan label harus dekat dengan isinya; elemen berdekatan terbaca satu kelompok. | Konsisten |
| Margin | Sebuah sumber menyebut margin sedikitnya 1 inci. | Satu sumber saja, patokan kasar |
| Rasio | Gunakan 16:9; 4:3 di layar lebar menyisakan ruang hitam. | Konsisten |
| Ukuran huruf | Judul sekitar 28 sampai 44 pt, isi 18 sampai 24 pt; ukuran naik sesuai jarak penonton; batasi teks, jangan mengecilkan huruf. | Praktik terbaik, bukan syarat WCAG |
| Gambar dan teks | Satu gambar utama per slide, keterangan pendek di bawah gambar, jangan menaruh teks di atas gambar, gambar yang pecah diperkecil atau diganti. Tata letak "gambar di satu sisi, poin di sisi lain" lazim. | Konsisten; tidak ada angka pasti pembagian ruang |
| Tabel | Teks rata kiri, angka rata kanan, header mengikuti perataan kolomnya, tanpa kolom rata tengah, garis tipis atau tanpa garis, baris belang halus, buang isi yang tidak mendukung pokok. | Konsisten; tidak ada batas baris dan kolom pasti |
| Variasi layout | Batasi 3 sampai 5 jenis layout per deck; pembatas bagian minim teks dan gayanya sama; agenda memakai layout sama tiap muncul dan bisa menandai bagian aktif; tiga kolom cocok untuk perbandingan atau tahap, sekitar tiga poin per kolom, empat atau lima kolom menyulitkan. | Praktik vendor, patokan kasar |

## 2. Audit layout Slidoo terhadap temuan

Kanvas 1920 x 1080 piksel. Untuk membandingkan dengan patokan PowerPoint (slide 13,33 inci, 960 x 540 pt), saya memakai asumsi 1 pt = 2 piksel; ini perkiraan, bukan ukuran proyeksi nyata.

| Elemen | Sekarang | Setara pt | Patokan | Penilaian |
|---|---|---|---|---|
| Judul slide | 56 px | 28 pt | 28 sampai 44 pt | Batas bawah |
| Poin (`Bullet`) | 32 px | 16 pt | 18 sampai 24 pt | Di bawah patokan |
| Isi kartu | 26 px | 13 pt | 18 sampai 24 pt | Jauh di bawah |
| Judul kartu | 30 px | 15 pt | di atas isi | Di bawah |
| Keterangan gambar | 28 px | 14 pt | lebih kecil dari isi, tapi terbaca | Wajar, tapi isi kartu lebih kecil dari keterangan: hierarki janggal |
| Sel tabel | 26 px | 13 pt | 18 sampai 24 pt | Jauh di bawah |
| Catatan AI (`AiNote`) | 20 px | 10 pt | catatan kaki | Wajar untuk catatan kaki |
| Pernyataan (`Statement`) | 38 px | 19 pt | 18 sampai 24 pt | Sesuai |
| Tabel: perataan | semua kolom rata kiri | | angka rata kanan | Belum sesuai |
| Gambar | `contain`, keterangan di bawah, tidak ada teks di atas gambar | | sama | Sesuai |
| Gambar di samping poin | 640 x 540 px di sisi kanan | | satu gambar utama, ruang di sekitar | Sesuai |
| Layout | 7 jenis (agenda, section, bullets, cards, statement, figure, table) | | 3 sampai 5 per deck | Prompt sudah meminta variasi; perlu batas atas |
| Rasio | 16:9 | | 16:9 | Sesuai |

Kesimpulan audit: ukuran huruf isi (poin, kartu, tabel) lebih kecil daripada patokan umum untuk layar proyeksi. Ini temuan terpenting, tetapi mengubahnya berisiko: teks lebih besar bisa meluap dari batas karakter di `LIMITS` (poin 120 karakter, kartu 170, sel 55) sehingga perlu uji visual pada tiga tema.

## 3. Perubahan yang sudah dikerjakan (9 Des 2026)

Diuji secara visual dengan `scripts/visual-check/run.sh`: tiap layout pada batas karakter maksimum, tiga tema, tangkapan layar via Chrome tanpa kepala.

| Elemen | Sebelum | Sesudah |
|---|---|---|
| Poin (`Bullet`) | 32 px | 38 px (34 px bila ada gambar di samping) |
| Butir agenda | 32 px | 34 px |
| Judul kartu / isi kartu | 30 / 26 px | 34 / 30 px |
| Keterangan gambar | 28 px | 30 px |
| Sel tabel | 26 px | 28 px; tabel padat (lebih dari 12 sel) 24 px dengan padding lebih rapat |
| Kolom angka di tabel | rata kiri | rata kanan (kolom yang semua selnya angka, persen, atau Rp), header ikut |
| Catatan AI | di dasar slide (tertutup pita footer pada tema Official, bertumpuk dengan teks footer pada Midnight dan Heritage) | di kiri atas slide konten, selalu terbaca |

Hasil uji pada batas maksimum: semua layout muat di kanvas pada tiga tema. Slide dengan lima poin 120 karakter mepet ke footer (muat, tanpa tumpang tindih). Temuan tambahan dari uji visual: catatan AI sebelumnya tidak terlihat di tema Official dan bertumpuk dengan teks footer di dua tema lain; itu diperbaiki.

## 4. Usulan berikutnya (belum dikerjakan)

1. **Batas jenis layout per deck** di prompt: pakai paling banyak 5 jenis berbeda.
2. **Judul slide** 56 ke 60 atau 64 px (belum diuji meluap).
3. **Layout `statement`** meninggalkan separuh bawah slide kosong; ukuran huruf bisa dinaikkan ke 44 px.
4. **Agenda penanda bagian aktif** pada slide pemisah (mengulang agenda dengan bagian berjalan disorot). Butuh layout baru, jadi dikerjakan terpisah.
5. **Cek margin kanvas**: bandingkan padding bingkai tema dengan patokan 1 inci (sekitar 144 px di kanvas 1920).
6. Uji visual otomatis sudah ada (`scripts/visual-check/`); belum dipasang sebagai tes CI karena butuh Chrome.

## 5. Sumber

- Grid, ruang kosong, hierarki: [USC Scalar, Presentation matters](https://scalar.usc.edu/works/c2c-digital-magazine-spring--summer-2021/presentation-matters); [OpenStax, layout and design principles](https://openstax.org/books/workplace-software-skills/pages/6-3-formatting-microsoft-powerpoint-slides-layout-and-design-principles); [Lumen, Slide layout](https://courses.lumenlearning.com/wm-publicspeaking/chapter/slide-layout/); [Visme, presentation layout](https://visme.co/blog/presentation-layout/); [Gamma, beyond bullet points](https://gamma.app/insights/beyond-bullet-points-smarter-slide-design-in-gamma)
- CRAP dan Gestalt: [Presentation Zen, design fundamentals](https://presentationzen.com/blog/design-fundamentals-contrast-repetition-alignment-proximity); [UW-Madison Design Lab, CRAP](https://designlab.wisc.edu/resources/design-tips-and-tricks/crap-principles/); [MIT CommKit, slide design](https://mitcommlab.mit.edu/aeroastro/commkit/slide-design/)
- Gambar dan teks: [Lumen, Slide layout](https://courses.lumenlearning.com/wm-publicspeaking/chapter/slide-layout/); [NIU, effective slide presentations](https://www.niu.edu/citl/resources/toolkits/flexible-teaching/guide-to-course-materials/how-do-i-create-effective-slide-presentations.shtml); [UCSD, presentation design](https://multimedia.ucsd.edu/best-practices/presentation-design.html); [UCSF, slide design tips](https://meded.ucsf.edu/node/8625)
- Tipografi: [University of Waterloo, ukuran huruf](https://ece.uwaterloo.ca/~dwharder/Presentations/Guidelines/VisualAids/TextFormat/Size/); [think-cell, font size and face](https://think-cell.com/en/order/academics/becoming-visual/2/fontsize); [BrightCarbon, presentation font size](https://www.brightcarbon.com/blog/presentation-font-size); [MyFonts, typography for presentation graphics](https://www.myfonts.com/a/font/content/the-font-manual/typography-for-presentation-graphics-part-one)
- Tabel: [Cornell, slide tables](https://blogs.cornell.edu/ctiaccessibility/slides/slide-tables); [EU data visualisation guide, table scannability](https://data.europa.eu/apps/data-visualisation-guide/table-design-scannability); [SlideModel, presenting tables](https://slidemodel.com/table-presentation/); [Towards Data Science, five rules for designing tables](https://towardsdatascience.com/five-rules-for-designing-tables-a953a16e50f3/)
- Variasi layout: [Deckary, PowerPoint layout ideas](https://deckary.com/blog/powerpoint-layout-ideas); [Deckary, agenda slide](https://deckary.com/blog/agenda-slide-powerpoint); [Venngage, presentation layout ideas](https://venngage.com/blog/presentation-layout-ideas/)
