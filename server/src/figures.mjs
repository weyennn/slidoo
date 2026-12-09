import { describePicture } from './ai.mjs';

// A caption opens a sentence ("Gambar 1. ..."); a reference inside one ("lihat Gambar 1") does not count.
const CAPTION_RE = /(?<=^|[.!?]\s)(?:gambar|figure|fig\.?|grafik|bagan|diagram)\s*\d+\s*[.:]\s*[^.!?\n]{3,160}[.!?]?/gi;
const LABEL_RE = /^(?:gambar|figure|fig\.?|grafik|bagan|diagram)\s*\d+\s*[.:]\s*/i;
const STOP = new Set(['yang', 'dengan', 'untuk', 'dari', 'pada', 'dalam', 'adalah', 'akan', 'atau', 'oleh', 'juga', 'tidak', 'dapat', 'serta', 'sebagai', 'bahwa', 'karena', 'tersebut', 'antara', 'lebih', 'telah', 'secara', 'this', 'that', 'with', 'from', 'have', 'were']);

function captionsIn(text) {
  return [...String(text ?? '').matchAll(CAPTION_RE)].map((match) => match[0].trim());
}

function words(text) {
  return String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((word) => word.length >= 4 && !STOP.has(word));
}

function slideText(slide) {
  return [slide.eyebrow, slide.title, slide.body, ...(slide.bullets ?? []), ...(slide.cards ?? []).flatMap((card) => [card.heading, card.body])].join(' ');
}

function clip(text, max = 90) {
  const value = String(text ?? '').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trim();
}

/** One slide per picture, with its caption and an AI description in the notes. `placeFigures` gives it a place and a title. */
export async function figureSlides(doc, { config }) {
  const slides = [];
  const used = new Set();
  for (const image of doc.images ?? []) {
    // The caption usually follows the picture, within the next few blocks.
    const nearby = doc.blocks.slice(image.afterBlock, image.afterBlock + 3).flatMap((block) => captionsIn(block.text));
    const caption = nearby.find((text) => !used.has(text)) ?? '';
    if (caption) used.add(caption);
    let description = null;
    if (config.ai.enabled) {
      try {
        description = await describePicture(image, { config });
      } catch {
        description = null;
      }
    }
    slides.push({
      layout: 'figure',
      eyebrow: '',
      title: '',
      bullets: [],
      cards: [],
      body: caption.replace(LABEL_RE, ''),
      notes: description ? `Deskripsi gambar: ${description}` : '',
      figure: { name: image.name, data: image.data },
      afterBlock: image.afterBlock,
    });
  }
  return slides;
}

/**
 * Put each picture slide after the slide that covers the text around the
 * picture, so the deck follows the document. Pictures keep their order.
 */
export function placeFigures(outline, doc, figures) {
  if (!figures.length) return outline;
  const blocks = doc.blocks ?? [];
  const slides = outline.slides;
  const pool = slides.map((slide, index) => ({ index, layout: slide.layout, tokens: new Set(words(slideText(slide))) }));
  const placed = [];
  let floor = -1;
  for (const figure of figures) {
    const at = Math.min(Math.max(figure.afterBlock ?? blocks.length, 0), blocks.length);
    let heading = '';
    for (let i = at - 1; i >= 0; i--) {
      if (blocks[i].kind === 'heading') {
        heading = blocks[i].text;
        break;
      }
    }
    const headingWords = new Set(words(heading));
    const nearWords = new Set(words(blocks.slice(Math.max(0, at - 2), at + 1).map((block) => block.text).join(' ')));
    let best = -1;
    let bestScore = 0;
    for (const item of pool) {
      if (item.layout === 'agenda') continue;
      let score = 0;
      for (const token of item.tokens) score += headingWords.has(token) ? 3 : nearWords.has(token) ? 1 : 0;
      // On a tie the later slide wins: a picture comes after the text about it.
      if (score > 0 && score >= bestScore) {
        best = item.index;
        bestScore = score;
      }
    }
    if (bestScore < 2) {
      // Nothing matches: fall back to where the picture sits in the document.
      best = slides.length ? Math.min(slides.length - 1, Math.max(0, Math.ceil((at / Math.max(blocks.length, 1)) * slides.length) - 1)) : -1;
    }
    const after = Math.max(best, floor);
    floor = after;
    const host = slides[after];
    const { afterBlock, ...slide } = figure;
    placed.push({ after, slide: { ...slide, eyebrow: host?.eyebrow ?? '', title: clip(heading || host?.title || outline.title) } });
  }
  const result = placed.filter((item) => item.after < 0).map((item) => item.slide);
  slides.forEach((slide, index) => {
    result.push(slide);
    for (const item of placed) if (item.after === index) result.push(item.slide);
  });
  outline.slides = result;
  return outline;
}
