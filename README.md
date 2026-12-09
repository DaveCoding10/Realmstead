# Realmstead

**From the Farm to the Kingdom**

Ein mittelalterliches Aufbauspiel in 3D. Du startest mit zwei kleinen Häusern im Dorf Eichenau,
lässt deine Bewohner Holz hacken und Getreide ernten, baust Häuser, Felder und Wege mit echter
Bauzeit und steigst im Level auf. Später kommen Stein, Handel, eine Weltkarte und Angriffe auf
computergesteuerte Völker dazu. Man schaut immer schräg von oben auf das Dorf.

Ziel ist eine App für iPhone (und Android). Bis dahin läuft das Spiel im Browser.

## Starten

Voraussetzung: [Node.js](https://nodejs.org) ab Version 22.

```bash
npm install
```

```bash
npm run dev
```

Danach `http://localhost:5173` im Browser öffnen. Vite zeigt außerdem eine „Network“-Adresse an:
Die kannst du auf dem iPhone im selben WLAN öffnen und das Spiel direkt am Handy ausprobieren.
Änderungen am Code erscheinen sofort, ohne neu zu laden.

| Befehl | Was es tut |
| --- | --- |
| `npm run dev` | Entwicklungsserver mit sofortiger Aktualisierung |
| `npm test` | Automatische Tests der Spielregeln |
| `npm run typecheck` | Prüft den TypeScript-Code auf Fehler |
| `npm run build` | Fertige Version in den Ordner `dist/` bauen |
| `npm run preview` | Die gebaute Version aus `dist/` lokal ansehen |

## Aufbau des Projekts

Spielregeln und Grafik sind streng getrennt. Die Spiellogik weiß nichts von 3D; die Grafik
ändert nie selbst Rohstoffe oder Gebäude.

```
src/
  game/          Spielregeln, ohne Grafik (testbar, später auch auf einem Server nutzbar)
    config.ts    ALLE Zahlen: Kosten, Bauzeiten, Erträge, Level, Aufgaben
    game.ts      Die Klasse Game: Aktionen, Zeit, Bewohner, Speichern
    world.ts     Die Karte: Fluss, Wald, Felsen (aus einem Startwert erzeugt)
    types.ts     Datentypen (Spielstand, Gebäude, Ereignisse …)
  render/        3D-Grafik mit Three.js
    models.ts    Alle 3D-Modelle (noch aus Grundformen)
    view.ts      Zeigt den Spielstand in 3D an
    scene.ts     Licht, Boden, Kamera
    labels.ts    Beschriftungen über der Welt („+5 Holz“, Bauzeit)
  input/         Tippen, Ziehen, Zoomen
  ui/            Kopfleiste, Baumenü, Aufgaben, Hinweise
  main.ts        Verbindet alles und startet die Spielschleife
  styles.css     Aussehen der Oberfläche
tests/           Automatische Tests für src/game
```

### So arbeiten die Teile zusammen

1. Der Spieler tippt auf einen Baum. `input/controls.ts` erkennt das Tippen.
2. `main.ts` fragt `render/view.ts`, was dort liegt, und ruft `game.tapTree(…)` auf.
3. `game/game.ts` schickt einen Bewohner los, zieht später Holz gut und meldet Ereignisse
   wie `float` („+5 Holz“) oder `levelUp`.
4. Die Grafik und die Oberfläche hören auf diese Ereignisse und zeigen sie an.

## Spiel anpassen (Balancing)

Alle Zahlen stehen in [`src/game/config.ts`](src/game/config.ts): Startrohstoffe, Kosten und
Bauzeiten der Gebäude, Holz pro Baum, Wachstumszeit der Felder, Erfahrung pro Level und die
Aufgaben. Nach einer Änderung `npm test` laufen lassen.

## 3D-Modelle

Die Modelle bestehen noch aus einfachen Formen (Würfel, Kegel, Zylinder). Wenn echte Modelle
kommen (zum Beispiel aus Blender als `.glb`), wird nur [`src/render/models.ts`](src/render/models.ts)
ausgetauscht. Jede Funktion dort liefert ein Modell, dessen Mitte unten am Boden liegt.
Die Dateien selbst kommen später nach `public/models/`.

## Spielstand

Der Spielstand wird automatisch im Browser gespeichert (`localStorage`). Bauzeiten laufen mit der
echten Uhrzeit weiter, auch wenn das Spiel geschlossen ist. Ein Spielstand aus dem ersten
Browser-Prototyp wird beim ersten Start übernommen.

## Fahrplan

- [x] Prototyp im Browser: Startdorf, Holz, Felder, Häuser, Wege, Level, Aufgaben
- [x] Projekt mit TypeScript, Vite, Three.js und Tests
- [ ] Stein und Steinbruch, Lager mit Obergrenze
- [ ] Mehr Gebäude: Markt, Schmiede, Bäckerei; Wohnhäuser aufwerten
- [ ] Bewohner laufen auf Wegen um Hindernisse herum (Wegfindung)
- [ ] Stil-Test für echte 3D-Modelle, danach Modelle nach und nach austauschen
- [ ] Tag und Nacht, Geräusche und Musik
- [ ] Weltkarte mit computergesteuerten Völkern, Kaserne und Angriffe
- [ ] iPhone-App mit Capacitor, Speichern in der Cloud
