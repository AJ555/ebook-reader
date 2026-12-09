// Zoom for fixed-layout pages (comics, PDFs): pinch or double-tap to zoom,
// drag to pan while zoomed. While zoomed, swipes pan instead of turning pages.

export class Zoomer {
  scale = 1;
  private x = 0;
  private y = 0;
  private pts = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; s: number; cx: number; cy: number; x: number; y: number } | null = null;
  private pan: { x: number; y: number; ox: number; oy: number } | null = null;
  private lastTap = 0;
  /** Taps until this time were part of a zoom gesture; the reader ignores them. */
  quietUntil = 0;

  constructor(private stage: HTMLElement, private target: () => HTMLElement | null) {
    stage.addEventListener('pointerdown', this.down, true);
    stage.addEventListener('pointermove', this.move, true);
    stage.addEventListener('pointerup', this.up, true);
    stage.addEventListener('pointercancel', this.up, true);
    stage.addEventListener('dblclick', this.dbl);
  }

  get zoomed() {
    return this.scale > 1.02;
  }

  reset() {
    this.scale = 1;
    this.x = this.y = 0;
    this.apply(false);
  }

  private apply(animate = false) {
    const el = this.target();
    if (!el) return;
    el.style.transition = animate ? 'transform .28s cubic-bezier(.2,.7,.2,1)' : 'none';
    el.style.transformOrigin = '0 0';
    el.style.transform = this.zoomed ? `translate(${this.x}px,${this.y}px) scale(${this.scale})` : '';
    this.stage.classList.toggle('zoomed', this.zoomed);
  }

  /** Keep the page covering the screen (no empty margins beyond its edges). */
  private clamp() {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    this.x = Math.min(0, Math.max(W - W * this.scale, this.x));
    this.y = Math.min(0, Math.max(H - H * this.scale, this.y));
  }

  /** Zoom to `s` keeping the stage point (px, py) still. */
  private zoomAt(s: number, px: number, py: number, animate: boolean) {
    this.quietUntil = performance.now() + 450;
    s = Math.max(1, Math.min(5, s));
    const k = s / this.scale;
    this.x = px - (px - this.x) * k;
    this.y = py - (py - this.y) * k;
    this.scale = s;
    if (!this.zoomed) this.x = this.y = 0;
    this.clamp();
    this.apply(animate);
  }

  private local(e: PointerEvent | MouseEvent) {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private dbl = (e: MouseEvent) => {
    const p = this.local(e);
    this.zoomAt(this.zoomed ? 1 : 2.4, p.x, p.y, true);
  };

  private down = (e: PointerEvent) => {
    this.pts.set(e.pointerId, this.local(e));
    if (e.pointerType === 'touch' && this.pts.size === 1) {
      const now = performance.now();
      if (now - this.lastTap < 300) {
        const p = this.local(e);
        this.zoomAt(this.zoomed ? 1 : 2.4, p.x, p.y, true);
        this.lastTap = 0;
        e.stopPropagation();
        return;
      }
      this.lastTap = now;
    }
    if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: this.scale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, x: this.x, y: this.y };
      this.pan = null;
      e.stopPropagation();
    } else if (this.zoomed) {
      const p = this.local(e);
      this.pan = { x: p.x, y: p.y, ox: this.x, oy: this.y };
      e.stopPropagation();
    }
  };

  private move = (e: PointerEvent) => {
    if (!this.pts.has(e.pointerId)) return;
    this.pts.set(e.pointerId, this.local(e));
    if (this.pinch && this.pts.size >= 2) {
      const [a, b] = [...this.pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const s = Math.max(1, Math.min(5, (this.pinch.s * d) / Math.max(1, this.pinch.d)));
      // Scale about the pinch centre, and follow it as the fingers move.
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const k = s / this.pinch.s;
      this.scale = s;
      this.x = cx - (this.pinch.cx - this.pinch.x) * k;
      this.y = cy - (this.pinch.cy - this.pinch.y) * k;
      this.clamp();
      this.apply(false);
      e.stopPropagation();
    } else if (this.pan && this.zoomed) {
      const p = this.local(e);
      this.x = this.pan.ox + (p.x - this.pan.x);
      this.y = this.pan.oy + (p.y - this.pan.y);
      this.clamp();
      this.apply(false);
      e.stopPropagation();
    }
  };

  private up = (e: PointerEvent) => {
    this.pts.delete(e.pointerId);
    if (this.pts.size < 2) this.pinch = null;
    if (!this.pts.size) {
      if (this.pan || this.zoomed) {
        e.stopPropagation();
        this.quietUntil = performance.now() + 300;
      }
      this.pan = null;
      if (this.scale < 1.05) this.reset();
    }
  };

  destroy() {
    this.stage.removeEventListener('pointerdown', this.down, true);
    this.stage.removeEventListener('pointermove', this.move, true);
    this.stage.removeEventListener('pointerup', this.up, true);
    this.stage.removeEventListener('pointercancel', this.up, true);
    this.stage.removeEventListener('dblclick', this.dbl);
  }
}
