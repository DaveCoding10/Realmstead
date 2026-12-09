/*
 * Beschriftungen aus HTML, die einem Punkt in der 3D-Welt folgen:
 * Baufortschritt, reife Felder und aufsteigende Zahlen wie "+5 Holz".
 */
import { Vector3, type Camera } from 'three';
import type { Vec3 } from '../game/types';

interface Label {
  el: HTMLDivElement;
  at: Vector3;
  html: string;
  seen: number;
}
interface Floater {
  el: HTMLDivElement;
  at: Vector3;
  t0: number;
}

const FLOAT_MS = 1400;
const FLOAT_RISE_PX = 42;

export class LabelLayer {
  private readonly labels = new Map<string, Label>();
  private readonly floaters: Floater[] = [];
  private frame = 0;
  private readonly tmp = new Vector3();
  private readonly reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    private readonly root: HTMLElement,
    private readonly camera: Camera,
  ) {}

  /** Zu Beginn jedes Bildes aufrufen; Beschriftungen, die danach nicht gesetzt werden, verschwinden */
  begin(): void {
    this.frame++;
  }

  /** Beschriftung setzen oder aktualisieren (html wird nur bei Änderung neu geschrieben) */
  set(key: string, at: Vec3, html: string, cls = ''): void {
    let l = this.labels.get(key);
    if (!l) {
      const el = document.createElement('div');
      el.className = `lb ${cls}`.trim();
      this.root.appendChild(el);
      l = { el, at: new Vector3(), html: '', seen: 0 };
      this.labels.set(key, l);
    }
    l.at.set(at.x, at.y, at.z);
    l.seen = this.frame;
    if (l.html !== html) {
      l.el.innerHTML = html;
      l.html = html;
    }
  }

  /** Kurz aufsteigender Text, zum Beispiel "+5 Holz" */
  float(text: string, at: Vec3, delayMs = 0): void {
    const el = document.createElement('div');
    el.className = 'ft';
    el.textContent = text;
    el.style.opacity = '0';
    this.root.appendChild(el);
    this.floaters.push({ el, at: new Vector3(at.x, at.y, at.z), t0: performance.now() + delayMs });
  }

  clear(): void {
    for (const l of this.labels.values()) l.el.remove();
    this.labels.clear();
    for (const f of this.floaters) f.el.remove();
    this.floaters.length = 0;
  }

  private project(p: Vector3): [number, number, boolean] {
    this.tmp.copy(p).project(this.camera);
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    return [(this.tmp.x * 0.5 + 0.5) * w, (-this.tmp.y * 0.5 + 0.5) * h, this.tmp.z < 1];
  }

  /** Nach dem Zeichnen der 3D-Szene aufrufen */
  end(): void {
    for (const [key, l] of this.labels) {
      if (l.seen !== this.frame) {
        l.el.remove();
        this.labels.delete(key);
        continue;
      }
      const [x, y, visible] = this.project(l.at);
      l.el.style.display = visible ? '' : 'none';
      l.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
    }
    const now = performance.now();
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      const a = (now - f.t0) / FLOAT_MS;
      if (a < 0) continue;
      if (a >= 1) {
        f.el.remove();
        this.floaters.splice(i, 1);
        continue;
      }
      const [x, y] = this.project(f.at);
      const rise = this.reduceMotion ? 0 : a * FLOAT_RISE_PX;
      f.el.style.transform = `translate(${x.toFixed(1)}px,${(y - rise).toFixed(1)}px) translate(-50%,-100%)`;
      f.el.style.opacity = String(a < 0.15 ? a / 0.15 : 1 - Math.max(0, a - 0.6) / 0.4);
    }
  }
}
