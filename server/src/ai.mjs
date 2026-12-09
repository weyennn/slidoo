import Anthropic from '@anthropic-ai/sdk';
import { blocksToText } from './extract.mjs';
import { LIMITS, normalizeOutline } from './outline.mjs';

const OUTLINE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'subtitle', 'slides'],
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string' },
    slides: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['layout', 'eyebrow', 'title', 'bullets', 'cards', 'body', 'notes', 'image', 'table'],
        properties: {
          layout: { type: 'string', enum: ['agenda', 'section', 'bullets', 'cards', 'statement', 'figure', 'table'] },
          eyebrow: { type: 'string' },
          title: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
          cards: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['heading', 'body'],
              properties: { heading: { type: 'string' }, body: { type: 'string' } },
            },
          },
          body: { type: 'string' },
          notes: { type: 'string' },
          image: { type: 'integer' },
          table: {
            type: 'object',
            additionalProperties: false,
            required: ['headers', 'rows'],
            properties: {
              headers: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
            },
          },
        },
      },
    },
  },
};

export const SYSTEM_PROMPT = `You turn a document into the outline of a presentation deck. The deck is rendered by a program into fixed 1920×1080 slides using an official Universitas Gadjah Mada theme, and a presenter will then edit it, so the outline has to be faithful to the document and fit the slide layouts.

The program adds a cover (from "title" and "subtitle") and a closing page by itself. You write only the slides in between.

Each slide uses one layout, and only the fields that layout reads are shown; leave the others as an empty string or empty array:
- "agenda": title plus "bullets" listing the parts of the talk (at most ${LIMITS.agendaItems}, each under ${LIMITS.agendaItem} characters). Use it at most once, as the first slide, and only when the deck has at least five slides.
- "section": a divider that opens a major part. Reads title and "body" (one optional line under ${LIMITS.subtitle} characters).
- "bullets": title plus 3 to ${LIMITS.bullets} "bullets", each one idea under ${LIMITS.bullet} characters.
- "cards": title plus 2 or 3 "cards" for parallel items such as options, phases or findings. Each card has a "heading" under ${LIMITS.cardHeading} characters and a "body" under ${LIMITS.cardBody} characters.
- "statement": title plus a "body" paragraph under ${LIMITS.body} characters, for a definition, a research question, or one key result.
- "figure": title plus an "image" and an optional "body" caption under ${LIMITS.caption} characters. Use it only for a picture, chart or diagram the document contains.
- "table": title plus "table" with 2 to ${LIMITS.tableCols} "headers" and 1 to ${LIMITS.tableRows} "rows" (each cell under ${LIMITS.tableCell} characters), plus an optional "body" caption under ${LIMITS.caption} characters. Use it for concise comparisons or quantitative summaries from the document; leave "table" as { "headers": [], "rows": [] } on every other layout.

The document text may contain markers such as "[Gambar 3]" or "[Gambar 3: description]" where a picture, chart or diagram sits. You cannot see these pictures, so judge them from the text around the marker. A slide can show one picture: set "image" to that picture's number (on a "figure" slide, or on a "bullets" slide whose points explain it). Use each picture at most once, and only when the surrounding text shows it is a substantive figure; skip decorative or unclear ones. Set "image" to 0 on every other slide, and on all slides when the document has no markers.

Every slide also has an "eyebrow" (a short label under ${LIMITS.eyebrow} characters naming the part it belongs to, such as "Metodologi") and a "title" under ${LIMITS.title} characters. Text beyond these limits is cut off by the program, so stay inside them.

"notes" are speaker notes: two to four sentences the presenter can say aloud for that slide, including the specifics (figures, names, citations) that are too detailed for the slide itself.

Take every claim, number and name from the document; when it does not say something, leave it out. Skip front matter and back matter such as approval pages, tables of contents, acknowledgements and reference lists. Vary the layouts where the content supports it, since a deck of nothing but bullet lists is tiring to watch.`;

const LANGUAGE_RULES = {
  id: `Write every field (titles, bullets, cards, notes, the deck title and subtitle) in Indonesian, even when the document is in another language. Do not translate word for word. Rewrite each idea the way an Indonesian presenter would say it: standard, natural Bahasa Indonesia (EYD/PUEBI), active voice where it reads better, no calques of English sentence structure, and no stiff or archaic phrasing. Use the established Indonesian term where one is in common use (for example "pemodelan topik", "tata kelola"). Keep proper nouns, names of institutions and tools, titles of works, acronyms, formulas, numbers and direct quotations as they are, and keep an English technical term only when Indonesian speakers normally use it untranslated.`,
  en: `Write every field in English, even when the document is in another language. Use natural, idiomatic English rather than a literal translation. Keep proper nouns, names of institutions, titles of works, acronyms, formulas, numbers and direct quotations as they are.`,
  auto: `Write in the language of the document.`,
};

const STYLE_RULES = {
  standard: '',
  academic: `Presentation style: Academic / Seminar. Foreground research questions, methodology, quantitative findings, and objective conclusions.`,
  executive: `Presentation style: Executive Briefing. Lead with the bottom line, key metrics, strategic implications, and actionable recommendations; keep slides crisp and scannable.`,
  teaching: `Presentation style: Teaching / Training Material. Introduce core concepts progressively, highlight clear definitions and concrete examples, and finish with key takeaways.`,
};

export function userPrompt({ text, filename, pages, title, truncated, lang, style = 'standard' }) {
  const count =
    pages === null
      ? 'Choose the number of slides the content needs, between 3 and 13.'
      : `Write exactly ${pages - 2} slides.`;
  const titleLine = title
    ? `Use this deck title exactly: ${title}`
    : 'Take the deck title from the document; "subtitle" is one line of context such as the author, programme or occasion, or an empty string if the document gives none.';
  const note = truncated
    ? '\n\nThe document was longer than what is shown; only its first part is included. Outline what is here.'
    : '';
  const language = LANGUAGE_RULES[lang] ?? LANGUAGE_RULES.auto;
  const styleRule = STYLE_RULES[style] ? `\n\n${STYLE_RULES[style]}` : '';
  return `<document filename=${JSON.stringify(filename)}>\n${text}\n</document>\n\n${language}${styleRule}\n\n${count} ${titleLine}${note}`;
}

/**
 * Ask Claude for the outline. Throws on any failure; the caller falls back to
 * the rule-based outline.
 * @returns {Promise<{ outline: import('./outline.mjs').Outline, truncated: boolean }>}
 */
export async function aiOutline(doc, { pages, title, filename, config, signal, lang = 'auto', style = 'standard' }) {
  const client = new Anthropic();
  const full = blocksToText(doc.blocks);
  const truncated = full.length > config.ai.maxInputChars;
  const text = truncated ? full.slice(0, config.ai.maxInputChars) : full;

  const stream = client.beta.messages.stream(
    {
      model: config.ai.model,
      max_tokens: 32000,
      // A request the safety classifiers decline is re-run on the fallback
      // model Anthropic recommends for that refusal category.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: OUTLINE_SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt({ text, filename, pages, title: title || '', truncated, lang, style }) }],
    },
    { signal },
  );
  const message = await stream.finalMessage();

  if (message.stop_reason === 'refusal') throw new Error('model declined the request');
  if (message.stop_reason === 'max_tokens') throw new Error('model output was cut off');
  const json = message.content.find((block) => block.type === 'text')?.text;
  if (!json) throw new Error('model returned no text');

  const outline = normalizeOutline(JSON.parse(json), {
    pages,
    fallbackTitle: title || doc.title || 'Presentasi',
    imageIds: new Set((doc.images ?? []).map((image) => image.id)),
  });
  if (title) outline.title = title;
  return { outline, truncated };
}

/** A short reason for the server log and the job's warning list. */
export function describeAiError(error) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'waktu tunggu layanan AI habis';
  if (error instanceof Anthropic.AuthenticationError) return 'kunci API tidak valid';
  if (error instanceof Anthropic.PermissionDeniedError) return 'kunci API tidak punya akses ke model';
  if (error instanceof Anthropic.NotFoundError) return 'model tidak ditemukan';
  if (error instanceof Anthropic.RateLimitError) return 'batas pemakaian API tercapai';
  if (error instanceof Anthropic.BadRequestError) return 'permintaan ditolak API';
  if (error instanceof Anthropic.APIConnectionError) return 'layanan AI tidak bisa dihubungi';
  if (error instanceof Anthropic.APIError) return `layanan AI bermasalah (HTTP ${error.status})`;
  return 'layanan AI mengembalikan hasil yang tidak bisa dipakai';
}
