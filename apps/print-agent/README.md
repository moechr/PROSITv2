# PROSIT Druck-Agent

Kleines Programm für den Rechner, an dem ein Bondrucker hängt. Es holt die
fertigen Bons vom PROSIT-Server ab und gibt sie an das Drucksystem des
Betriebssystems weiter. Läuft unter **Windows und Linux**.

Gebraucht wird er nur für Drucker, die in der Verwaltung auf die Anbindung
**„Lokaler Druck-Agent"** gestellt sind — typischerweise USB-Drucker. Ein
Netzwerkdrucker braucht ihn nicht: den spricht der Server direkt an
(Anbindung „Netzwerkdrucker").

## Voraussetzungen

- Node.js ≥ 18.13
- Der Bondrucker ist **im Betriebssystem schon eingerichtet** (Windows: unter
  „Drucker & Scanner"; Linux: in CUPS). Der Agent wählt ihn nur aus einer
  Liste aus — er bringt bewusst keine eigenen Treiber mit.

## Einrichten

```bash
npm install
npm run setup
```

Die Einrichtung fragt der Reihe nach:

1. **Adresse des Servers** (z. B. `http://192.168.1.10:3000`)
2. **Kopplungscode** — in der Verwaltung unter *Drucker → Agent koppeln*.
   Der Code gilt 15 Minuten und lässt sich nur einmal verwenden.
3. **Zuordnung**: für jeden Server-Drucker mit Anbindung „Lokaler
   Druck-Agent" wird gefragt, welcher lokale Drucker das ist. **Ein Agent
   kann mehrere Drucker bedienen** — einfach mehrere zuordnen; nicht
   Zutreffendes mit `0` überspringen.

Gespeichert wird das Ergebnis unter `%APPDATA%\prosit-print-agent\config.json`
bzw. `~/.config/prosit-print-agent/config.json`. Darin steht nur Adresse,
Token und die Drucker-Zuordnung — Bon-Layout, Name und Anbindung bleiben am
Server, eine Umbenennung dort erfordert also **kein** Anfassen dieses
Rechners.

## Starten

```bash
npm start
```

Läuft, bis es mit Strg+C beendet wird. Pro Drucker läuft eine eigene
Schleife, ein ausgeschalteter Drucker hält die anderen also nicht auf.

## Nützlich

```bash
npm run printers   # zeigt nur, welche Drucker hier gefunden werden
```

Zum Ausprobieren ohne Hardware lässt sich bei der Einrichtung mit `d` ein
**Dateiziel** angeben: die Bons landen dann als Bytes in einer Datei statt auf
Papier.

## Wie gedruckt wird

Der Server liefert fertige ESC/POS-Bytes; der Agent reicht sie **roh** durch,
ohne sie zu interpretieren.

- **Windows**: über die Spooler-API (`OpenPrinter`/`StartDocPrinter` mit
  Datentyp `RAW`/`WritePrinter`), aufgerufen per PowerShell. Das ist der Weg,
  den ein Druckertreiber intern auch nimmt — ohne Adminrechte, ohne
  Druckerfreigabe und ohne native Zusatzpakete. `Out-Printer` oder `print`
  wären hier falsch: die rendern Text und machen aus den Steuerzeichen
  Buchstabensalat.
- **Linux**: `lp -o raw`.

Bricht ein Druck ab, wird der Job **nicht** bestätigt — er bleibt in der
Warteschlange und wird erneut versucht. Ein fehlender Bon fällt an der
Ausgabe sonst erst auf, wenn der Gast schon davorsteht.

## Tests

```bash
npm test
```

Der Durchstich gegen einen echten Server läuft nur, wenn die Adresse gesetzt
ist:

```bash
PROSIT_SERVER_URL=http://localhost:3000 npm test
```
