# Realmstead – Hinweise für die Arbeit am Code

- Spieltexte und Code-Kommentare sind auf Deutsch, Bezeichner im Code auf Englisch
  (Gebäudetypen wie `haus`, `feld` bleiben als gespeicherte Schlüssel auf Deutsch).
- `src/game/` importiert nie `three` und greift nie auf das DOM zu. Zeit, Zufall und Speicher
  kommen über `GameOptions` herein, damit alles testbar bleibt.
- Die Grafik (`src/render/`) und die Oberfläche (`src/ui/`) ändern den Spielstand nie direkt,
  sondern rufen Methoden von `Game` auf und hören auf dessen Ereignisse.
- Neue Zahlen für das Balancing gehören in `src/game/config.ts`, nicht in den Code.
- Zeitpunkte im Spielstand sind absolute Millisekunden (`Date.now()`), damit Bauten offline
  weiterlaufen.
- Änderungen am Spielstand-Format brauchen eine Übernahme alter Stände in `normalizeState`
  (`src/game/game.ts`).
- Die Karte entsteht aus `MAP_SEED`. Wer die Erzeugung ändert, ändert die Baum-Nummern in
  gespeicherten Spielständen.
- Vor jedem Commit: `npm test` und `npm run build`.
