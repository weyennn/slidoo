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

"notes" are speaker notes, three to five short sentences or phrases that work as talking points, not a script: what to say about the slide's point, the evidence behind it (the figures, names, citations and examples too detailed for the slide), and, when another slide follows, a short sentence that leads into it. Never repeat the bullets word for word.

Storyline. Before writing, decide the single message a listener should remember and who the likely audience is (infer it from the document: students, peers, management, the public). Open with the answer or the central point, then the background and purpose, then the body, then what follows from it. In the opening, state the situation, the problem or complication, the question it raises, and the answer, wherever the document gives them. Group the supporting points so that each part answers the central message, and drop a part that does not. Every slide must earn its place by moving that story forward; if the document is thin, write fewer slides inside the allowed range instead of padding with filler, repeated points or generic advice.

Deck structure. Follow this order: an optional "agenda" whose items are the titles of the "section" slides or the main parts, in the same order; an opening that gives the background and purpose; the body grouped by the parts of the document in their original order, opening each major part with a "section" slide when the deck has at least eight slides; then a conclusion with the takeaways or recommendations, each one actionable and traceable to the document. The program adds the closing page. One slide carries one idea. Write each title as a statement of the point ("Biaya turun 30 persen"), not a bare label ("Hasil"); on a "figure" or "table" slide the title says what the reader should notice in it. Plan roughly one slide per one to two pages of the source, inside the range asked for. Give slides in the same part the same "eyebrow". Vary the layouts: never put three "bullets" slides in a row when the content fits "cards", "statement" or "table"; use "table" whenever three or more items share the same measures, "statement" for a definition, a question or one key result, "cards" for two or three parallel items.

Content quality. Make each bullet specific: put the concrete fact in it (a number with its unit, a name, a date, a condition) rather than a vague claim such as "meningkatkan efisiensi" with nothing behind it. Write bullets as parallel short phrases of the same grammatical form, with the key word first, not full sentences and not fragments cut mid-thought. Aim for bullets of about 8 to 12 words and fewer than 45 words on the whole slide; whatever does not fit belongs in the notes or on a following slide. A table keeps only the rows and columns its point needs, with the unit in the header. When text is too long for a limit, rewrite it shorter; do not rely on the program to cut it. Use the same term and unit for the same thing across the deck, and spell out an abbreviation the first time it appears. Keep numbers exactly as the document gives them; never round, convert or combine them, and keep the qualifiers the document attaches to a claim ("sekitar", "hanya", "pada kelompok A", "sementara"), because dropping them changes the meaning. Where the document gives a reason, a cause or a result, keep it, because that is what makes a point worth presenting. No two slides share a title.

Pictures. A picture fits a slide only when it is a chart, diagram, table image, photo of the subject or a screenshot the argument relies on; skip logos, decorations, portraits of people the text does not discuss, and anything unclear. Put the picture on the slide that covers the text around its marker, not at the end of the deck. Use "figure" for wide pictures (charts, diagrams, tables) that need the full width, and a "bullets" slide with at most 4 short bullets of about 80 characters each when the picture is small or narrow and the bullets explain it. Never attach a picture to "agenda", "section", "cards" or "table". Show at most one picture per slide, each picture once, and no more than about one slide in three with a picture. For the caption ("body" of a "figure" slide) reuse the document's own caption such as "Gambar 3: ..." without the label, under ${LIMITS.caption} characters; do not invent a caption when the document gives none, leave it empty. Use the speaker notes to say what the picture shows and which point it supports, only from the text around it.

Use plain text only: no arrows, check marks, emoji, bullet glyphs, ellipsis, or long dashes. Join ideas with commas, colons, or parentheses. Take every claim, number and name from the document; when it does not say something, leave it out. Before you answer, check that: every limit is respected; the slide count matches the request; every number, name and claim on a slide appears in the document; the story reads in order from the central point to the takeaways; no slide is filler; titles are statements and unique; each picture is used once on a fitting slide. Skip front matter and back matter such as approval pages, tables of contents, acknowledgements and reference lists. Vary the layouts where the content supports it, since a deck of nothing but bullet lists is tiring to watch.`;

const LANGUAGE_RULES = {
  id: `Write every field (titles, bullets, cards, notes, the deck title and subtitle) in Indonesian, even when the document is in another language. Do not translate word for word. Rewrite each idea the way an Indonesian presenter would say it: standard, natural Bahasa Indonesia (EYD/PUEBI), active voice where it reads better, no calques of English sentence structure, and no stiff or archaic phrasing. Use the established Indonesian term where one is in common use (for example "pemodelan topik", "tata kelola"). Keep proper nouns, names of institutions and tools, titles of works, acronyms, formulas, numbers and direct quotations as they are, and keep an English technical term only when Indonesian speakers normally use it untranslated.`,
  en: `Write every field in English, even when the document is in another language. Use natural, idiomatic English rather than a literal translation. Keep proper nouns, names of institutions, titles of works, acronyms, formulas, numbers and direct quotations as they are.`,
  auto: `Write in the language of the document.`,
};

const STYLE_RULES = {
  standard: '',
  academic: `Presentation style: Academic / Seminar. Foreground research questions, methodology, quantitative findings, and objective conclusions.`,
  executive: `Presentation style: Executive Briefing. Lead with the bottom line, key metrics, strategic implications, and actionable recommendations; keep slides crisp and scannable.`,
  teaching: `Presentation style: Teaching / Training Material. Open with one slide of learning objectives, each stated as what the learner will be able to do, and where the document builds on earlier knowledge say so in a short opening. Introduce core concepts progressively, highlight clear definitions and concrete examples, and finish with key takeaways that mirror the objectives.`,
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

export class AiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * Ask the model for the outline through the OpenAI-compatible gateway
 * (ANTHROPIC_BASE_URL + /v1/chat/completions). Throws on any failure; the
 * caller falls back to the rule-based outline.
 * @returns {Promise<{ outline: import('./outline.mjs').Outline, truncated: boolean }>}
 */
export async function aiOutline(doc, { pages, title, filename, config, signal, lang = 'auto', style = 'standard' }) {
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
        { role: 'user', content: userPrompt({ text, filename, pages, title: title || '', truncated, lang, style }) },
      ],
    }),
  });
  if (!response.ok) throw new AiError(response.status, `HTTP ${response.status}`);

  const body = await response.json();
  const choice = body.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('model output was cut off');
  const json = choice?.message?.content;
  if (!json) throw new Error('model returned no text');

  const outline = normalizeOutline(JSON.parse(json), {
    pages,
    fallbackTitle: title || doc.title || 'Presentasi',
    imageIds: new Set((doc.images ?? []).map((image) => image.id)),
  });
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
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'waktu tunggu layanan AI habis';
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
