// The "Aa" panel: themes, typography, layout, page-turn and eye comfort.
import { platform, native, lockRotation, scheduleReminder } from './native';
import { FONTS, THEMES, onSettings, settings, update, type FontId, type Layout, type Rotation, type Settings, type ThemeId, type TurnAnim } from './settings';
import { h, toast } from './ui';

function seg<T extends string>(label: string, key: keyof Settings, options: [T, string][]) {
  const row = h('div', { class: 'seg' });
  const render = () => {
    row.replaceChildren(
      ...options.map(([v, l]) =>
        h('button', { class: settings[key] === v ? 'on' : '', 'aria-pressed': String(settings[key] === v), onclick: () => (update({ [key]: v } as any), render()) }, l),
      ),
    );
  };
  render();
  return h('div', { class: 'field' }, h('label', null, label), row);
}

function slider(label: string, key: keyof Settings, min: number, max: number, stepv: number, fmt: (v: number) => string) {
  const out = h('span', { class: 'val' }, fmt(settings[key] as number));
  const input = h('input', {
    type: 'range', min, max, step: stepv, value: String(settings[key]), 'aria-label': label,
    oninput: (e: Event) => {
      const v = +(e.target as HTMLInputElement).value;
      out.textContent = fmt(v);
      update({ [key]: v } as any);
    },
  });
  return h('div', { class: 'field' }, h('label', null, label, out), input);
}

function toggle(label: string, key: keyof Settings, hint?: string) {
  const input = h('input', { type: 'checkbox', checked: !!settings[key], onchange: (e: Event) => update({ [key]: (e.target as HTMLInputElement).checked } as any) });
  return h('label', { class: 'toggle' }, h('span', null, label, hint ? h('small', null, hint) : null), input, h('span', { class: 'switch' }));
}

export function settingsPanel(opts: { fixedLayout?: boolean } = {}) {
  const themes = h('div', { class: 'themes' });
  const renderThemes = () =>
    themes.replaceChildren(
      ...(Object.keys(THEMES) as ThemeId[]).map((id) =>
        h('button', {
          class: `theme-swatch ${settings.theme === id ? 'on' : ''}`, style: { background: THEMES[id].bg, color: THEMES[id].fg },
          'aria-label': THEMES[id].name, onclick: () => (update({ theme: id }), renderThemes()),
        }, h('span', null, 'Aa'), h('small', null, THEMES[id].name)),
      ),
    );
  renderThemes();

  const fonts = h('div', { class: 'fonts' });
  const renderFonts = () =>
    fonts.replaceChildren(
      ...(Object.keys(FONTS) as FontId[]).map((id) =>
        h('button', { class: settings.font === id ? 'on' : '', style: { fontFamily: FONTS[id].stack }, onclick: () => (update({ font: id }), renderFonts()) }, FONTS[id].name),
      ),
    );
  renderFonts();

  const size = h('div', { class: 'size-row' },
    h('button', { class: 'size-btn small', 'aria-label': 'Smaller text', onclick: () => setSize(-1) }, 'A'),
    h('div', { class: 'size-dots' }),
    h('button', { class: 'size-btn big', 'aria-label': 'Larger text', onclick: () => setSize(1) }, 'A'),
  );
  const SIZES = [14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28, 32, 36];
  const renderSize = () => {
    const dots = size.querySelector('.size-dots')!;
    dots.replaceChildren(...SIZES.map((s) => h('span', { class: s <= settings.fontSize ? 'on' : '' })));
  };
  const setSize = (d: number) => {
    const i = SIZES.findIndex((s) => s >= settings.fontSize);
    const next = SIZES[Math.max(0, Math.min(SIZES.length - 1, (i < 0 ? SIZES.length - 1 : i) + d))];
    update({ fontSize: next });
    renderSize();
  };
  renderSize();

  return h('div', { class: 'settings' },
    h('section', null, h('h3', null, 'Theme'), themes),
    h('section', null,
      h('h3', null, 'Eye comfort'),
      slider('Warm light', 'warmth', 0, 70, 1, (v) => (v ? `${v}%` : 'Off')),
      slider('Dim', 'dim', 0, 60, 1, (v) => (v ? `${v}%` : 'Off')),
      toggle('Night theme after sunset', 'autoNight', 'Switches to Night from 8 pm to 6:30 am'),
      toggle('20-20-20 break reminders', 'breakReminder', 'Every 20 minutes, look 20 feet away for 20 seconds'),
    ),
    opts.fixedLayout ? null : h('section', null,
      h('h3', null, 'Text'),
      fonts,
      size,
      slider('Line spacing', 'lineHeight', 1.2, 2.2, 0.05, (v) => v.toFixed(2)),
      slider('Margins', 'margin', 1, 5, 1, (v) => ['Narrow', 'Small', 'Medium', 'Wide', 'Extra wide'][v - 1]),
      alignSeg(),
      toggle('Hyphenation', 'hyphenate'),
      toggle('Space between paragraphs', 'paraSpacing'),
      toggle('Drop caps at chapter openings', 'dropCaps'),
    ),
    h('section', null,
      h('h3', null, 'Pages'),
      opts.fixedLayout ? null : seg<Layout>('Layout', 'layout', [['auto', 'Auto'], ['single', 'Single'], ['spread', 'Two pages']]),
      seg<TurnAnim>('Page turn', 'anim', [['curl', 'Curl'], ['flip', 'Book'], ['slide', 'Slide'], ['fade', 'Fade'], ['none', 'None']]),
      toggle('Page-turn sound', 'sound'),
      toggle('Page-turn vibration', 'haptics', 'A light tap as the page lands'),
      platform === 'android' ? toggle('Volume buttons turn pages', 'volumeKeys') : null,
    ),
    h('section', null,
      h('h3', null, 'Device'),
      toggle('Keep the screen on while reading', 'keepAwake'),
      opts.fixedLayout ? null : toggle('Quick definitions', 'quickDefine', 'Long-press a word to see what it means'),
      seg<Rotation>('Rotation', 'rotation', [['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]),
      native ? reminderField() : null,
    ),
  );
}

function reminderField() {
  const input = h('input', { type: 'time', class: 'input time', value: settings.reminder || '21:00', disabled: !settings.reminder }) as HTMLInputElement;
  const apply = async () => {
    const r = await scheduleReminder(settings.reminder || null, settings.dailyGoal);
    if (r === 'denied') {
      toast('Allow notifications for Quire in Android settings to get reminders.', 5000);
      update({ reminder: '' });
      box.checked = false;
      input.disabled = true;
    }
  };
  const box = h('input', { type: 'checkbox', checked: !!settings.reminder, onchange: () => {
    update({ reminder: box.checked ? input.value || '21:00' : '' });
    input.disabled = !box.checked;
    apply();
  } }) as HTMLInputElement;
  input.addEventListener('change', () => {
    if (!box.checked) return;
    update({ reminder: input.value });
    apply();
  });
  return h('div', null,
    h('label', { class: 'toggle' }, h('span', null, 'Daily reading reminder', h('small', null, 'A gentle nudge at the same time each day')), box, h('span', { class: 'switch' })),
    h('div', { class: 'field reminder-time' }, input));
}

// Rotation lock applies as soon as it changes.
let lastRotation = settings.rotation;
onSettings((s) => {
  if (s.rotation !== lastRotation) {
    lastRotation = s.rotation;
    lockRotation(s.rotation);
  }
});
lockRotation(settings.rotation);

function alignSeg() {
  const row = h('div', { class: 'seg' });
  const render = () =>
    row.replaceChildren(
      h('button', { class: settings.justify ? '' : 'on', onclick: () => (update({ justify: false }), render()) }, 'Left'),
      h('button', { class: settings.justify ? 'on' : '', onclick: () => (update({ justify: true }), render()) }, 'Justified'),
    );
  render();
  return h('div', { class: 'field' }, h('label', null, 'Alignment'), row);
}
