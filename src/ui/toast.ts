/* Kurze Hinweise oben auf dem Bildschirm */
const SHOW_MS = 2800;

export class Toast {
  private timer = 0;
  private header: HTMLElement | null = null;

  /** `above`: Leisten, die oben stehen können (Überfall); der Hinweis rutscht dann darunter */
  constructor(
    private readonly el: HTMLElement,
    private readonly above: HTMLElement[] = [],
  ) {}

  show(text: string): void {
    this.el.textContent = text;
    this.place();
    this.el.classList.add('show');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('show'), SHOW_MS);
  }

  /** Abstand nach oben an die Höhe der Kopfleiste anpassen */
  placeBelow(header: HTMLElement): void {
    this.header = header;
    this.place();
  }

  /** Neu ausrichten, wenn eine Leiste oben erscheint oder verschwindet */
  place(): void {
    if (!this.header) return;
    let top = this.header.offsetHeight + 10;
    for (const e of this.above) if (!e.hidden) top += e.offsetHeight + 8;
    this.el.style.top = `${top}px`;
  }
}
