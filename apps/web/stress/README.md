# Sichtbarer Multi-Browser-Stresstest

Beantwortet den hands-on-Wunsch: "wäre es auch denkbar einen echten live
stresstest aufzusetzen? mehrere Browserinstanzen bei denen man sehen kann was
abgeht und auch eingestellt werden kann, wie gestresst wird?" und die
Erweiterung "mir gehts bei dem test auch darum die responsiveness und das
verhalten bei instabilen verbindungen zu sehen. Die Ausgabeansichten sollen
auch getestet werden. und dann sämtliche ausfallszenarien durchspielen, die
es nur geben kann."

Jedes "Fenster" ist ein echter, sichtbarer Chromium-Prozess, der als Kellner
oder Ausgabestelle im laufenden Dev-Stack unterwegs ist -- Kellner bestellen
zufällige Artikel an zufälligen Tischen und kassieren gelegentlich,
Stations-Fenster räumen ihre Ansicht laufend ab. Eine Steuerseite im Browser
regelt live, wie viele Fenster laufen, wie schnell bestellt wird, wie das
Netzwerk sich verhält und welche Ausfallszenarien gerade aktiv sind.

Für rohen Durchsatz/die tatsächliche Server-Belastungsgrenze (Hunderte
virtuelle Kunden ohne Fenster) ist das hier bewusst NICHT gedacht -- dafür
eignet sich eher ein headless HTTP-Lasttest (k6/Artillery) direkt gegen die
API. Dieses Werkzeug zeigt, wie sich die App unter einer realistischen
Vereinsfest-Last (10-40 gleichzeitige Geräte) tatsächlich anfühlt und
verhält, inkl. Outbox/SSE/Bezahl-Flow -- Responsiveness und Ausfallverhalten
zum Zusehen, nicht nur als Zahl in einem Report.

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
- `STRESS_API_BASE` -- Server-API, Default `http://localhost:3000` (für die einmalige Stationsliste, siehe unten)
- `STRESS_CONTROL_PORT` -- Port der Steuerseite, Default `4477`
- `STRESS_WAITERS` / `STRESS_STATIONS` -- Start-Fensterzahl statt der Defaults (6 Kellner, 1 Supervision-Fenster)
- `STRESS_REAL_STATIONS` -- `0`, um beim Start keine echten Ausgabestellen-Fenster zu öffnen (Default an)
- `STRESS_SCREEN_W` -- Bildschirmbreite für das Kachel-Raster der Fenster, Default `1920`
- `STRESS_VIEWPORT_W` / `STRESS_VIEWPORT_H` -- Viewport-Größe je Fenster, Default `390`×`760` (telefonartig hochkant, siehe "Bekannte Grenzen")

`Strg+C` im Terminal beendet alle Fenster sauber (jedes läuft seinen
aktuellen Schritt zu Ende, statt mitten in einer Bestellung hart zu
verschwinden).

## Steuerseite

### Fenster

- **Kellner-Fenster**: bestellen zufällige Artikel an zufälligen Tischen, kassieren mit einstellbarer Wahrscheinlichkeit.
- **Supervision-Fenster**: räumen die kombinierte "Alle Stationen"-Ansicht ab.
- **Eigenes Fenster je echter Ausgabestelle**: öffnet zusätzlich EIN dediziertes
  Fenster PRO tatsächlicher Station (Küche/Pizza-Ofen/Theke/...), einmalig
  beim Start über `GET /stations` ermittelt -- testet die echten
  Einzelansichten (z. B. das 30s-Freigabefenster der Küche, printTiming
  'eingang' vs. 'fertigstellung') statt nur die aggregierte Supervision.

### Responsiveness

Die rechte Spalte zeigt neben den Zählern auch **Ø Kassier-Zeit** und **Ø
Abschluss-Zeit** -- echte, gemessene Antwortzeiten (Klick bis Server-Antwort
verarbeitet), kein Attrappen-Wert. Bestellungen selbst laufen über die
Outbox (lokal-first, siehe `docs/architecture.md`) und liefern deshalb keine
aussagekräftige "Serverantwortzeit" -- Kassieren (`payTable`) und "Bon
abschließen" (`print-batch`) sind dagegen direkte, synchrone Aufrufe und
damit die ehrlichsten Signale, ob der Server unter Last noch flott
antwortet. Ein sichtbarer Anstieg dieser Werte unter steigender Fensterzahl
ist das eigentliche "wird es langsam?"-Signal.

### Ausfallszenarien

Jedes Szenario ist unabhängig regelbar (Wahrscheinlichkeit pro Runde bzw. pro
Request), tritt also unregelmäßig über die laufenden Fenster verteilt auf --
genau wie im echten Betrieb, nur häufiger provoziert. Ausgelöste Ereignisse
erscheinen live in der Fenster-Tabelle (⚡-Zeile je Fenster).

- **Komplettausfall**: `context.setOffline()` für eine zufällige Dauer --
  der Klassiker (WLAN weg). Testet die Outbox.
- **Nur SSE**: blockt gezielt `**/events`, HTTP bleibt an -- der real
  gemeldete iPhone-Fall (2026-08-06: "navigator.onLine bleibt fälschlich
  online"). Testet den "Verbindung instabil"-Banner und den Reconnect.
- **Abbruch exakt beim Senden/Kassieren**: Verbindung geht in dem Moment weg,
  in dem der Request eigentlich rausgehen würde -- enger als der
  Komplettausfall oben (der greift zwischen zwei Aktionen, nicht mitten in
  einer).
- **Künstlicher Serverfehler (500)**: ohne echten Serverausfall antwortet
  ein zufälliger Anteil der Bestell-/Zahl-Requests mit 500 -- testet
  Fehleranzeige (`friendlyError`) und Outbox-Retry, unabhängig vom eigenen
  Netzwerkzustand.
- **Reload mitten im Warenkorb**: lädt die Seite neu, nachdem Artikel im
  Warenkorb liegen, aber vor dem Absenden -- testet die
  IndexedDB-Entwurfspersistenz wiederholt statt nur einmalig (wie in
  `e2e/sse-and-resilience.spec.ts`).
- **Tisch-Hotspot**: Kellner verteilen sich NICHT über alle Tische, sondern
  zielen bewusst auf dieselben 2-3 -- provoziert echte Nebenläufigkeit
  (gleichzeitiges Bestellen/Kassieren am selben Tisch).
- **Ausverkaufs-Wettlauf**: Kellner bevorzugen Artikel mit knappem Bestand
  (`isLowStock`) -- provoziert Wettläufe um den letzten Bestand.

**Bewusst nicht enthalten: ein echter Server-/DB-Totalausfall.** Der lässt
sich von einem Browser-Fenster aus nicht sauber auslösen (der
`apps/server`-Prozess läuft außerhalb dieses Werkzeugs), und ein
automatisiertes Kill/Restart eines geteilten Dev-Prozesses im Hintergrund
wäre riskant. Stattdessen: während der Stresstest läuft, `apps/server`
bewusst selbst stoppen und wieder starten -- alle Fenster fallen dann
gleichzeitig in denselben Verbindungsabbruch-Zustand und erholen sich beim
Neustart von selbst. Das ist aussagekräftiger als jede Simulation davon und
der eigentliche "was passiert wirklich beim Totalausfall"-Test.

### Pause

Hält alle Fenster an, ohne sie zu schließen -- zum kurzen
Zuschauen/Screenshotten, ohne den Lauf neu starten zu müssen.

## Fehler analysieren

Jeder Lauf schreibt sein eigenes, persistentes Protokoll nach
`stress/logs/stress-<Startzeit>.jsonl` (ein JSON-Objekt pro Zeile, lokal,
nicht eingecheckt) -- die Steuerseite zeigt nur den JEWEILS LETZTEN
Fehler/das letzte Ausfallereignis je Fenster, das Protokoll dagegen den
ganzen Lauf. Erfasst wird:

- **`pageerror`** -- unbehandelte Fehler IM Browser (echte PROSIT-Bugs, kein
  Chaos-Nebeneffekt -- das wertvollste Signal hier).
- **`console`** -- Console-Fehler/-Warnungen der App.
- **`server_error`** -- jede HTTP-5xx-Antwort (kann absichtlich injizierte
  Chaos-500er enthalten, siehe `chaos`-Einträge zum zeitlichen Abgleich).
- **`client_error`** -- jede HTTP-4xx-Antwort, mit URL/Methode (nicht nur als
  Zahl wie zuvor in der Console) -- meist erwartetes Verhalten (z. B. 409 =
  Ausverkauft-Konflikt beim Bestellen), aber jetzt nachschaubar statt blind.
- **`requestfailed`** -- fehlgeschlagene Netzwerk-Requests (bei aktivem
  Verbindungsabbruch-Chaos erwartet).
- **`actor_error`** -- Fehler in der Playwright-Aktionsschleife selbst (z. B.
  ein Timeout beim Klicken -- kann ein Werkzeug-Problem sein, siehe das
  Viewport-Beispiel unten, oder ein echtes UI-Problem).
- **`chaos`** -- jedes ausgelöste Ausfallszenario, zum Abgleich mit den
  obigen Einträgen.

Aggregierte Übersicht statt roher Zeilen:

```
npm run stress:analyze              # zuletzt geschriebener Lauf
npm run stress:analyze -- stress/logs/stress-2026-08-09_18-30-00.jsonl
```

Gruppiert gleichartige Ereignisse und zeigt Häufigkeiten. Für eine gezielte
Nachfrage bleibt die Rohdatei jederzeit per Grep/Read einsehbar -- z. B. "wie
sah der erste `pageerror` aus" oder "was geschah bei Fenster 7 kurz vor dem
Fehler". Genau dafür gedacht, das Werkzeug (oder wer sonst die Datei liest)
danach fragen zu können, statt Fehler nur live auf der Steuerseite
vorbeiziehen zu sehen.

## Aufbau

- `config.ts` -- geteilte, live änderbare Zielkonfiguration (inkl. `chaos`-Bündel).
- `stats.ts` -- Live-Zustand aller laufenden Fenster (Zähler + Latenzen als exponentiell geglätteter Mittelwert, dasselbe Prinzip wie `products.avg_prep_seconds`).
- `chaos.ts` -- die einzelnen Ausfallszenarien, jedes eine kleine, unabhängige Funktion.
- `logger.ts` / `analyze.ts` -- persistentes JSONL-Protokoll je Lauf + aggregierte Auswertung (siehe "Fehler analysieren" oben).
- `lib.ts` -- kleine Zufalls-/Timing-Helfer.
- `actorWaiter.ts` / `actorStation.ts` -- die eigentlichen Aktionsschleifen
  pro Fenster-Rolle, wiederverwenden dieselben UI-Selektoren wie die
  bestehenden Playwright-e2e-Specs (`e2e/*.spec.ts`). `actorStation.ts`
  nimmt ein `StationTarget` entgegen (`supervision` oder eine echte Station).
- `controlServer.ts` / `control.html` -- winziger, abhängigkeitsfreier
  HTTP-Server (nur `node:http`) für die Steuerseite, pollt/patcht
  `config.ts`/`stats.ts`.
- `run.ts` -- Orchestrator: gleicht einmal pro Sekunde die tatsächlich
  laufenden Browserfenster gegen die Zielkonfiguration ab (`reconcile()`),
  ermittelt beim Start einmalig die echten Stationen (`GET /stations`),
  startet neue Chromium-Prozesse mit `--window-position`/`--window-size`
  für ein Kachel-Raster auf dem Bildschirm.

Bewusst ein eigener Chromium-**Prozess** pro Fenster (nicht nur ein neuer
`BrowserContext` im selben Prozess) -- nur so lässt sich die Fensterposition
gezielt setzen und jedes Fenster ist wirklich unabhängig sichtbar.

## Bekannte Grenzen

- Praktikabel bis etwa 20-30 sichtbare Fenster (CPU/RAM pro Chromium-Prozess);
  für mehr eignet sich das oben erwähnte headless Werkzeug besser.
- Kein automatisches Nachfüllen bei leerem Bestand (`stock = 0`) -- Kellner
  überspringen ausverkaufte Artikel einfach. Für einen reinen Belastungstest
  kein Problem, für eine lange Demo ggf. zwischendurch den Bestand in der
  Verwaltung wieder auffüllen (der Ausverkaufs-Wettlauf-Modus zehrt den
  Bestand naturgemäß schneller auf).
- Kein eigenständiges Test-Fixture -- läuft gegen die echte, gemeinsam
  genutzte Dev-Datenbank wie die e2e-Suite auch. Nicht gegen eine
  Produktiv-/Fest-Datenbank laufen lassen.
- "Bestellt"/"Fehler" bei Kellner-Fenstern zählt Sendeversuche (Outbox-
  Prinzip), nicht serverseitig bestätigte Buchungen -- bei aktivem
  Serverfehler-Chaos steigt "Bestellt" also weiter, obwohl ein Teil davon
  serverseitig zunächst scheitert und über die Outbox nachgeliefert wird.
  Bei Kassieren/Abschließen (direkte, synchrone Aufrufe) stimmt die Zahl
  dagegen mit dem tatsächlichen Ergebnis überein.
