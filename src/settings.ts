// Reader preferences, persisted in localStorage.

export type ThemeId = 'paper' | 'sepia' | 'sage' | 'dusk' | 'night';
export type FontId = 'literata' | 'garamond' | 'fraunces' | 'lora' | 'merriweather' | 'sourceserif' | 'crimson' | 'baskerville' | 'atkinson' | 'inter' | 'nunito' | 'lexend' | 'dyslexic' | 'devanagari' | 'publisher';
export type TurnAnim = 'curl' | 'flip' | 'slide' | 'fade' | 'none';
export type Layout = 'auto' | 'single' | 'spread';
export type FooterMode = 'smart' | 'location' | 'page' | 'chapterTime' | 'bookTime' | 'percent' | 'none';
export type Rotation = 'auto' | 'portrait' | 'landscape';

export interface Settings {
  theme: ThemeId;
  autoNight: boolean;
  font: FontId;
  fontSize: number; // px
  lineHeight: number;
  margin: number; // 1..5
  justify: boolean;
  hyphenate: boolean;
  paraSpacing: boolean;
  layout: Layout;
  anim: TurnAnim;
  sound: boolean;
  warmth: number; // 0..100 blue-light filter
  dim: number; // 0..60 extra dimming
  breakReminder: boolean;
  dailyGoal: number; // minutes
  footer: FooterMode;
  charsPerMin: number; // learned reading speed
  keepAwake: boolean; // screen stays on while reading
  haptics: boolean; // a light tap when a page lands
  volumeKeys: boolean; // Android: volume buttons turn pages
  rotation: Rotation;
  reminder: string; // "HH:MM" daily reading reminder, '' = off
  ttsRate: number;
  ttsVoice: string; // voice name ('' = default)
  quickDefine: boolean; // show a definition when a single word is selected
  dropCaps: boolean; // a large first letter at chapter openings
}

export const THEMES: Record<ThemeId, { name: string; bg: string; fg: string; dark: boolean }> = {
  paper: { name: 'Paper', bg: '#f4ede2', fg: '#2a2e33', dark: false },
  sepia: { name: 'Sepia', bg: '#eadcc2', fg: '#4a3a29', dark: false },
  sage: { name: 'Sage', bg: '#dfe4d6', fg: '#2f392f', dark: false },
  dusk: { name: 'Dusk', bg: '#2a2930', fg: '#cfc6b6', dark: true },
  night: { name: 'Night', bg: '#141312', fg: '#a39a8c', dark: true },
};

export const FONTS: Record<FontId, { name: string; stack: string }> = {
  literata: { name: 'Literata', stack: "'Literata', Georgia, serif" },
  garamond: { name: 'Garamond', stack: "'EB Garamond', Garamond, serif" },
  fraunces: { name: 'Fraunces', stack: "'Fraunces Variable', Georgia, serif" },
  lora: { name: 'Lora', stack: "'Lora', Georgia, serif" },
  merriweather: { name: 'Merriweather', stack: "'Merriweather', Georgia, serif" },
  sourceserif: { name: 'Source Serif', stack: "'Source Serif 4', Georgia, serif" },
  crimson: { name: 'Crimson', stack: "'Crimson Pro', Garamond, serif" },
  baskerville: { name: 'Baskerville', stack: "'Libre Baskerville', Baskerville, serif" },
  atkinson: { name: 'Hyperlegible', stack: "'Atkinson Hyperlegible', system-ui, sans-serif" },
  inter: { name: 'Inter', stack: "'Inter Variable', system-ui, sans-serif" },
  nunito: { name: 'Nunito', stack: "'Nunito', system-ui, sans-serif" },
  lexend: { name: 'Lexend', stack: "'Lexend', system-ui, sans-serif" },
  dyslexic: { name: 'OpenDyslexic', stack: "'OpenDyslexic', system-ui, sans-serif" },
  devanagari: { name: 'देवनागरी', stack: "'Noto Serif Devanagari', 'Literata', serif" },
  publisher: { name: 'System serif', stack: "ui-serif, Georgia, 'Times New Roman', serif" },
};

const DEFAULTS: Settings = {
  theme: 'paper',
  autoNight: true,
  font: 'literata',
  fontSize: 19,
  lineHeight: 1.6,
  margin: 3,
  justify: true,
  hyphenate: true,
  paraSpacing: false,
  layout: 'auto',
  anim: 'curl',
  sound: false,
  warmth: 10,
  dim: 0,
  breakReminder: true,
  dailyGoal: 20,
  footer: 'smart',
  charsPerMin: 1000,
  keepAwake: true,
  haptics: true,
  volumeKeys: true,
  rotation: 'auto',
  reminder: '',
  ttsRate: 1,
  ttsVoice: '',
  quickDefine: true,
  dropCaps: true,
};

const KEY = 'quire.settings';
type Listener = (s: Settings) => void;
const listeners = new Set<Listener>();

const stored = JSON.parse(localStorage.getItem(KEY) || '{}');
// v2 introduced the Curl turn; readers who were on the old default move to it.
if ((stored.v ?? 1) < 2 && stored.anim === 'flip') stored.anim = 'curl';
// v3: the footer shows time left in the chapter alongside progress.
if ((stored.v ?? 1) < 3 && stored.footer === 'location') stored.footer = 'smart';
if (stored.font && !(stored.font in FONTS)) delete stored.font;
export const settings: Settings & { v: number } = { ...DEFAULTS, ...stored, v: 3 };

export function update(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
  applyTheme();
  listeners.forEach((l) => l(settings));
}

export function onSettings(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Night between 20:00 and 06:30 when auto night is on. */
export function effectiveTheme(): ThemeId {
  if (settings.autoNight) {
    const d = new Date();
    const m = d.getHours() * 60 + d.getMinutes();
    if ((m >= 20 * 60 || m < 6 * 60 + 30) && !THEMES[settings.theme].dark) return 'night';
  }
  return settings.theme;
}

export function applyTheme() {
  const t = THEMES[effectiveTheme()];
  const root = document.documentElement;
  root.dataset.theme = effectiveTheme();
  root.style.setProperty('--bg', t.bg);
  root.style.setProperty('--fg', t.fg);
  root.style.setProperty('--warmth', String(settings.warmth / 100));
  root.style.setProperty('--dim', String(settings.dim / 100));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg);
}

// Re-check auto night every few minutes.
setInterval(() => settings.autoNight && applyTheme(), 5 * 60 * 1000);

/** Save without notifying listeners (for values like learned reading speed). */
export function persistQuietly(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
}
