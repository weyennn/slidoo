import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
const ROOT = process.argv[2], OUT = process.argv[3], TAG = process.argv[4] || 'x';
const { renderDeck, loadThemePrelude } = await import(`${ROOT}/server/src/deck.mjs`);
const { LIMITS } = await import(`${ROOT}/server/src/outline.mjs`);
const w = (n, base) => { let s = base; while (s.length < n) s += ' ' + base; return s.slice(0, n).trim(); };
function crc(buf){let c,crcT=[];for(let n=0;n<256;n++){c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcT[n]=c>>>0}let r=0xffffffff;for(const b of buf)r=crcT[(r^b)&255]^(r>>>8);return(r^0xffffffff)>>>0}
function chunk(t,d){const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]);const c=Buffer.alloc(4);c.writeUInt32BE(crc(td));return Buffer.concat([l,td,c])}
function png(wd,ht){const raw=Buffer.alloc((wd*3+1)*ht);for(let y=0;y<ht;y++){raw[y*(wd*3+1)]=0;for(let x=0;x<wd;x++){const i=y*(wd*3+1)+1+x*3;raw[i]=40+(x*200/wd)|0;raw[i+1]=90+(y*120/ht)|0;raw[i+2]=160;if((x+y)%97<4){raw[i]=raw[i+1]=raw[i+2]=255}}}const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(wd,0);ihdr.writeUInt32BE(ht,4);ihdr[8]=8;ihdr[9]=2;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])}
const empty = (layout) => ({ layout, eyebrow: w(LIMITS.eyebrow, 'Metodologi riset'), title: w(LIMITS.title, 'Judul slide terpanjang yang diizinkan oleh batas karakter'), bullets: [], cards: [], body: '', notes: 'Catatan.', image: 0, table: null });
const slides = [
  { ...empty('agenda'), bullets: Array.from({ length: LIMITS.agendaItems }, (_, i) => w(LIMITS.agendaItem, `Bagian ${i + 1} pembahasan panjang`)) },
  { ...empty('section'), body: w(LIMITS.subtitle, 'Satu baris keterangan pembuka bagian') },
  { ...empty('bullets'), bullets: Array.from({ length: LIMITS.bullets }, (_, i) => w(LIMITS.bullet, `Poin ${i + 1} dengan fakta konkret dan angka 12,5 persen`)) },
  { ...empty('bullets'), bullets: Array.from({ length: 4 }, (_, i) => w(LIMITS.bullet, `Poin samping ${i + 1} yang menjelaskan gambar`)), image: 1 },
  { ...empty('cards'), cards: Array.from({ length: LIMITS.cards }, (_, i) => ({ heading: w(LIMITS.cardHeading, `Kartu ${i + 1} judul`), body: w(LIMITS.cardBody, 'Isi kartu yang menjelaskan temuan beserta angkanya') })) },
  { ...empty('statement'), body: w(LIMITS.body, 'Pernyataan utama atau definisi yang menjadi inti hasil penelitian') },
  { ...empty('figure'), image: 2, body: w(LIMITS.caption, 'Keterangan gambar dari dokumen asli') },
  { ...empty('figure'), image: 1 },
  { ...empty('table'), body: w(LIMITS.caption, 'Keterangan tabel'), table: { headers: Array.from({ length: LIMITS.tableCols }, (_, i) => w(LIMITS.tableCell, `Kolom ${i + 1} header panjang`)), rows: Array.from({ length: LIMITS.tableRows }, (_, r) => Array.from({ length: LIMITS.tableCols }, (_, c) => (c === 0 ? w(LIMITS.tableCell, `Baris ${r + 1} label panjang`) : `${(r + 1) * 1234.5}`))) } },
  { ...empty('table'), table: { headers: ['Indikator', '2023', '2024'], rows: [['Biaya (juta rupiah)', '1.250', '980'], ['Waktu (hari)', '14', '9'], ['Kepuasan (%)', '71', '88']] } },
];
const themes = ['ugm-official', 'ugm-midnight', 'ugm-heritage'];
for (const themeId of themes) {
  const prelude = await loadThemePrelude(ROOT, themeId);
  const id = `uji-${themeId.replace('ugm-', '')}-${TAG}`;
  const code = renderDeck({ title: w(LIMITS.deckTitle, 'Judul deck uji'), subtitle: 'Subjudul uji', slides }, { slideId: id, themeId, prelude, createdAt: '2026-12-09T00:00:00.000Z', source: 'uji.pdf', aiNote: true, language: 'id', imageFiles: { 1: 'image-1.png', 2: 'image-2.png' } });
  const dir = path.join(OUT, id);
  await fs.mkdir(path.join(dir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(dir, 'index.tsx'), code);
  await fs.writeFile(path.join(dir, 'assets', 'image-1.png'), png(640, 480));
  await fs.writeFile(path.join(dir, 'assets', 'image-2.png'), png(1600, 700));
  console.log(id, slides.length + 2, 'pages');
}
