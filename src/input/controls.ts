/*
 * Gesten auf dem Spielfeld: Tippen, Ziehen zum Verschieben,
 * zwei Finger oder Mausrad zum Zoomen. Was ein Tippen bedeutet,
 * entscheidet main.ts über die übergebenen Handler.
 */
import type { CameraRig } from '../render/scene';

export interface PointerHandlers {
  /** Kurzes Antippen ohne Verschieben */
  tap(clientX: number, clientY: number): void;
  /** Beginn einer Ziehbewegung; true = die Geste malt (z. B. Wege) statt die Karte zu verschieben */
  paintStart?(clientX: number, clientY: number): boolean;
  paintMove?(clientX: number, clientY: number): void;
  /**
   * Ende einer malenden Geste; moved = es wurde gezogen. tap = nur kurz getippt und normal
   * losgelassen (nicht abgebrochen, kein zweiter Finger)
   */
  paintEnd?(clientX: number, clientY: number, moved: boolean, tap: boolean): void;
  /** Maus bewegt sich ohne gedrückte Taste */
  hover?(clientX: number, clientY: number): void;
  /** Maus hat das Spielfeld verlassen */
  leave?(): void;
  /** Finger oder Maustaste bleibt ruhig liegen; true = ab jetzt malt die Geste (z. B. Gebäude ziehen) */
  longPress?(clientX: number, clientY: number): boolean;
}

/** Ab so vielen Pixeln Bewegung gilt ein Tippen als Ziehen */
const TAP_SLOP_PX = 8;
/** So lange gedrückt halten, bis es als langes Drücken zählt */
const LONG_PRESS_MS = 450;

interface Drag {
  sx: number;
  sy: number;
  moved: boolean;
  painting: boolean;
  start: { x: number; z: number } | null;
}

export class Controls {
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag: Drag | null = null;
  private pinch: { d0: number; z0: number } | null = null;
  private pressTimer = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** Kamera, die Ziehen und Zoomen bewegt; Dorf und Weltkarte haben je eine eigene */
    public rig: CameraRig,
    private readonly handlers: PointerHandlers,
  ) {
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') this.handlers.leave?.();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // Nach dem Tippen schickt der Browser noch einen Klick hinterher. Öffnet das Tippen ein Fenster,
    // träfe dieser Klick sonst den Knopf, der jetzt unter dem Finger liegt (zum Beispiel „Aufwerten“).
    canvas.addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      const painting = this.handlers.paintStart?.(e.clientX, e.clientY) ?? false;
      const g = painting ? null : this.rig.groundAt(e.clientX, e.clientY);
      const drag: Drag = { sx: e.clientX, sy: e.clientY, moved: false, painting, start: g ? { x: g.x, z: g.z } : null };
      this.drag = drag;
      if (!painting && this.handlers.longPress) {
        this.pressTimer = window.setTimeout(() => {
          // Nur, wenn noch derselbe Finger ruhig liegt
          if (this.drag !== drag || drag.moved || this.pointers.size !== 1) return;
          if (this.handlers.longPress?.(drag.sx, drag.sy)) drag.painting = true;
        }, LONG_PRESS_MS);
      }
    } else if (this.pointers.size === 2) {
      this.cancelPress();
      // Zweiter Finger: Zoomen hat Vorrang, eine malende Geste endet ohne Ergebnis
      if (this.drag?.painting) this.handlers.paintEnd?.(e.clientX, e.clientY, false, false);
      this.drag = null;
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.rig.zoom };
    }
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse') this.handlers.hover?.(e.clientX, e.clientY);
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.rig.setZoom((this.pinch.z0 * this.pinch.d0) / (Math.hypot(a.x - b.x, a.y - b.y) || 1));
      return;
    }
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > TAP_SLOP_PX) {
      d.moved = true;
      this.cancelPress();
    }
    if (d.painting) {
      this.handlers.paintMove?.(e.clientX, e.clientY);
      return;
    }
    if (d.moved && d.start) {
      const cur = this.rig.groundAt(e.clientX, e.clientY);
      if (cur) this.rig.pan(d.start.x - cur.x, d.start.z - cur.z);
    }
  };

  private cancelPress(): void {
    window.clearTimeout(this.pressTimer);
    this.pressTimer = 0;
  }

  private readonly onUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.cancelPress();
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    if (e.type === 'pointerup' && d && !d.moved && !d.painting && this.pointers.size === 0) this.handlers.tap(e.clientX, e.clientY);
    if (d?.painting && this.pointers.size === 0) {
      const up = e.type === 'pointerup';
      this.handlers.paintEnd?.(e.clientX, e.clientY, d.moved && up, !d.moved && up);
    }
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0) this.drag = null;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.rig.setZoom(this.rig.zoom * (1 + e.deltaY * 0.0012));
  };
}
