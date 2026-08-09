# Sichtbarer Multi-Browser-Stresstest

Beantwortet den hands-on-Wunsch: "wäre es auch denkbar einen echten live
stresstest aufzusetzen? mehrere Browserinstanzen bei denen man sehen kann was
abgeht und auch eingestellt werden kann, wie gestresst wird?"

Jedes "Fenster" ist ein echter, sichtbarer Chromium-Prozess, der als Kellner
oder Ausgabestelle im laufenden Dev-Stack unterwegs ist -- Kellner bestellen
zufällige Artikel an zufälligen Tischen und kassieren gelegentlich,
Stations-Fenster räumen die Supervisions-Ansicht (alle Ausgabestellen
gleichzeitig) laufend ab. Eine Steuerseite im Browser regelt live, wie viele
Fenster laufen, wie schnell bestellt wird und wie das Netzwerk sich verhält.

Für rohen Durchsatz/die tatsächliche Server-Belastungsgrenze (Hunderte
virtuelle Kunden ohne Fenster) ist das hier bewusst NICHT gedacht -- dafür
eignet sich eher ein headless HTTP-Lasttest (k6/Artillery) direkt gegen die
API. Dieses Werkzeug zeigt, wie sich die App unter einer realistischen
Vereinsfest-Last (10-40 gleichzeitige Geräte) tatsächlich anfühlt und
verhält, inkl. Outbox/SSE/Bezahl-Flow.

## Start

Voraussetzung: `apps/server` (Port 3000) und `apps/web` (Port 5183) laufen
bereits (`npm run dev` in beiden), gegen eine Dev-Datenbank mit dem üblichen
Seed (`db/seed.ts` -- Personal Manuel/Christian/Andrea, Räume Festzelt/
Biergarten, Stationen Küche/Pizza-Ofen/Theke).

```
cd apps/web
npm run stress
```

Öffnet dann die Steuerseite: **http://localhost:4477**

Optional als Umgebungsvariablen (nur beim Start, danach nur noch über die
Steuerseite):

- `STRESS_BASE_URL` -- Zielsystem, Default `http://localhost:5183`
- `STRESS_CONTROL_PORT` -- Port der Steuerseite, Default `4477`
- `STRESS_WAITERS` / `STRESS_STATIONS` -- Start-Fensterzahl statt der Defaults (6 Kellner, 1 Station)
- `STRESS_SCREEN_W` -- Bildschirmbreite für das Kachel-Raster der Fenster, Default `1920`

`Strg+C` im Terminal beendet alle Fenster sauber (jedes läuft seinen
aktuellen Schritt zu Ende, statt mitten in einer Bestellung hart zu
verschwinden).

## Steuerseite

- **Kellner-/Ausgabestelle-Fenster**: Zielzahl gleichzeitig laufender
  Fenster je Rolle. Rauf-/Runterregeln startet/schließt Fenster live, ohne
  den ganzen Lauf neu zu starten.
- **Denkpause min/max**: Wartezeit zwischen zwei Aktionen eines
  Kellner-Fensters -- kleiner = aggressiver.
- **Artikel pro Bestellung min/max**, **Kassier-Wahrscheinlichkeit**: wie
  groß/häufig eine einzelne Bestellung ausfällt und wie oft ein Kellner nach
  dem Bestellen auch gleich den ganzen offenen Betrag kassiert.
- **Netzwerkprofil**: `Normal`, `Langsam` (CDP-Drosselung, 400ms Latenz)
  oder `Instabil` (zufällige, mehrsekündige WLAN-Aussetzer pro
  Bestellversuch -- testet gezielt die Outbox, dasselbe Prinzip wie
  `e2e/offline-scenarios.spec.ts`).
- **Pause**: hält alle Fenster an, ohne sie zu schließen -- zum kurzen
  Zuschauen/Screenshotten.
- Tabelle unten: Live-Status jedes Fensters (Rolle, aktueller Schritt,
  gesendete/fehlgeschlagene Bestellungen, Kassiervorgänge, abgeschlossene
  Stationspositionen).

## Aufbau

- `config.ts` -- geteilte, live änderbare Zielkonfiguration.
- `stats.ts` -- Live-Zustand aller laufenden Fenster (für die Steuerseite).
- `lib.ts` -- kleine Zufalls-/Timing-Helfer.
- `actorWaiter.ts` / `actorStation.ts` -- die eigentlichen Aktionsschleifen
  pro Fenster-Rolle, wiederverwenden dieselben UI-Selektoren wie die
  bestehenden Playwright-e2e-Specs (`e2e/*.spec.ts`).
- `controlServer.ts` / `control.html` -- winziger, abhängigkeitsfreier
  HTTP-Server (nur `node:http`) für die Steuerseite, pollt/patcht
  `config.ts`/`stats.ts`.
- `run.ts` -- Orchestrator: gleicht einmal pro Sekunde die tatsächlich
  laufenden Browserfenster gegen die Zielkonfiguration ab (`reconcile()`),
  startet neue Chromium-Prozesse mit `--window-position`/`--window-size`
  für ein Kachel-Raster auf dem Bildschirm.

Bewusst ein eigener Chromium-**Prozess** pro Fenster (nicht nur ein neuer
`BrowserContext` im selben Prozess) -- nur so lässt sich die Fensterposition
gezielt setzen und jedes Fenster ist wirklich unabhängig sichtbar.

## Bekannte Grenzen

- Praktikabel bis etwa 20-30 sichtbare Fenster (CPU/RAM pro Chromium-Prozess);
  für mehr eignet sich das oben erwähnte headless Werkzeug besser.
- Kein automatisches Nachfüllen bei leerem Bestand (`stock = 0`) -- Kellner
  überspringen ausverkaufte Artikel einfach, was bei sehr langen Läufen und
  begrenzten Artikeln (z. B. Pommes, Semmel) irgendwann zu weniger
  Auswahl führen kann. Für einen reinen Belastungstest kein Problem, für eine
  lange Demo ggf. zwischendurch den Bestand in der Verwaltung wieder auffüllen.
- Kein eigenständiges Test-Fixture -- läuft gegen die echte, gemeinsam
  genutzte Dev-Datenbank wie die e2e-Suite auch. Nicht gegen eine
  Produktiv-/Fest-Datenbank laufen lassen.
