// Text-to-speech with word boundaries: the phone's own speech engine in the
// app (Android's WebView has no Web Speech synthesis), Web Speech in a browser.
import { native } from '../native';

export interface Speaker {
  /** Speak `text`; `onWord(i, len)` fires as each word starts. Resolves when done or stopped. */
  speak(text: string, opts: { lang: string; rate: number; voice?: string; onWord?: (i: number, len: number) => void }): Promise<void>;
  stop(): void;
  available(): boolean;
  voices(lang: string): Promise<{ id: string; name: string }[]>;
}

const webSpeaker: Speaker = {
  available: () => 'speechSynthesis' in window,
  speak(text, { lang, rate, voice, onWord }) {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.rate = rate;
      const v = voice && speechSynthesis.getVoices().find((x) => x.name === voice);
      if (v) u.voice = v;
      u.onboundary = (e) => {
        if (e.name !== 'word' && e.name !== undefined) return;
        const len = e.charLength || (/^\S+/.exec(text.slice(e.charIndex))?.[0].length ?? 1);
        onWord?.(e.charIndex, len);
      };
      u.onend = () => resolve();
      u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  },
  stop: () => speechSynthesis.cancel(),
  async voices(lang) {
    let vs = speechSynthesis.getVoices();
    if (!vs.length) {
      await new Promise((r) => {
        speechSynthesis.addEventListener('voiceschanged', r, { once: true });
        setTimeout(r, 800);
      });
      vs = speechSynthesis.getVoices();
    }
    const base = lang.split('-')[0];
    return vs.filter((v) => v.lang.toLowerCase().startsWith(base)).map((v) => ({ id: v.name, name: v.name.replace(/\s*\(.*\)$/, '') }));
  },
};

type TtsMod = typeof import('@capacitor-community/text-to-speech');
let mod: Promise<TtsMod> | null = null;
let onRange: ((i: number, len: number) => void) | undefined;
let listening = false;
const load = () => {
  mod ??= import('@capacitor-community/text-to-speech');
  return mod.then(async (m) => {
    if (!listening) {
      listening = true;
      await m.TextToSpeech.addListener('onRangeStart', (r) => onRange?.(r.start, Math.max(1, r.end - r.start)));
    }
    return m;
  });
};

const nativeSpeaker: Speaker = {
  available: () => true,
  async speak(text, { lang, rate, voice, onWord }) {
    const { TextToSpeech } = await load();
    onRange = onWord;
    const vs = voice ? await nativeSpeaker.voices(lang) : [];
    const vi = vs.findIndex((v) => v.id === voice);
    try {
      // The Android plugin's rate is relative to normal speech, like Web Speech.
      await TextToSpeech.speak({ text, lang, rate, ...(vi >= 0 ? { voice: +vs[vi].id } : {}) });
    } catch {
      /* stopped */
    }
  },
  stop() {
    onRange = undefined;
    load().then((m) => m.TextToSpeech.stop()).catch(() => undefined);
  },
  async voices(lang) {
    try {
      const { TextToSpeech } = await load();
      const { voices } = await TextToSpeech.getSupportedVoices();
      const base = lang.split('-')[0];
      // The plugin selects voices by their index in the full list.
      return voices.map((v, i) => ({ v, i })).filter(({ v }) => v.lang.toLowerCase().replace('_', '-').startsWith(base))
        .map(({ v, i }) => ({ id: String(i), name: `${v.name}`.replace(/^[a-z]{2}-[a-z]{2}-x-/i, '').replace(/-(local|network)$/, (m) => (m === '-network' ? ' (online)' : '')) }));
    } catch {
      return [];
    }
  },
};

export const speaker: Speaker = native ? nativeSpeaker : webSpeaker;
