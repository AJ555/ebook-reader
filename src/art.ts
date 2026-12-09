// Generated landscape art: layered hills, seas and peaks under a sun or moon,
// in a handful of calm palettes. Each title always gets the same picture.

export interface Palette {
  sky: string;
  sun: string;
  layers: [string, string, string, string]; // far → near (near is darkest)
  ink: string; // text on the near layer
  night?: boolean;
}

export const PALETTES: Palette[] = [
  { sky: '#efe3d0', sun: '#c8643f', layers: ['#dcae8c', '#c26a45', '#2d4752', '#1c2e37'], ink: '#f3e8d6' }, // terracotta sea
  { sky: '#1f3140', sun: '#f0e2c4', layers: ['#2e4757', '#3d5d6d', '#c46a45', '#142430'], ink: '#f0e2c4', night: true }, // harbour night
  { sky: '#e8e6d8', sun: '#e09c68', layers: ['#bdc6ae', '#8fa289', '#5d7864', '#2f453a'], ink: '#eef0e4' }, // sage valley
  { sky: '#f2dccb', sun: '#fff3e2', layers: ['#e4a88e', '#c97b66', '#8d5a5b', '#463645'], ink: '#fbeee2' }, // dusk rose
  { sky: '#f3e4c6', sun: '#b8502e', layers: ['#e5bb7c', '#cf9150', '#985e33', '#4a3322'], ink: '#f7ead0' }, // ochre desert
  { sky: '#e2e7e6', sun: '#f6f0e6', layers: ['#bfccd1', '#90a7b1', '#5c7987', '#2c4350'], ink: '#eef2f2' }, // fog
  { sky: '#dfe6dd', sun: '#cf6b45', layers: ['#a9c1b5', '#6f948a', '#3e6661', '#1e3836'], ink: '#e9f0ea' }, // forest lake
  { sky: '#382b3e', sun: '#f2d8b2', layers: ['#574158', '#7a5466', '#b86f5b', '#231a28'], ink: '#f2d8b2', night: true }, // plum night
];

export function hash(s: string) {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x >>> 0;
}

/** Small seeded random generator. */
function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

type Style = 'hills' | 'peaks' | 'sea';

/** One ridge across the picture as an SVG path, closed to the bottom. */
function ridge(W: number, H: number, y0: number, amp: number, r: () => number, sharp: boolean) {
  const f = [0.6 + r() * 1.2, 1.7 + r() * 2.2, 4 + r() * 5].map((k) => (k * Math.PI * 2) / W);
  const p = [r() * 6.3, r() * 6.3, r() * 6.3];
  const pts: string[] = [];
  const step = W / 40;
  for (let x = -step; x <= W + step; x += step) {
    let n = Math.sin(x * f[0] + p[0]) * 0.6 + Math.sin(x * f[1] + p[1]) * 0.3 + Math.sin(x * f[2] + p[2]) * 0.1;
    if (sharp) n = 1 - Math.abs(n) * 2.2; // folded noise makes ridged peaks
    pts.push(`${x.toFixed(1)},${(y0 - n * amp).toFixed(1)}`);
  }
  return `M${-step},${H} L${pts.join(' L')} L${W + step},${H} Z`;
}

export interface ArtOptions {
  w?: number;
  h?: number;
  /** Fraction of the height (from the bottom) the nearest layer covers. */
  ground?: number;
  palette?: number;
  style?: Style;
}

/** An SVG landscape for a seed string. */
export function landscape(seed: string, o: ArtOptions = {}) {
  const W = o.w ?? 200;
  const H = o.h ?? 300;
  const n = hash(seed);
  const r = rng(n);
  const pal = PALETTES[o.palette ?? n % PALETTES.length];
  const style: Style = o.style ?? (['hills', 'peaks', 'sea'] as const)[(n >>> 4) % 3];
  const ground = o.ground ?? 0.34;
  const horizon = H * (1 - ground);
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="${pal.sky}"/>`];

  // Sun or moon, with a soft halo.
  const sr = Math.min(W, H) * (0.09 + r() * 0.06);
  const sx = W * (0.22 + r() * 0.56);
  const sy = horizon - H * (0.2 + r() * 0.22);
  parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr * 1.9}" fill="${pal.sun}" opacity=".12"/>`);
  if (pal.night && r() > 0.45) {
    parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${pal.sun}"/><circle cx="${sx + sr * 0.45}" cy="${sy - sr * 0.2}" r="${sr * 0.9}" fill="${pal.sky}"/>`);
  } else parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${pal.sun}"/>`);
  if (pal.night) {
    for (let i = 0; i < 14; i++) parts.push(`<circle cx="${(r() * W).toFixed(1)}" cy="${(r() * horizon * 0.7).toFixed(1)}" r="${(0.4 + r() * 0.9).toFixed(2)}" fill="${pal.sun}" opacity="${(0.4 + r() * 0.5).toFixed(2)}"/>`);
  }

  // Birds.
  if (!pal.night && r() > 0.35) {
    const bx = W * (0.15 + r() * 0.6);
    const by = H * (0.12 + r() * 0.2);
    const m = Math.min(W, H * 0.7);
    for (let i = 0; i < 3; i++) {
      const x = bx + i * m * 0.09 + r() * m * 0.03;
      const y = by + (r() - 0.5) * m * 0.06;
      const s = m * (0.02 + r() * 0.012);
      parts.push(`<path d="M${x - s},${y} q${s / 2},${-s / 1.6} ${s},0 q${s / 2},${-s / 1.6} ${s},0" fill="none" stroke="${pal.layers[3]}" stroke-width="${m / 220}" stroke-linecap="round" opacity=".7"/>`);
    }
  }

  const [l0, l1, l2, l3] = pal.layers;
  if (style === 'sea') {
    // Far hills, then still water with a cliff coming in from one side.
    parts.push(`<path d="${ridge(W, H, horizon - H * 0.05, H * 0.05, r, false)}" fill="${l0}"/>`);
    parts.push(`<rect y="${horizon}" width="${W}" height="${H - horizon}" fill="${l2}"/>`);
    for (let i = 0; i < 16; i++) {
      const y = horizon + (H - horizon) * (0.06 + r() * 0.9);
      const x = r() * W;
      const len = W * (0.05 + r() * 0.16);
      parts.push(`<path d="M${x.toFixed(1)},${y.toFixed(1)}h${len.toFixed(1)}" stroke="${pal.ink}" stroke-width="${(W / 300).toFixed(2)}" stroke-linecap="round" opacity=".28"/>`);
    }
    const left = r() > 0.5;
    const cw = W * (0.35 + r() * 0.2);
    const top = horizon - H * (0.12 + r() * 0.12);
    const cliff = left
      ? `M0,${H} L0,${top} C${cw * 0.4},${top - H * 0.02} ${cw * 0.7},${horizon - H * 0.06} ${cw},${H} Z`
      : `M${W},${H} L${W},${top} C${W - cw * 0.4},${top - H * 0.02} ${W - cw * 0.7},${horizon - H * 0.06} ${W - cw},${H} Z`;
    parts.push(`<path d="${cliff}" fill="${l1}"/>`);
    parts.push(`<path d="${ridge(W, H, H - H * ground * 0.45, H * 0.02, r, false)}" fill="${l3}"/>`);
  } else {
    const sharp = style === 'peaks';
    parts.push(`<path d="${ridge(W, H, horizon - H * 0.12, H * (sharp ? 0.11 : 0.06), r, sharp)}" fill="${l0}"/>`);
    parts.push(`<path d="${ridge(W, H, horizon - H * 0.03, H * (sharp ? 0.08 : 0.05), r, sharp)}" fill="${l1}"/>`);
    parts.push(`<path d="${ridge(W, H, horizon + H * 0.06, H * 0.04, r, false)}" fill="${l2}"/>`);
    parts.push(`<path d="${ridge(W, H, H - H * ground * 0.62, H * 0.025, r, false)}" fill="${l3}"/>`);
    // A few trees on the middle ridge for hills.
    if (!sharp && r() > 0.4) {
      for (let i = 0; i < 5; i++) {
        const x = W * (0.05 + r() * 0.9);
        const y = horizon + H * 0.06 - H * 0.02;
        const th = H * (0.03 + r() * 0.03);
        parts.push(`<path d="M${x},${y - th} l${th * 0.32},${th} h${-th * 0.64} Z" fill="${l3}" opacity=".85"/>`);
      }
    }
  }
  return { svg: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${parts.join('')}</svg>`, palette: pal };
}

/** Film-grain texture as a data URL, shared by covers and illustrations. */
export function grainUrl() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const d = g.createImageData(128, 128);
  const r = rng(7);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = r() * 255;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    d.data[i + 3] = 13;
  }
  g.putImageData(d, 0, 0);
  return c.toDataURL();
}
