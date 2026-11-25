/** Languages a deck can be written in. `auto` follows the document. */
export const LANGUAGES = [
  { id: 'id', label: 'Indonesia' },
  { id: 'auto', label: 'Sama dengan dokumen' },
  { id: 'en', label: 'English' },
];
export const DEFAULT_LANGUAGE = 'id';

const WORDS = {
  id: 'yang dan di untuk dengan dari pada dalam ini itu adalah akan oleh atau juga sebagai tidak dapat ke para serta bahwa karena lebih telah antara secara sebuah dalam'.split(' '),
  en: 'the of and to in is that for with as on are by this be from or an at which it was not have has were can their also more these been'.split(' '),
};

/** Guess whether a text is Indonesian or English by counting common function words. */
export function detectLanguage(text) {
  const sample = String(text).slice(0, 20_000).toLowerCase().match(/\p{L}+/gu) ?? [];
  const sets = Object.fromEntries(Object.entries(WORDS).map(([id, list]) => [id, new Set(list)]));
  let id = 0;
  let en = 0;
  for (const word of sample) {
    if (sets.id.has(word)) id += 1;
    if (sets.en.has(word)) en += 1;
  }
  return en > id * 1.2 ? 'en' : 'id';
}

/**
 * The language the finished deck is in. Only the AI translates, so a draft
 * built by the rule-based fallback always keeps the document's language.
 */
export function outputLanguage(choice, docLanguage, usedAi) {
  if (!usedAi || choice === 'auto') return docLanguage;
  return choice;
}

/** Text the program itself prints on a deck. */
export const DECK_TEXT = {
  id: {
    closing: 'Terima Kasih',
    aiNote: 'Draf ini disusun dengan bantuan AI. Periksa kembali isinya sebelum digunakan.',
  },
  en: {
    closing: 'Thank You',
    aiNote: 'This draft was prepared with the help of AI. Please review it before use.',
  },
};
