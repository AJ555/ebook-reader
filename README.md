# Quire

A calm, minimal ebook reader built to be easy on the eyes, with page turns that fold like paper under your finger.

Quire runs in any modern browser and can be installed as an app (PWA). Your books, highlights and reading history stay on your device in IndexedDB. Nothing is uploaded.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173 (development)

# or, for production:
npm run build
npm start            # serves ./dist on http://localhost:5173 (PORT=… to change)
```

Use `npm run dev` or `npm start` rather than opening `dist/` as plain static files. Both include a small proxy for Project Gutenberg downloads, which the in-app store needs because gutenberg.org doesn't send CORS headers.

## Features

**Reading**
- Paginated EPUB, PDF, TXT and HTML, laid out as one page or a two-page spread (picked automatically for wide screens)
- Page turns: **Curl** (the default: grab the page anywhere, at a corner, an edge or the middle, and it folds along a line that follows your finger, with a shaded flap, the next page or the paper's back showing on it, and soft shadows; with a mouse, drag a page by its outer edge), **Book** (a bending 3D leaf on a hinge), **Slide**, **Fade** or **None**, plus an optional synthesised paper sound
- Turn pages by tapping the left or right side, swiping, scrolling, or with ← → / Space / PageUp / PageDown
- Kindle-style footer that cycles between location, page, time left in chapter, time left in book and percent. The time estimates learn your reading speed
- Table of contents, a scrubber to jump anywhere, a "back to where you were" chip, and links inside the book that work
- Full-text search across the whole book

**Notes**
- Highlights in four colours, notes on highlights, and bookmarks (shown as a ribbon on the page)
- A Notebook panel that filters highlights, notes and bookmarks, and exports them to Markdown

**Look-ups (Kindle-style)**
- Dictionary (dictionaryapi.dev), Wikipedia summaries, and translation into 10 languages
- **Vocabulary builder**: every word you look up is saved with the sentence it came from, and you can practise them as flashcards
- **X-Ray**: the people, places and terms that recur in a book, each with a strip showing where it appears
- **Read aloud** with the browser's text-to-speech. Pages turn along with the voice

**Eye comfort**
- Five warm, low-glare themes (Paper, Sepia, Sage, Dusk, Night). None uses pure white or pure black
- A **warm light** filter that cuts blue light, plus an extra **dim** control
- Automatic Night theme from 8 pm to 6:30 am, applied before the page first paints so there's no bright flash
- **20-20-20 break reminders** every 20 minutes of reading
- Fonts chosen for readability: Literata, EB Garamond, Fraunces, Atkinson Hyperlegible (for low vision) and Inter. Size, line spacing, margins, justification, hyphenation and paragraph spacing are all adjustable
- Line length is capped at about 70 characters. The app follows the system's reduced-motion setting
- PDFs are tinted to match the theme, and inverted gently in dark themes

**Library**
- 16 public-domain classics come pre-installed (see below)
- **Discover**: browse and search more than 75,000 free Project Gutenberg books, then download and read with one tap
- Import files with a button or by dragging them onto the window. Covers are generated typographically, or taken from the book
- Filter, sort and search the library. Collections, a "Continue reading" shelf, and finished/unread status
- **Insights**: daily goal ring, reading streak, a 14-day chart, total time, reading speed and books finished
- Export and restore a backup of your progress, notes, vocabulary and stats

## Bundled classics

These are in `public/classics/`. They are Project Gutenberg EPUBs, all public domain in the United States, and include Gutenberg's licence text as its terms require:

Pride and Prejudice · Frankenstein · The Great Gatsby · Alice's Adventures in Wonderland · The Adventures of Sherlock Holmes · Dracula · Moby-Dick · Jane Eyre · Wuthering Heights · The Picture of Dorian Gray · A Tale of Two Cities · Crime and Punishment · Metamorphosis · Romeo and Juliet · The Art of War · The Yellow Wallpaper

They ship as EPUB rather than PDF on purpose. EPUB text reflows to any screen, font and size, which is much kinder to the eyes than a fixed PDF page. Quire opens PDFs too.

Copyright terms differ between countries. If you're outside the US, check your local rules before redistributing a title.

## About Kindle / Amazon books

Quire can't open or sell Kindle books, and no third-party app legitimately can:

- Amazon has no public API for buying Kindle books or reading them outside Amazon's own apps.
- Kindle books (AZW/KFX) are DRM-protected. Removing DRM is against Amazon's terms and illegal in many countries.

Quire reads any **DRM-free** EPUB or PDF. That includes Project Gutenberg (built in), Standard Ebooks, and the many publishers and stores that sell DRM-free books.

## Project layout

```
src/
  main.ts            app shell: library, Discover, Words, Insights, routing
  books.ts           import, Gutenberg downloads, file storage
  formats.ts         EPUB/TXT/HTML parsers with an allow-list HTML sanitiser
  db.ts              IndexedDB storage
  settings.ts        preferences and themes
  settingsPanel.ts   display and eye-comfort panel
  lookup.ts          dictionary, Wikipedia, translation, vocabulary
  covers.ts          generated typographic covers
  reader/
    reader.ts        reading screen: gestures, highlights, panels, read-aloud, stats
    reflow.ts        CSS multi-column paginator with character-offset positions
    pdf.ts           pdf.js engine
    flip.ts          page-turn animation engine (book, slide, fade; hosts the curl)
    curl.ts          the finger-following paper fold
    text.ts          mapping between DOM ranges and text offsets
    xray.ts          recurring-term analysis
server.mjs           production static server and Gutenberg proxy
```
