/* Kurze Hinweise oben auf dem Bildschirm */
const SHOW_MS = 2800;

export class Toast {
  private timer = 0;

  constructor(private readonly el: HTMLElement) {}

  show(text: string): void {
    this.el.textContent = text;
    this.el.classList.add('show');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('show'), SHOW_MS);
  }

  /** Abstand nach oben an die Höhe der Kopfleiste anpassen */
  placeBelow(header: HTMLElement): void {
    this.el.style.top = `${header.offsetHeight + 10}px`;
  }
}
