// Page-turn animations. The engine renders the destination page immediately;
// this module lays snapshots of the old page on top and animates them away
// (or brings the new page in), so it works the same for EPUB and PDF.
//
// The "Book" turn bends the page: the leaf is a chain of hinged vertical
// strips (each nested in the previous one), so the free edge leads and the
// paper curves the way a real page does. Each strip is shaded from its angle,
// with gradients blended across neighbours so the curve reads as smooth.
import type { TurnAnim } from '../settings';
import { Curl, type Pt } from './curl';

export interface Snapshotter {
  /** A static copy of what the reader currently shows (full stage size). */
  snapshot(): HTMLElement;
  spread: boolean;
}

export type Dir = 1 | -1;

const STRIPS = 7;
const BEND = 0.32; // how far the free edge leads the spine side, at mid-turn

/** Cubic-bezier easing (same maths as CSS). */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (sx(t) - x) / d;
    }
    return sy(Math.max(0, Math.min(1, t)));
  };
}
// A page is lifted gently, travels quickly, and settles softly.
const EASE_TURN = bezier(0.35, 0.05, 0.18, 1);
// Finishing a drag: the page already has momentum, so no slow start.
const EASE_RELEASE = bezier(0.15, 0.6, 0.25, 1);

/** Deep copy that keeps canvas pixels (cloneNode leaves canvases blank). */
export function copySnap(el: HTMLElement) {
  const c = el.cloneNode(true) as HTMLElement;
  const src = el.querySelectorAll('canvas');
  if (src.length) c.querySelectorAll('canvas').forEach((cv, i) => cv.getContext('2d')?.drawImage(src[i], 0, 0));
  return c;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
/**
 * Resolves once `el` has been painted with its pictures decoded, so a copy laid
 * over the page never shows the page beneath it for a frame. Capped, so a slow
 * image can't hold up a turn.
 */
export async function painted(el: HTMLElement, cap = 120) {
  const imgs = Array.from(el.querySelectorAll('img'));
  const decode = Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
  await Promise.race([decode, new Promise((r) => setTimeout(r, cap))]);
  await frame();
}

function div(cls: string) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}

/** A window of width `w` px at `left` px showing a full-stage snapshot shifted by `shift` px. */
function windowOnto(snap: HTMLElement, left: number, w: number, shift: number, W: number) {
  const box = div('flip-region');
  box.style.left = `${left}px`;
  box.style.width = `${w}px`;
  snap.classList.add('flip-snap');
  snap.style.left = `${shift}px`;
  snap.style.width = `${W}px`;
  box.appendChild(snap);
  return box;
}

interface Strip {
  el: HTMLElement;
  front: HTMLElement;
  back: HTMLElement;
  frontShade: HTMLElement;
  backShade: HTMLElement;
}

export class PageTurner {
  private container: HTMLElement | null = null;
  private strips: Strip[] = [];
  private root: HTMLElement | null = null;
  private cast: HTMLElement | null = null;
  private underShade: HTMLElement | null = null;
  private dir: Dir = 1;
  private anim: TurnAnim = 'flip';
  private raf = 0;
  private settle: ((done: boolean) => void) | null = null;
  private geom = { W: 0, spine: 0, leafW: 0 };
  private widths: number[] = [];
  private curl: Curl | null = null;
  progress = 0;
  busy = false;

  constructor(private stage: HTMLElement, private src: Snapshotter) {}

  /** Resolves when the turn's layer is on screen (call after begin). */
  ready() {
    return this.container ? painted(this.container) : Promise.resolve();
  }

  /** Call with the old snapshot taken *before* the engine moved, and after it moved. */
  begin(dir: Dir, oldA: HTMLElement, newA: HTMLElement, anim: TurnAnim, grab: Pt | null = null) {
    this.cancelNow();
    this.dir = dir;
    this.anim = anim;
    this.busy = true;
    // Whole-pixel geometry keeps strip edges crisp (no hairlines between strips).
    // Layout size, not on-screen size: the stage may be scaled down into a card.
    const W = Math.round(this.stage.offsetWidth);
    const spread = this.src.spread;
    const spine = spread ? Math.round(W / 2) : 0;
    const leafW = W - spine;
    this.geom = { W, spine, leafW };

    const container = div(`flip-layer anim-${anim}${spread ? ' spread' : ''}`);
    this.container = container;
    this.cast = div('flip-cast');
    this.underShade = div('flip-under-shade');

    if (anim === 'curl') {
      const H = Math.round(this.stage.offsetHeight);
      // The page underneath where the engine's own render isn't the right one.
      if (spread) {
        if (dir === 1) container.appendChild(windowOnto(copySnap(oldA), 0, spine, 0, W));
        else container.appendChild(windowOnto(copySnap(oldA), spine, leafW, -spine, W));
      } else if (dir === -1) {
        container.appendChild(windowOnto(copySnap(oldA), 0, W, 0, W));
      }
      const pageA = dir === 1 ? oldA : newA;
      const pageB = dir === 1 ? newA : oldA;
      this.curl = new Curl(container, W, H, spread, dir, pageA, spread ? pageB : copySnap(pageA), grab);
      this.stage.appendChild(container);
      this.setProgress(0);
      return;
    }

    if (anim !== 'flip') {
      // slide / fade: one flat sheet moving over the page.
      const leaf = div('flip-leaf');
      leaf.style.left = '0';
      leaf.style.width = `${W}px`;
      const face = div('flip-face front');
      if (dir === 1) face.appendChild(windowOnto(oldA, 0, W, 0, W));
      else {
        container.appendChild(windowOnto(oldA, 0, W, 0, W));
        face.appendChild(windowOnto(newA, 0, W, 0, W));
      }
      leaf.appendChild(face);
      container.append(this.underShade, leaf);
      this.root = leaf;
      this.stage.appendChild(container);
      this.setProgress(0);
      return;
    }

    // Static page under the leaf (the half that is being covered/revealed last).
    if (spread) {
      const under = copySnap(oldA);
      if (dir === 1) container.appendChild(windowOnto(under, 0, spine, 0, W));
      else container.appendChild(windowOnto(under, spine, leafW, -spine, W));
    } else if (dir === -1) {
      container.appendChild(windowOnto(copySnap(oldA), 0, W, 0, W));
    }
    container.append(this.underShade, this.cast);

    // What each side of the leaf shows. Forward: front = old page, back = new.
    // Backward: front = new page, back = old. Single-page leaves have a blank back.
    const frontSnap = dir === 1 ? oldA : newA;
    const backSnap = spread ? (dir === 1 ? newA : oldA) : null;

    const s = Math.floor(leafW / STRIPS);
    const root = div('flip-leaf');
    root.style.left = `${spine}px`;
    root.style.width = `${leafW}px`;
    let parent: HTMLElement = root;
    this.strips = [];
    for (let i = 0; i < STRIPS; i++) {
      const el = div('flip-strip');
      el.style.left = i === 0 ? '0' : `${s}px`;
      const sw = i === STRIPS - 1 ? leafW - s * (STRIPS - 1) : s; // last strip takes the remainder
      el.style.width = `${sw}px`;
      // Faces reach 1px into the next strip with the same, aligned content, so the
      // sub-pixel gaps between hinged strips never show what lies underneath.
      const ext = i < STRIPS - 1 ? 1 : 0;
      const front = div('flip-face front');
      const back = div('flip-face back');
      front.style.width = back.style.width = `${sw + ext}px`;
      front.appendChild(windowOnto(i === 0 ? frontSnap : copySnap(frontSnap), 0, sw + ext, -(spine + i * s), W));
      if (backSnap) back.appendChild(windowOnto(i === 0 ? backSnap : copySnap(backSnap), 0, sw + ext, -(spine - i * s - sw - ext), W));
      else back.classList.add('paper');
      const frontShade = div('flip-shade');
      const backShade = div('flip-shade');
      front.appendChild(frontShade);
      back.appendChild(backShade);
      if (i === STRIPS - 1) front.classList.add('edge');
      el.append(front, back);
      parent.appendChild(el);
      parent = el;
      this.strips.push({ el, front, back, frontShade, backShade });
      this.widths[i] = sw;
    }
    container.appendChild(root);
    this.root = root;
    this.stage.appendChild(container);
    this.setProgress(0);
  }

  /** p: 0 = turn not started, 1 = turn complete. */
  setProgress(p: number) {
    this.progress = p = Math.max(0, Math.min(1, p));
    if (this.curl) {
      this.curl.setProgress(p);
      this.progress = this.curl.progress;
      return;
    }
    if (!this.container || !this.root) return;
    const fwd = this.dir === 1;
    const { W, spine, leafW } = this.geom;

    if (this.anim === 'slide') {
      const x = fwd ? -p * W : (p - 1) * W;
      this.root.style.transform = `translate3d(${x}px,0,0)`;
      this.root.style.boxShadow = `0 0 48px rgb(0 0 0 / ${0.22 * Math.sin(Math.PI * p)})`;
      // The page underneath brightens as it is uncovered (or dims as it is covered).
      this.underShade!.style.opacity = String((fwd ? 1 - p : p) * 0.12);
      return;
    }
    if (this.anim === 'fade') {
      this.root.style.opacity = String(fwd ? 1 - p : p);
      return;
    }

    // ---- Book: a bending leaf ----
    const t = fwd ? p : 1 - p; // 0 = leaf flat on the right, 1 = flat on the left
    const sweep = this.src.spread ? 180 : 112; // a single page leaves the screen past ~100°
    const bend = BEND * Math.sin(Math.PI * t);
    const n = STRIPS;
    // Per-strip progress: the free edge leads in the direction of travel.
    const ts: number[] = [];
    for (let i = 0; i < n; i++) {
      const lead = bend * Math.pow(i / (n - 1), 1.35);
      ts.push(Math.max(0, Math.min(1, fwd ? t + lead : t - lead)));
    }
    const ang = ts.map((x) => -sweep * x); // absolute angle of each strip, degrees
    // How far the leaf stands off the page: peaks when upright; a single page stays lifted as it leaves.
    const rad = (sweep * t * Math.PI) / 180;
    const lift = Math.sin(this.src.spread ? rad : Math.min(Math.PI / 2, rad));
    this.root.style.transform = `translateZ(${lift * 8}px) rotateY(${ang[0]}deg)`;
    for (let i = 1; i < n; i++) this.strips[i].el.style.transform = `rotateY(${ang[i] - ang[i - 1]}deg)`;

    // Shading: facing the reader = bright; edge-on = dark. Blend across strip borders.
    const front = ang.map((a) => {
      const c = Math.cos((a * Math.PI) / 180);
      return c > 0 ? (1 - c) * 0.62 : 0.62;
    });
    const back = ang.map((a) => {
      const c = -Math.cos((a * Math.PI) / 180);
      return c > 0 ? (1 - c) * 0.5 : 0.5;
    });
    const edgeVal = (arr: number[], j: number) => (j <= 0 ? arr[0] : j >= n ? arr[n - 1] : (arr[j - 1] + arr[j]) / 2);
    for (let i = 0; i < n; i++) {
      const st = this.strips[i];
      // Show only the side facing the reader (backface culling alone leaks edge pixels).
      const faceUp = ang[i] > -90;
      st.front.style.visibility = faceUp ? 'visible' : 'hidden';
      st.back.style.visibility = faceUp ? 'hidden' : 'visible';
      st.frontShade.style.background = `linear-gradient(90deg, rgb(0 0 0 / ${edgeVal(front, i).toFixed(3)}), rgb(0 0 0 / ${edgeVal(front, i + 1).toFixed(3)}))`;
      // the back face is mirrored, so its gradient runs the other way
      st.backShade.style.background = `linear-gradient(270deg, rgb(0 0 0 / ${edgeVal(back, i).toFixed(3)}), rgb(0 0 0 / ${edgeVal(back, i + 1).toFixed(3)}))`;
    }

    // Shadow cast on the page below, from the free edge back to the spine side.
    let edge = spine;
    for (let i = 0; i < n; i++) edge += this.widths[i] * Math.cos((ang[i] * Math.PI) / 180);
    const cast = this.cast!;
    cast.style.opacity = String(Math.min(1, lift * 1.1));
    if (edge >= spine) {
      cast.style.left = `${edge}px`;
      cast.style.width = `${Math.max(0, Math.min(W, spine + leafW) - edge)}px`;
      cast.style.transform = 'none';
    } else {
      const l = Math.max(0, spine - leafW);
      cast.style.left = `${l}px`;
      cast.style.width = `${Math.max(0, edge - l)}px`;
      cast.style.transform = 'scaleX(-1)';
    }
    // The uncovered page sits in the leaf's shade until the leaf is well clear.
    this.underShade!.style.opacity = String(0.1 * lift);
  }

  /** Curl only: the finger is at `p` (stage coordinates). */
  follow(p: Pt) {
    if (!this.curl) return;
    this.curl.follow(p);
    this.progress = this.curl.progress;
  }

  get following() {
    return !!this.curl;
  }

  /** Animate from current progress to 1 (commit) or 0 (cancel). */
  animateTo(target: 0 | 1, duration = 600, keep = false, release = false): Promise<boolean> {
    cancelAnimationFrame(this.raf);
    this.settle?.(false); // a superseded animation resolves immediately
    const from = this.progress;
    const dist = Math.abs(target - from);
    const ms = Math.max(110, duration * (release ? Math.sqrt(dist) : dist));
    const ease = release || from > 0.02 ? EASE_RELEASE : EASE_TURN;
    const t0 = performance.now();
    const curlTo = this.curl?.planTo(target);
    return new Promise((resolve) => {
      this.settle = resolve;
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / ms);
        if (curlTo && this.curl) {
          curlTo(ease(k));
          this.progress = this.curl.progress;
        } else this.setProgress(from + (target - from) * ease(k));
        if (k < 1) this.raf = requestAnimationFrame(step);
        else {
          this.settle = null;
          if (!keep) this.cleanup();
          resolve(target === 1);
        }
      };
      this.raf = requestAnimationFrame(step);
    });
  }

  /** Like animateTo but leaves the layers in place (caller cleans up). */
  animateToKeep(target: 0 | 1, duration = 360) {
    return this.animateTo(target, duration, true, true);
  }

  /** Finish a running turn quickly (used when the reader turns again mid-animation). */
  hurry() {
    return this.busy ? this.animateTo(1, 150, false, true) : Promise.resolve(true);
  }

  cleanup() {
    this.container?.remove();
    this.container = this.root = this.cast = this.underShade = null;
    this.strips = [];
    this.curl = null;
    this.busy = false;
  }

  cancelNow() {
    cancelAnimationFrame(this.raf);
    this.settle?.(false);
    this.settle = null;
    this.cleanup();
  }
}

// A soft paper rustle synthesised on the fly (no audio files).
let ctx: AudioContext | null = null;
export function rustle() {
  try {
    ctx ??= new AudioContext();
    const dur = 0.28;
    const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const t = i / d.length;
      d[i] = (Math.random() * 2 - 1) * Math.pow(Math.sin(Math.PI * t), 2) * (0.6 + 0.4 * Math.sin(t * 40));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2400;
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0.08;
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start();
  } catch {
    /* audio unavailable */
  }
}
