import type { OpenSlideConfig } from '@open-slide/core';

const openSlideConfig: OpenSlideConfig = {
  // Override at build time with OPEN_SLIDE_BASE, e.g. /slidoo/.
  base: process.env.OPEN_SLIDE_BASE || '/',
  // Per-user builds point this at a folder of links to one user's decks.
  ...(process.env.SLIDOO_SLIDES_DIR ? { slidesDir: process.env.SLIDOO_SLIDES_DIR } : {}),
};

export default openSlideConfig;
