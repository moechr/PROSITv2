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

### Wohin gedruckt wird

Je Server-Drucker steht ein **Druckziel** in der Konfiguration:

| Ziel | Bedeutung |
|---|---|
| `os:<Druckername>` | über das Drucksystem — der Normalfall, auch für USB |
| `tcp:<Adresse>:<Port>` | roher Socket zum Drucker (üblich Port 9100) |
| `file:<Pfad>` | hängt die Bytes an eine Datei an — zum Ausprobieren |

`tcp:` braucht keinen im System eingerichteten Drucker und damit keine
Administratorrechte. Zwei Fälle, in denen es das richtige ist: der Drucker
hängt in einem Netz, an das nur dieser Rechner kommt (dann geht der einfachere
Weg über die Anbindung „Netzwerk" nicht, weil der Server ihn nicht erreicht) —
oder man probiert gegen den ESC/POS-Emulator, der auf `127.0.0.1:9100`
lauscht.

Der Port ist Pflicht: ein stillschweigend angenommener 9100 wäre bei einem
Vertipper der Unterschied zwischen „druckt nicht" und „druckt woanders".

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

## Oberfläche

Beim Start bringt der Agent eine kleine Weboberfläche mit — standardmäßig
unter **http://127.0.0.1:7070/**. Sie zeigt:

- **Status**: Zähler für gedruckte, fehlgeschlagene Bons und Abrufe, Laufzeit
  sowie die aktive Drucker-Zuordnung.
- **Datenverkehr**: laufendes Protokoll (neueste Zeile oben) — abgeholte
  Jobs, Drucke, Fehler. Entspricht dem Log-Fenster des
  OrderSprinter-Printservers.
- **Einrichtung**: ist noch nichts konfiguriert, findet die Kopplung hier
  statt (Serveradresse, Code, Drucker-Zuordnung per Auswahlliste). Danach
  laufen die Druckschleifen sofort an, **ohne Neustart**.

Damit ist `npm run setup` optional — es macht dasselbe im Terminal.

### Verbindungsanzeige

Oben steht durchgehend, wie es um die Verbindung zum Server steht:

| | |
|---|---|
| **grün** | alles in Ordnung |
| **gelb** | wackelig — es geht, aber es gab Aussetzer in den letzten 2 Minuten |
| **rot, pulsierend** | keine Verbindung (mehrere Fehlversuche in Folge) |

Der Zustand steht zusätzlich im **Tab-Titel** (`⛔ Keine Verbindung — …`) — der
Agent läuft meist hinter anderen Fenstern, so fällt ein Ausfall auch dann auf.
Nach einem Aussetzer bleibt die Anzeige bewusst noch zwei Minuten auf „wackelig“:
eine Verbindung, die im Minutentakt kurz abreißt, soll nicht dauerhaft gesund
aussehen.

### Verhalten bei Netzproblemen ausprobieren

**„Abriss simulieren"** in der Oberfläche kappt die Verbindung des Agenten zum
Server künstlich — Banner, Tab-Titel und Wiederholungen verhalten sich dann wie
bei einem echten Ausfall. Nach einem Neustart des Agenten ist der Schalter
wieder aus; ein vergessener Simulationsschalter soll kein Fest lahmlegen.

> Die Drosselung in den Entwicklerwerkzeugen des Browsers bringt hier **nichts**:
> sie wirkt nur auf die Verbindung Browser → diese Seite. Der Agent spricht in
> einem eigenen Prozess mit dem Server, komplett am Browser vorbei — „offline"
> im Browser blendet also nur die Anzeige aus, während weiter gedruckt wird.

### Zurücksetzen / Drucker ändern

Beides direkt in der Oberfläche:

- **„Drucker ändern"** — neue Zuordnung wählen, die Kopplung bleibt bestehen.
  Kein neuer Code nötig; ein anderer Drucker am selben Rechner ist kein neuer
  Agent. Die Druckschleifen laufen sofort mit dem neuen Ziel weiter.
- **„Zurücksetzen"** — löscht die lokale Konfiguration, danach steht wieder die
  Einrichtung da. Für einen Serverwechsel oder wenn die Kopplung in der
  Verwaltung entfernt wurde.

Am Server bleibt der Agent nach einem Zurücksetzen zunächst eingetragen — wer
ihn dort auch loswerden will, entfernt ihn in der Verwaltung unter
„Druck-Agenten".

Die Oberfläche hört bewusst nur auf `127.0.0.1`: sie nimmt den Kopplungscode
entgegen und darf die Konfiguration ändern, das gehört nicht offen ins Netz.
Anpassbar über `PROSIT_AGENT_UI_HOST` und `PROSIT_AGENT_UI_PORT`.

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

Hängt der Drucker, kann die Verwaltung die Warteschlange dieses Rechners leeren
lassen („Warteschlange am Rechner leeren"). Der Agent bricht dafür seine eigenen
Aufträge ab und braucht keine Sonderrechte; Aufträge anderer Programme bleiben
unter Linux stehen.

## Tests

```bash
npm test
```

Der Durchstich gegen einen echten Server läuft nur, wenn die Adresse gesetzt
ist:

```bash
PROSIT_SERVER_URL=http://localhost:3000 npm test
```
