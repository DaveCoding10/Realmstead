/** Element anhand seiner id holen; fehlt es, ist index.html kaputt */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Element #${id} fehlt in index.html`);
  return el as T;
}

/**
 * Inhalt eines Elements auf neues HTML bringen, ohne gleiche Knöpfe zu ersetzen.
 * Wird ein Fenster jede Sekunde neu gezeichnet, ginge sonst ein Tippen verloren,
 * das genau dazwischen fällt (gedrückt auf dem alten, losgelassen auf dem neuen Knopf).
 * Gleiche Elemente bleiben stehen; nur Texte und Attribute ändern sich.
 */
export function morph(el: Element, html: string): void {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  morphChildren(el, tpl.content);
}

function morphChildren(to: Node, from: Node): void {
  const old = Array.from(to.childNodes);
  const next = Array.from(from.childNodes);
  next.forEach((n, i) => {
    const cur = old[i];
    if (!cur) to.appendChild(n);
    else if (!sameKind(cur, n)) to.replaceChild(n, cur);
    else if (cur instanceof Element && n instanceof Element) {
      syncAttributes(cur, n);
      morphChildren(cur, n);
    } else if (cur.nodeValue !== n.nodeValue) cur.nodeValue = n.nodeValue;
  });
  for (let i = next.length; i < old.length; i++) to.removeChild(old[i]);
}

/** Gleiche Art Knoten: gleicher Typ, gleiches Tag und gleiche id */
function sameKind(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  return !(a instanceof Element && b instanceof Element) || a.id === b.id;
}

function syncAttributes(cur: Element, next: Element): void {
  for (const { name } of Array.from(cur.attributes)) if (!next.hasAttribute(name)) cur.removeAttribute(name);
  for (const { name, value } of Array.from(next.attributes)) if (cur.getAttribute(name) !== value) cur.setAttribute(name, value);
}
