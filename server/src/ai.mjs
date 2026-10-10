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
        required: ['layout', 'eyebrow', 'title', 'bullets', 'cards', 'body', 'notes'],
        properties: {
          layout: { type: 'string', enum: ['agenda', 'section', 'bullets', 'cards', 'statement'] },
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
        },
      },
    },
  },
};

const SYSTEM_PROMPT = `You turn a document into the outline of a presentation deck. The deck is rendered by a program into fixed 1920×1080 slides using an official Universitas Gadjah Mada theme, and a presenter will then edit it, so the outline has to be faithful to the document and fit the slide layouts.

The program adds a cover (from "title" and "subtitle") and a closing page by itself. You write only the slides in between.

Each slide uses one layout, and only the fields that layout reads are shown; leave the others as an empty string or empty array:
- "agenda": title plus "bullets" listing the parts of the talk (at most ${LIMITS.agendaItems}, each under ${LIMITS.agendaItem} characters). Use it at most once, as the first slide, and only when the deck has at least five slides.
- "section": a divider that opens a major part. Reads title and "body" (one optional line under ${LIMITS.subtitle} characters).
- "bullets": title plus 3 to ${LIMITS.bullets} "bullets", each one idea under ${LIMITS.bullet} characters.
- "cards": title plus 2 or 3 "cards" for parallel items such as options, phases or findings. Each card has a "heading" under ${LIMITS.cardHeading} characters and a "body" under ${LIMITS.cardBody} characters.
- "statement": title plus a "body" paragraph under ${LIMITS.body} characters, for a definition, a research question, or one key result.

Every slide also has an "eyebrow" (a short label under ${LIMITS.eyebrow} characters naming the part it belongs to, such as "Metodologi") and a "title" under ${LIMITS.title} characters. Text beyond these limits is cut off by the program, so stay inside them.

"notes" are speaker notes: two to four sentences the presenter can say aloud for that slide, including the specifics (figures, names, citations) that are too detailed for the slide itself.

Use plain text only: no arrows, check marks, emoji, bullet glyphs, ellipsis, or long dashes. Join ideas with commas, colons, or parentheses. Write in the language of the document. Take every claim, number and name from the document; when it does not say something, leave it out. Skip front matter and back matter such as approval pages, tables of contents, acknowledgements and reference lists. Vary the layouts where the content supports it, since a deck of nothing but bullet lists is tiring to watch.`;

function userPrompt({ text, filename, pages, title, truncated }) {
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
  return `<document filename=${JSON.stringify(filename)}>\n${text}\n</document>\n\n${count} ${titleLine}${note}`;
}

/**
 * Ask Claude for the outline. Throws on any failure; the caller falls back to
 * the rule-based outline.
 * @returns {Promise<{ outline: import('./outline.mjs').Outline, truncated: boolean }>}
 */
export class AiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * Ask the model for the outline through the OpenAI-compatible gateway
 * (ANTHROPIC_BASE_URL + /v1/chat/completions). Throws on any failure; the
 * caller falls back to the rule-based outline.
 * @returns {Promise<{ outline: import('./outline.mjs').Outline, truncated: boolean }>}
 */
export async function aiOutline(doc, { pages, title, filename, config, signal }) {
  const full = blocksToText(doc.blocks);
  const truncated = full.length > config.ai.maxInputChars;
  const text = truncated ? full.slice(0, config.ai.maxInputChars) : full;
  const base = (process.env.ANTHROPIC_BASE_URL || '').replace(/\/+$/, '');
  const key = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || '';

  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: config.ai.model,
      max_tokens: 16000,
      stream: false,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `${SYSTEM_PROMPT}\n\nReply with one JSON object matching this JSON schema: ${JSON.stringify(OUTLINE_SCHEMA)}` },
        { role: 'user', content: userPrompt({ text, filename, pages, title: title || '', truncated }) },
      ],
    }),
  });
  if (!response.ok) throw new AiError(response.status, `HTTP ${response.status}`);

  const body = await response.json();
  const choice = body.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('model output was cut off');
  const json = choice?.message?.content;
  if (!json) throw new Error('model returned no text');

  const outline = normalizeOutline(JSON.parse(json), { pages, fallbackTitle: title || doc.title || 'Presentasi' });
  // The model can name a deck after something outside the document (a person,
  // a remembered name). A title the document never says is replaced.
  const haystack = full.toLowerCase().replace(/\s+/g, ' ');
  if (!title && outline.title && !haystack.includes(outline.title.toLowerCase())) {
    outline.title = doc.title || 'Presentasi';
  }
  if (title) outline.title = title;
  return { outline, truncated };
}

const PICTURE_PROMPT = 'Describe the picture for the presenter in two or three sentences, in the language of the document (Indonesian if unsure). Describe only what is visible. Do not invent numbers, names, dates or conclusions the picture does not show. If the picture is a logo, decoration or unreadable, say that in one sentence.';

/** One picture described for the speaker notes. Returns null when the model gives nothing usable. */
export async function describePicture(image, { config, signal }) {
  const base = (process.env.ANTHROPIC_BASE_URL || '').replace(/\/+$/, '');
  const key = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || '';
  const mime = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif' }[image.ext];
  if (!mime) return null;
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    signal: signal ?? AbortSignal.timeout(60000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: config.ai.model,
      max_tokens: 300,
      stream: false,
      messages: [
        { role: 'system', content: PICTURE_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this picture.' },
            { type: 'image_url', image_url: { url: `data:${mime};base64,${image.data.toString('base64')}` } },
          ],
        },
      ],
    }),
  });
  if (!response.ok) throw new AiError(response.status, `HTTP ${response.status}`);
  const body = await response.json();
  const text = body.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) return null;
  return text.trim().slice(0, 600);
}

/** A short reason for the server log and the job's warning list. */
export function describeAiError(error) {
  if (error instanceof AiError) {
    if (error.status === 401) return 'kunci API tidak valid';
    if (error.status === 403) return 'kunci API tidak punya akses ke model';
    if (error.status === 404) return 'model tidak ditemukan';
    if (error.status === 429) return 'batas pemakaian API tercapai';
    if (error.status === 400) return 'permintaan ditolak API';
    return `layanan AI bermasalah (HTTP ${error.status})`;
  }
  if (error?.name === 'TypeError') return 'layanan AI tidak bisa dihubungi';
  return 'layanan AI mengembalikan hasil yang tidak bisa dipakai';
}
