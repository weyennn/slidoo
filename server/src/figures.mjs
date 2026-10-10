import { describePicture } from './ai.mjs';

// A caption opens a sentence ("Gambar 1. ..."); a reference inside one ("lihat Gambar 1") does not count.
const CAPTION_RE = /(?<=^|[.!?]\s)(?:gambar|figure|fig\.?|grafik|bagan|diagram)\s*\d+\s*[.:]\s*[^.!?\n]{3,160}[.!?]?/gi;

function captionsIn(text) {
  return [...String(text ?? '').matchAll(CAPTION_RE)].map((match) => match[0].trim());
}

/** One slide per picture in the document, with its original caption and an AI description in the notes. */
export async function figureSlides(doc, { config }) {
  const slides = [];
  const used = new Set();
  for (const [index, image] of (doc.images ?? []).entries()) {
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
      eyebrow: 'Gambar',
      title: `Gambar ${index + 1}`,
      bullets: [],
      cards: [],
      body: caption,
      notes: description ? `Deskripsi gambar: ${description}` : '',
      figure: { name: image.name, data: image.data },
    });
  }
  return slides;
}
