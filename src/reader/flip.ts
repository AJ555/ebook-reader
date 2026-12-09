// Page-turn animations. The engine renders the destination page immediately;
// this module lays snapshots of the old page on top and animates them away
// (or brings the new page in), so it works the same for EPUB and PDF.
import type { TurnAnim } from '../settings';

export interface Snapshotter {
  /** A static copy of what the reader currently shows (full stage size). */
  snapshot(): HTMLElement;
  spread: boolean;
}

export type Dir = 1 | -1;

interface Layers {
  leaf: HTMLElement;
  front: HTMLElement;
  back: HTMLElement;
  frontShade: HTMLElement;
  backShade: HTMLElement;
  cast: HTMLElement; // shadow cast on the page underneath
  under?: HTMLElement;
  container: HTMLElement;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function region(snap: HTMLElement, left: string, width: string, inner: string) {
  // A clipped window onto a full-size snapshot.
  const box = document.createElement('div');
  box.className = 'flip-region';
  box.style.left = left;
  box.style.width = width;
  snap.classList.add('flip-snap');
  snap.style.left = inner;
  box.appendChild(snap);
  return box;
}

export class PageTurner {
  private layers: Layers | null = null;
  private dir: Dir = 1;
  private anim: TurnAnim = 'flip';
  private raf = 0;
  progress = 0;
  busy = false;

  constructor(private stage: HTMLElement, private src: Snapshotter) {}

  /** Call with the old snapshot taken *before* the engine moved, and after it moved. */
  begin(dir: Dir, oldA: HTMLElement, newA: HTMLElement, anim: TurnAnim) {
    this.cancelNow();
    this.dir = dir;
    this.anim = anim;
    this.busy = true;
    const spread = this.src.spread;
    const container = document.createElement('div');
    container.className = `flip-layer anim-${anim}${spread ? ' spread' : ''}`;
    const leaf = document.createElement('div');
    leaf.className = 'flip-leaf';
    const front = document.createElement('div');
    front.className = 'flip-face front';
    const back = document.createElement('div');
    back.className = 'flip-face back';
    const frontShade = document.createElement('div');
    frontShade.className = 'flip-shade';
    const backShade = document.createElement('div');
    backShade.className = 'flip-shade';
    const cast = document.createElement('div');
    cast.className = 'flip-cast';
    let under: HTMLElement | undefined;

    if (anim === 'flip') {
      const oldB = oldA.cloneNode(true) as HTMLElement;
      const newB = newA;
      if (spread) {
        leaf.classList.add('half');
        if (dir === 1) {
          under = region(oldB, '0', '50%', '0');
          front.appendChild(region(oldA, '0', '100%', '-100%'));
          back.appendChild(region(newB, '0', '100%', '0'));
        } else {
          under = region(oldB, '50%', '50%', '-100%');
          back.appendChild(region(oldA, '0', '100%', '0'));
          front.appendChild(region(newB, '0', '100%', '-100%'));
        }
      } else {
        if (dir === 1) {
          front.appendChild(region(oldA, '0', '100%', '0'));
        } else {
          under = region(oldB, '0', '100%', '0');
          front.appendChild(region(newB, '0', '100%', '0'));
        }
        back.classList.add('paper');
      }
    } else {
      // slide / fade: a single moving sheet, no 3D.
      if (dir === 1) front.appendChild(region(oldA, '0', '100%', '0'));
      else {
        under = region(oldA, '0', '100%', '0');
        front.appendChild(region(newA, '0', '100%', '0'));
      }
      back.style.display = 'none';
    }

    front.appendChild(frontShade);
    back.appendChild(backShade);
    leaf.append(front, back);
    if (under) container.appendChild(under);
    container.append(cast, leaf);
    this.stage.appendChild(container);
    this.layers = { leaf, front, back, frontShade, backShade, cast, under, container };
    this.setProgress(0);
  }

  /** p: 0 = turn not started, 1 = turn complete. */
  setProgress(p: number) {
    this.progress = p = Math.max(0, Math.min(1, p));
    const L = this.layers;
    if (!L) return;
    const fwd = this.dir === 1;
    if (this.anim === 'flip') {
      // forward: 0deg -> -180deg ; backward: -180deg -> 0deg
      const t = fwd ? p : 1 - p;
      // In single-page mode the leaf leaves the screen past ~100deg, so the
      // sweep stops there; with two pages it lands fully on the left side.
      const sweep = this.src.spread ? 180 : 112;
      const angle = -sweep * t;
      const rad = (Math.PI * sweep * t) / 180;
      const lift = Math.sin(this.src.spread ? rad : Math.min(Math.PI / 2, rad));
      L.leaf.style.transform = `rotateY(${angle}deg) translateZ(${lift * 6}px)`;
      L.frontShade.style.opacity = String(Math.min(1, t * 1.4) * 0.55);
      L.backShade.style.opacity = String((1 - t) * 0.45);
      // Shadow cast on the page being revealed/covered, following the free edge.
      const w = this.stage.clientWidth;
      const spine = this.src.spread ? w / 2 : 0;
      const leafW = this.src.spread ? w / 2 : w;
      const edge = spine + leafW * Math.cos(rad);
      L.cast.style.opacity = String(lift * 0.9);
      if (rad < Math.PI / 2) {
        L.cast.style.left = `${edge}px`;
        L.cast.style.width = `${Math.max(0, spine + leafW - edge)}px`;
        L.cast.style.transform = 'none';
      } else {
        L.cast.style.left = `${spine - leafW}px`;
        L.cast.style.width = `${Math.max(0, edge - (spine - leafW))}px`;
        L.cast.style.transform = 'scaleX(-1)';
      }
    } else if (this.anim === 'slide') {
      const x = fwd ? -p * 100 : (p - 1) * 100;
      L.leaf.style.transform = `translateX(${x}%)`;
      L.cast.style.opacity = '0';
      L.leaf.style.boxShadow = `0 0 40px rgba(0,0,0,${0.25 * Math.sin(Math.PI * p)})`;
    } else {
      L.leaf.style.opacity = String(fwd ? 1 - p : p);
      L.cast.style.opacity = '0';
    }
  }

  /** Animate from current progress to 1 (commit) or 0 (cancel). */
  animateTo(target: 0 | 1, duration = 560, keep = false): Promise<boolean> {
    cancelAnimationFrame(this.raf);
    const from = this.progress;
    const dist = Math.abs(target - from);
    const ms = Math.max(120, duration * dist);
    const t0 = performance.now();
    return new Promise((resolve) => {
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / ms);
        this.setProgress(from + (target - from) * ease(k));
        if (k < 1) this.raf = requestAnimationFrame(step);
        else {
          if (!keep) this.cleanup();
          resolve(target === 1);
        }
      };
      this.raf = requestAnimationFrame(step);
    });
  }

  /** Like animateTo but leaves the layers in place (caller cleans up). */
  animateToKeep(target: 0 | 1, duration = 360) {
    return this.animateTo(target, duration, true);
  }

  cleanup() {
    this.layers?.container.remove();
    this.layers = null;
    this.busy = false;
  }

  cancelNow() {
    cancelAnimationFrame(this.raf);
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
