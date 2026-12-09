# Quire

A calm, minimal ebook reader built to be easy on the eyes, with page turns that fold like paper under your finger.

Quire is an **Android app** you can sideload, and it also runs in any modern browser (installable as a PWA). Your books, highlights and reading history stay on your device. Nothing is uploaded, and there is no account.

## The Android app

**Install (sideload)**
1. Get `app-debug.apk`: from the latest **Android APK** run under the repository's Actions tab, or build it yourself (below).
2. Open it on the phone. Android asks you to allow installs from that app (Files, Chrome or Drive) once.
3. Tap **Install**. Updates install over the old version and keep your library.

**Build it yourself** (Node 24, JDK 21, Android SDK):
```bash
npm install
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug     # → app/build/outputs/apk/debug/app-debug.apk
```
iOS: `npx cap add ios`, then open the project in Xcode on a Mac.

**What the app adds over the web version**
- Opens books from other apps: *Open with* / *Share → Quire* for EPUB, PDF, MOBI/AZW3, CBZ/CBR, TXT and HTML
- **Volume buttons turn pages** (optional)
- Keeps the screen on while reading, hides the status bar, and locks rotation if you choose
- Read-aloud uses the phone's own voices, highlights each word as it's spoken, and has a sleep timer and speed control
- Vibration on page turns, a daily reading reminder, and the system share sheet for exports and quote cards
- Downloads go straight to the source: no proxy needed, and storage is persistent

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173 (development)

# or, for production:
npm run build
npm start            # serves ./dist on http://localhost:5173 (PORT=… to change)
```

Use `npm run dev` or `npm start` rather than opening `dist/` as plain static files. Both include a small allow-listed proxy for catalogue downloads, which the web version needs because several sources don't send CORS headers. The Android app fetches directly.

## Features

**Reading**
- Paginated EPUB, **MOBI/AZW3 (DRM-free Kindle files)**, PDF, TXT and HTML, laid out as one page or a two-page spread (picked automatically for wide screens)
- Page turns: **Curl** (the default: grab the page anywhere, at a corner, an edge or the middle, and it folds along a line that follows your finger, with a shaded flap, the next page or the paper's back showing on it, and soft shadows; with a mouse, drag a page by its outer edge), **Book** (a bending 3D leaf on a hinge), **Slide**, **Fade** or **None**, plus an optional synthesised paper sound
- Turn pages by tapping the left or right side, swiping, scrolling, or with ← → / Space / PageUp / PageDown
- **Comics**: CBZ and CBR, one page or a two-page spread on wide screens, pinch or double-tap to zoom, drag to pan
- **Footnote pop-ups**: tap a note reference to read the note without leaving the page
- Kindle-style footer that cycles between time left in chapter with percent, location, page, time left in chapter, time left in book and percent. The time estimates learn your reading speed
- Table of contents, a scrubber to jump anywhere, a "back to where you were" chip, and links inside the book that work
- Full-text search across the whole book

**Notes**
- Highlights in four colours, notes on highlights, and bookmarks (shown as a ribbon on the page)
- A Notebook panel that filters highlights, notes and bookmarks, and exports them to Markdown
- **Quote cards**: share any passage as an image in your reading theme and font
- A **book-finished** screen with your reading time, days, highlights, a star rating and "more by this author"

**Look-ups (Kindle-style)**
- **Offline dictionary** (WordNet 3.1, about 83,000 words): select or long-press a word for a quick definition right in the pop-up. It falls back to dictionaryapi.dev for anything missing. Also Wikipedia summaries and translation into 10 languages
- **Vocabulary builder**: every word you look up is saved with the sentence it came from, and you can practise them as flashcards
- **X-Ray**: the people, places and terms that recur in a book, each with a strip showing where it appears
- **Read aloud**: word-by-word highlighting, pages that turn along with the voice, speed control, a sleep timer (15 to 60 minutes or end of chapter), and it picks up where it stopped

**Eye comfort**
- Five warm, low-glare themes (Paper, Sepia, Sage, Dusk, Night). None uses pure white or pure black
- A **warm light** filter that cuts blue light, plus an extra **dim** control
- Automatic Night theme from 8 pm to 6:30 am, applied before the page first paints so there's no bright flash
- **20-20-20 break reminders** every 20 minutes of reading
- 15 fonts chosen for readability: Literata, EB Garamond, Fraunces, Lora, Merriweather, Source Serif, Crimson, Libre Baskerville, Atkinson Hyperlegible (for low vision), Inter, Nunito, Lexend, **OpenDyslexic**, Noto Serif Devanagari (for Hindi and Marathi books) and the system serif. Size, line spacing, margins, justification, hyphenation and paragraph spacing are all adjustable
- Line length is capped at about 70 characters. The app follows the system's reduced-motion setting
- PDFs are tinted to match the theme, and inverted gently in dark themes

**Library**
- 16 public-domain classics come pre-installed (see below)
- **Discover**: free, legal sources, each with shelves and search:
  - **Classics**: Project Gutenberg (75,000+ books), with shelves for children, picture books, Indian tales (Jataka, Panchatantra, Punjab and Deccan folklore, Vikram and the Vampire, Mahabharata retellings), fairy tales, adventure, mystery, sci-fi, poetry, philosophy and other languages
  - **Standard Ebooks**: carefully typeset public-domain editions
  - **Kids' library**: the Internet Archive's Children's Library (picture books, fairy tales, nursery rhymes)
  - **Indian stories**: StoryWeaver (Pratham Books), with thousands of illustrated children's stories in English, Hindi, Marathi, Tamil, Bengali and more, including Tenali Rama, Akbar & Birbal, Panchatantra and Jataka tales. StoryWeaver needs a free account to download, so Quire opens the story there and you add the downloaded file
  - **Comics**: a curated shelf of public-domain strips from before 1931 (Little Nemo, Dreams of the Rarebit Fiend, Buster Brown, Bringing Up Father, Foxy Grandpa, Bécassine)
  - **Wikisource**: poetry, plays and translations as EPUBs generated on the fly
  - **Catalogues**: any OPDS feed, such as your own Calibre library (Content server), Kavita or Komga for comics, or Project Gutenberg's feed
  - **From a link**: paste a link to any EPUB, PDF, MOBI or comic file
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

Quire reads any **DRM-free** EPUB, PDF, MOBI or AZW3. That includes Project Gutenberg (built in), Standard Ebooks, and the many publishers and stores that sell DRM-free books.

## About Amar Chitra Katha and other modern comics

Amar Chitra Katha and Tinkle are still under copyright and sold through their own apps and stores, so Quire doesn't include them. Some copies on the Internet Archive are labelled public domain, but they are not, so Quire doesn't link to them. For Indian stories, StoryWeaver, the Children's Library and Project Gutenberg's Indian tales are free and legal. If you buy DRM-free CBZ or PDF comics, Quire opens them.

## Offline dictionary

`public/dict/` is generated from Princeton's WordNet 3.1 with `scripts/build-dict.py`. Its licence is in `public/dict/WORDNET-LICENSE.txt`. WordNet® is a registered trademark of Princeton University.

## Project layout

```
src/
  main.ts            app shell: library, Discover, Words, Insights, routing
  books.ts           import, format sniffing, downloads, file storage
  sources.ts         Discover catalogues: Gutenberg, Standard Ebooks, Internet Archive, StoryWeaver, Wikisource, OPDS
  discover.ts        the Discover screen
  net.ts             network helper (native HTTP in the app, CORS proxy on the web)
  native.ts          phone features with web fallbacks: haptics, wake lock, share, reminders, volume keys
  comic.ts           CBZ/CBR unpacking
  mobi.ts            MOBI/AZW3 via foliate-js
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
    comicEngine.ts   comic pages and spreads
    zoom.ts          pinch and double-tap zoom for fixed pages
    tts.ts           read-aloud with word boundaries (native or Web Speech)
    flip.ts          page-turn animation engine (book, slide, fade; hosts the curl)
    curl.ts          the finger-following paper fold
    text.ts          mapping between DOM ranges and text offsets
    xray.ts          recurring-term analysis
server.mjs           production static server
proxy.mjs            allow-listed download proxy for the web build
android/             the Capacitor Android project (MainActivity: share intents, volume keys)
```
