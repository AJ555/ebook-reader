// The "Curl" page turn: the page folds along a line that follows the finger,
// like a sheet of paper lifted by one point.
//
// The geometry is a reflection. Take the grabbed point P0 on the page and where
// the finger is now, F. Everything beyond the perpendicular bisector of P0–F
// (the fold) is mirrored over it, so P0 lands exactly under the finger. Grab
// near a corner and pull diagonally and the fold runs diagonally; grab the
// middle and pull straight and it runs straight. The spine never tears: F is
// kept within reach of both ends of the spine, as real paper would be.
//
// Layers (bottom to top): the page underneath (the engine's own render, or a
// static snapshot); the unturned part of the page (clipped to its side of the
// fold); a shadow on the uncovered page along the fold; and the folded flap,
// showing the page's back (the next page in a two-page spread, or plain paper
// with the text faintly showing through on a single page), shaded like a curl.
import type { Dir } from './flip';

export interface Pt {
  x: number;
  y: number;
}

type Poly = Pt[];

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const len = (a: Pt) => Math.hypot(a.x, a.y);
const lerp = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The part of a convex polygon where side(X) >= 0 (one Sutherland–Hodgman pass). */
function clipPoly(poly: Poly, side: (p: Pt) => number): Poly {
  const out: Poly = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) out.push(lerp(a, b, sa / (sa - sb)));
  }
  return out;
}

const cssPoly = (p: Poly) => (p.length < 3 ? 'polygon(0 0, 0 0, 0 0)' : `polygon(${p.map((q) => `${q.x.toFixed(2)}px ${q.y.toFixed(2)}px`).join(',')})`);

function div(cls: string) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}

/** Point a gradient band at `o`, running along direction `u`, `length` px long. */
function band(el: HTMLElement, o: Pt, u: Pt, length: number, reach: number, gradient: string) {
  el.style.width = `${Math.max(1, length)}px`;
  el.style.height = `${reach * 2}px`;
  el.style.transform = `translate(${o.x}px,${o.y}px) rotate(${Math.atan2(u.y, u.x)}rad) translateY(-50%)`;
  el.style.background = gradient;
}

export class Curl {
  progress = 0;
  private P0: Pt; // the grabbed point on the leaf, in its flat (unturned) position
  private Pm: Pt; // P0 mirrored across the spine: where it lands once turned
  private base: Pt; // where the finger (or animation) puts P0, before the natural lift
  private grab: Pt | null; // finger position at the start of a drag
  private offset: Pt = { x: 0, y: 0 }; // drag: P0's start minus the finger's start
  private xScale = 1;
  private lift: number; // how much the page's corner rises as it turns, px at mid-turn
  private L: number;
  private R: number;
  private reach: number;
  private front: HTMLElement;
  private frontBand: HTMLElement;
  private reveal: HTMLElement;
  private revealBand: HTMLElement;
  private flapHolder: HTMLElement;
  private shadowHolder: HTMLElement;
  private shadow: HTMLElement;
  private flap: HTMLElement;
  private flapContent: HTMLElement;
  private flapBand: HTMLElement;
  private dark: boolean;

  /**
   * `pageA` is the page on the leaf's front (the page being turned away going
   * forward, or the page being turned to going back). `pageB` is the page
   * after the leaf has turned: its left half is the leaf's back in a spread.
   */
  constructor(
    container: HTMLElement,
    private W: number,
    private H: number,
    private spread: boolean,
    private dir: Dir,
    pageA: HTMLElement,
    pageB: HTMLElement,
    grab: Pt | null,
  ) {
    this.L = spread ? Math.round(W / 2) : 0;
    this.R = W;
    this.reach = Math.hypot(W, H) * 1.5;
    this.dark = ['dusk', 'night'].includes(document.documentElement.dataset.theme || '');
    const { L, R } = this;
    const leafW = R - L;
    const fwd = dir === 1;

    // Which point of the page the turn holds on to.
    if (!grab) {
      // A tap or key turn lifts the page by its lower corner.
      this.P0 = { x: R, y: H * 0.9 };
      this.lift = H * 0.11;
    } else {
      // Where the finger touches the leaf (or, going back, where it touches the
      // leaf's turned-over image). Kept away from the spine so there is paper to fold.
      const gx = fwd ? grab.x : this.spread ? 2 * L - grab.x : R;
      this.P0 = { x: clamp(gx, L + leafW * 0.5, R), y: clamp(grab.y, 1, H - 1) };
      this.lift = H * 0.05;
    }
    this.Pm = { x: 2 * L - this.P0.x, y: this.P0.y };
    this.grab = grab;
    const start = fwd ? this.P0 : this.Pm;
    this.base = { ...start };
    if (grab) {
      this.offset = sub(start, grab);
      // A single page coming back has twice the width to travel; let the fold
      // (half-way between the page edge and its image) ride under the finger.
      this.xScale = !fwd && !spread ? 2 : 1;
    }

    this.front = div('curl-wrap');
    this.front.appendChild(this.place(pageA));
    this.frontBand = div('curl-band');
    this.front.appendChild(this.frontBand);

    this.reveal = div('curl-wrap');
    this.revealBand = div('curl-band');
    this.reveal.appendChild(this.revealBand);

    // The flap's soft shadow: a plain shape blurred behind it (blurring the
    // flap itself would re-render its text every frame).
    this.shadowHolder = div('curl-wrap curl-shadow-holder');
    this.shadow = div('curl-wrap curl-shadow');
    this.shadowHolder.appendChild(this.shadow);
    this.flapHolder = div('curl-wrap');
    this.flap = div(`curl-wrap curl-flap${spread ? '' : ' paper'}`);
    // A spread shows the next page on the back. A single page shows its own
    // text faintly through the paper, mirrored.
    // (pageB is a separate copy for a single page: one element can't sit on both faces.)
    this.flapContent = this.place(pageB);
    if (!spread) this.flapContent.classList.add('ghost');
    this.flapBand = div('curl-band');
    this.flap.append(this.flapContent, this.flapBand);
    this.flapHolder.appendChild(this.flap);

    container.append(this.front, this.reveal, this.shadowHolder, this.flapHolder);
  }

  private place(snap: HTMLElement) {
    snap.classList.add('flip-snap', 'curl-snap');
    snap.style.left = '0';
    snap.style.width = `${this.W}px`;
    return snap;
  }

  /** How far the fold has travelled from flat-unturned (0) to flat-turned (1). */
  private travel(F: Pt) {
    return clamp((this.P0.x - F.x) / (this.P0.x - this.Pm.x), 0, 1);
  }

  /** The finger is at `p` (stage coordinates). */
  follow(p: Pt) {
    if (!this.grab) return;
    const dx = (p.x - this.grab.x) * this.xScale;
    this.base = { x: this.grab.x + this.offset.x + dx, y: p.y + this.offset.y };
    this.render();
  }

  /** p: 0 = turn not started, 1 = complete (straight-line path between the two). */
  setProgress(p: number) {
    const [a, b] = this.dir === 1 ? [this.P0, this.Pm] : [this.Pm, this.P0];
    this.base = lerp(a, b, clamp(p, 0, 1));
    this.render();
  }

  /** A function that, given eased time 0..1, moves from here to the start (0) or end (1). */
  planTo(target: 0 | 1) {
    const from = { ...this.base };
    const to = (this.dir === 1) === (target === 1) ? this.Pm : this.P0;
    return (k: number) => {
      this.base = lerp(from, to, k);
      this.render();
    };
  }

  private render() {
    const { L, R, H, P0 } = this;
    // The page rises a little as it turns, most at mid-turn, so the fold leans:
    // lifted from low down, the lower corner leads; from high up, the upper one.
    const t = this.travel(this.base);
    const lean = ((P0.y - H / 2) / (H / 2)) * Math.sin(Math.PI * t) * this.lift;
    let F: Pt = { x: this.base.x, y: this.base.y - lean };
    // Paper can't stretch: F stays within reach of both ends of the spine.
    const anchors: Pt[] = [
      { x: L, y: 0 },
      { x: L, y: H },
    ];
    for (let pass = 0; pass < 4; pass++) {
      for (const s of anchors) {
        const r = len(sub(P0, s));
        const d = len(sub(F, s));
        if (d > r) F = lerp(s, F, r / d);
      }
    }
    const tt = this.travel(F);
    this.progress = this.dir === 1 ? tt : 1 - tt;

    const D = sub(P0, F);
    const dist = len(D);
    const rect: Poly = [
      { x: L, y: 0 },
      { x: R, y: 0 },
      { x: R, y: H },
      { x: L, y: H },
    ];
    if (dist < 0.5) {
      this.front.style.clipPath = cssPoly(rect);
      this.flapHolder.style.visibility = this.reveal.style.visibility = this.shadowHolder.style.visibility = 'hidden';
      this.frontBand.style.opacity = '0';
      return;
    }
    this.flapHolder.style.visibility = this.reveal.style.visibility = this.shadowHolder.style.visibility = 'visible';
    this.frontBand.style.opacity = '1';
    const n = { x: D.x / dist, y: D.y / dist }; // points from the fold towards P0
    const M = lerp(P0, F, 0.5); // a point on the fold
    const side = (p: Pt) => dot(sub(p, M), n);
    const stay = clipPoly(rect, (p) => -side(p));
    const moving = clipPoly(rect, side);
    const reflect = (p: Pt): Pt => {
      const s = 2 * side(p);
      return { x: p.x - s * n.x, y: p.y - s * n.y };
    };
    const flapPoly = moving.map(reflect);
    this.front.style.clipPath = cssPoly(stay);
    this.reveal.style.clipPath = cssPoly(moving);
    this.flap.style.clipPath = cssPoly(flapPoly);

    // The flap's content: the leaf's back, carried over by the fold.
    const a = 1 - 2 * n.x * n.x;
    const b = -2 * n.x * n.y;
    const d = 1 - 2 * n.y * n.y;
    const m = 2 * dot(M, n);
    const e = m * n.x;
    const f = m * n.y;
    // Spread: the next page's left half, mirrored onto the leaf, then folded over
    // (two reflections: the text reads the right way round). Single: the page itself, folded.
    this.flapContent.style.transform = this.spread
      ? `matrix(${-a},${-b},${b},${d},${2 * L * a + e},${2 * L * b + f})`
      : `matrix(${a},${b},${b},${d},${e},${f})`;

    // ---- light and shade ----
    let depth = 0; // how far the flap reaches from the fold
    for (const p of moving) depth = Math.max(depth, side(p));
    const toEnd = len(sub(F, this.Pm));
    const settle = Math.min(1, dist / 36) * Math.min(1, toEnd / 36); // fades in at the start, out on landing
    const back = { x: -n.x, y: -n.y };
    const k = this.dark ? 1.6 : 1;
    const hi = this.dark ? 0.06 : 0.3;

    // On the uncovered page: the flap's shadow, along the fold.
    const sw = clamp(dist * 0.32, 8, 120);
    band(this.revealBand, M, n, sw, this.reach, `linear-gradient(90deg, rgb(0 0 0 / ${(0.3 * k * settle).toFixed(3)}), rgb(0 0 0 / ${(0.1 * k * settle).toFixed(3)}) 30%, transparent)`);

    // On the page still flat: it darkens as it rises into the curl.
    const fw = clamp(dist * 0.22, 6, 70);
    band(this.frontBand, M, back, fw, this.reach, `linear-gradient(90deg, rgb(0 0 0 / ${(0.16 * k * settle).toFixed(3)}), transparent)`);

    // The flap is shaded like a rolled sheet: a dark crease right at the fold,
    // a soft highlight where the roll faces the light, then deepening shade
    // towards its free edge.
    const dp = Math.max(depth, 1);
    const crease = Math.min(10, dp * 0.06);
    band(
      this.flapBand,
      M,
      back,
      dp + 2,
      this.reach,
      `linear-gradient(90deg, rgb(0 0 0 / ${(0.22 * k).toFixed(3)}) 0, rgb(255 255 255 / ${hi}) ${crease.toFixed(1)}px, rgb(255 255 255 / ${(hi * 0.25).toFixed(3)}) ${(dp * 0.3).toFixed(1)}px, rgb(0 0 0 / ${(0.04 * k).toFixed(3)}) ${(dp * 0.7).toFixed(1)}px, rgb(0 0 0 / ${(0.15 * k).toFixed(3)}) ${dp.toFixed(1)}px)`,
    );
    // The flap stands off the page, so it casts a soft shadow around itself.
    const blur = 4 + 14 * Math.sin(Math.PI * clamp(tt, 0, 1));
    this.shadow.style.clipPath = this.flap.style.clipPath;
    this.shadow.style.transform = `translate(${(-n.x * blur * 0.3).toFixed(1)}px, ${(blur * 0.3).toFixed(1)}px)`;
    this.shadow.style.opacity = (0.3 * k * settle).toFixed(3);
    this.shadowHolder.style.filter = `blur(${(blur * 0.6).toFixed(1)}px)`;
  }
}
