# Visual check of the slide layouts

Builds three test decks (Official, Midnight, Heritage) that put every layout at its character limits (`LIMITS` in `server/src/outline.mjs`), opens them in headless Chrome, takes a screenshot of each page, and makes a contact sheet. Use it after changing `server/src/deck.mjs`, especially type sizes, so text that overflows the 1920 x 1080 canvas is seen before a deploy.

```
npm ci
scripts/visual-check/run.sh before-my-change
```

Look at the pages with the most text: bullets (page 4), bullets with a side picture (5), cards (6), the dense table (10). Output goes to `.slidoo/visual-check/<tag>/`, which git ignores.
