# Lasttest

Simuliert ein volles Zelt: virtuelle Bedienungen bestellen und kassieren, virtuelle
Stationsbildschirme zeigen an und melden fertig, jedes Gerät mit seinem eigenen, wahlweise
schlechten WLAN. Eine Steuerseite zeigt live, was passiert, und lässt sich während des Laufs
verstellen. Am Ende gleicht der Generator mit dem Server ab und schreibt einen Bericht.

Die virtuellen Geräte verhalten sich wie die App, nicht wie ein reiner Lastgenerator. Das ist
der Punkt: Die Last im Zelt kommt weniger von den Bestellungen als von dem, was jede Bestellung
auslöst. Der Server meldet `orders` und `menu` an **alle** Geräte, und jedes lädt seine Ansicht
neu (Tischübersicht, Speisekarte, Stationsliste). Nachgebildet sind außerdem die Outbox mit
Wiederholung, der 25-Sekunden-Abruf als Rückfall, das Neuverbinden des Live-Kanals und das
Kassieren mit Zahlungs-ID.

Für das sichtbare Verhalten echter Browserfenster gibt es zusätzlich `apps/web/stress`.

## Schnellstart

Auf einem Rechner mit Node 20 oder neuer, der den Server erreicht:

```bash
git clone https://github.com/moechr/PROSITv2.git && cd PROSITv2/apps/server && npm ci
npm run lasttest -- --api http://192.168.178.50:3000 --ja-testdaten
```

Die Konsole nennt die Adressen der Steuerseite, z. B. `http://192.168.178.80:4488`. Sie lässt
sich von jedem Gerät im selben Netz öffnen, auch vom Handy. `Strg+C` oder „Lauf beenden" lässt
die Outboxen leerlaufen, gleicht ab und schreibt den Bericht nach `load/ergebnisse/`.

**Der Lasttest schreibt echte Bestellungen und Zahlungen** und legt Personen „Lasttest 01" bis
„Lasttest NN" an. Nur gegen eine Testinstallation laufen lassen, oder danach in der Verwaltung
unter Sicherung „Nächstes Fest" anlegen. Gegen einen fremden Rechner startet er deshalb nur mit
`--ja-testdaten`.

Zum Einrichten meldet er sich als Verwaltung an: als erste Verwaltungsperson ohne PIN, oder mit
`--admin Name` und der PIN in der Umgebungsvariable `LAST_ADMIN_PIN`.

## Optionen

| Option | Bedeutung | Vorgabe |
| --- | --- | --- |
| `--api URL` | Server, direkt (`http://host:3000`) oder hinter Caddy (`https://fest.example/api`) | `http://localhost:3000` |
| `--admin NAME` | Verwaltungsperson zum Einrichten | erste ohne PIN |
| `--bedienungen N` | virtuelle Bedienungen, bis 100 | 30 |
| `--profil NAME` | `normal`, `spitze`, `ueberlast` | `normal` |
| `--pause SEK` | mittlere Pause zwischen zwei Aktionen einer Bedienung, statt laut Profil | – |
| `--wlan NAME` | `stabil`, `wackelig`, `schlecht`: WLAN der gestörten Bedienungen | `wackelig` |
| `--wlan-anteil 0..1` | Anteil gestörter Bedienungen; der Rest hat stabiles WLAN | 0.5 |
| `--wlan-stationen NAME` | WLAN der Stationen | `stabil` |
| `--dauer MIN` | nach so vielen Minuten selbst beenden | bis „Beenden" |
| `--port N` | Steuerseite; `0` = keine | 4488 |
| `--notiz TEXT` | kommt in den Bericht | – |
| `--unsicher` | selbstsigniertes Zertifikat akzeptieren (`tls internal`) | – |

Alles außer `--api`, `--admin` und `--port` lässt sich auf der Steuerseite im Lauf ändern.

### Lastprofile

Eine Bedienung macht nach einer zufälligen Pause (im Mittel `pauseSek`) die nächste Aktion:
meist eine Bestellung mit 1 bis 4 Positionen, in einem Viertel der Fälle Kassieren eines ihrer
Tische. Bei 30 Bedienungen ergibt das ungefähr:

| Profil | Pause | Bestellungen/min | Zahlungen/min | Gedacht für |
| --- | ---: | ---: | ---: | --- |
| `normal` | 60 s | ~22 | ~7 | ein gut besuchter Abend |
| `spitze` | 12 s | ~110 | ~35 | Stoßzeit mit Reserve |
| `ueberlast` | 4 s | ~340 | ~110 | die Grenze finden |

Die Positionen landen an den Stationen, die sie nach 10 bis 180 Sekunden fertig melden.

### WLAN-Profile

| Profil | Latenz je Richtung | Anfrage verloren | Antwort verloren | Funkloch | Live-Kanal hängt |
| --- | --- | ---: | ---: | --- | --- |
| `stabil` | 1–8 ms | – | – | – | – |
| `wackelig` | 20–150 ms | 1 % | 1 % | alle ~10 min, 3–20 s | alle ~15 min, 10–40 s |
| `schlecht` | 50–600 ms | 5 % | 3 % | alle ~3 min, 5–60 s | alle ~5 min, 10–60 s |

„Antwort verloren" heißt: Der Server hat gebucht, das Gerät erfährt es nicht und wiederholt. Genau
dafür sind Bestellung und Zahlung idempotent, und der Abgleich am Ende prüft, dass nichts doppelt
gebucht ist.

## Steuerseite

- **Kacheln:** bestätigte Bestellungen pro Minute, wie viele in Outboxen stecken, wie viele Geräte
  gerade offline sind, p95 für das Senden einer Bestellung und bis zur Anzeige an der Station,
  dazu als Referenz `/health` ohne jede Störung. Steigt die Referenz, ist der Server ausgelastet,
  nicht das WLAN.
- **Einstellungen:** Zahl der Bedienungen, Lastprofil, Pause, WLAN-Qualität und -Anteil, WLAN der
  Stationen. Gilt sofort; abgezogene Bedienungen schicken ihre Outbox noch leer.
- **Pause:** keine neuen Bestellungen, alles andere läuft weiter.
- **Funkloch für alle:** alle Geräte gleichzeitig weg, wie ein ausgefallener Access Point.
- **Tabellen:** letzte Minute, jedes Gerät mit Zustand und letztem Fehler, echte Geräte im
  Messmodus, Summen seit Beginn, Verlauf aller Änderungen.

Die Seite hat keine Anmeldung: Wer im selben Netz ist, kann die Last verstellen. Im Fest-WLAN mit
Gästen deshalb `--port 0`.

## Echte Geräte messen

Jedes Gerät mit der App kann seine eigenen Antwortzeiten melden. Dazu die App einmal mit
`?messen=1` an der Adresse öffnen, z. B. `https://fest.example/?messen=1`. Der Schalter bleibt im
Gerät gespeichert; `?messen=0` schaltet ihn ab. Das Gerät schickt alle 30 Sekunden:

- jede Anfrage mit Pfad, Status und Dauer aus Sicht des Geräts, also mit dem echten WLAN,
- auf Stationen zusätzlich, wie lange eine neue Bestellung bis auf den Bildschirm gebraucht hat
  (ohne das gewollte Änderungsfenster der Station).

Die Steuerseite zeigt das unter „Echte Geräte", und es kommt in den Bericht. Ohne Generator:
`GET /api/messwerte/auswertung` mit Verwaltungs-Token. Die Werte liegen nur im Speicher des
Servers; ein Neustart leert sie. In der öffentlichen Vorführung ist der Messmodus gesperrt.

## Auf echter Hardware

**Aufbau:**

1. **Generator auf einem eigenen Laptop**, nicht auf dem Server, sonst misst man den Generator mit.
   Am Kabel misst er den Server, im WLAN zusätzlich das WLAN.
2. **Auf dem Server mitschreiben**, in einem zweiten Terminal:

   ```bash
   docker stats --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"
   ```

   ```bash
   vmstat 5
   ```

3. **Echte Geräte dazu:** drei bis fünf Handys mit `?messen=1`, im Zelt verteilt, eins am Rand.
   Dazu eine Kiosk-Station im Messmodus.
4. **Szenarien** wie in `docs/konzept-cluster.md`, Abschnitt 9: erst eine Stunde `normal`, dann
   15 Minuten `spitze`, dann `ueberlast`, bis die Kacheln rot werden. Für den Ausfalltest den
   Server oder den Access Point mitten in `spitze` vom Strom nehmen.

**WLAN wirklich stören:** Die Störungen des Generators unterscheiden die Geräte voneinander. Für
echte Paketverluste auf der Leitung eignet sich `tc netem` auf einem Linux-Laptop als Generator.
Es wirkt auf alles, was dieser Laptop sendet:

```bash
sudo tc qdisc add dev wlan0 root netem delay 80ms 40ms loss 3%
```

```bash
sudo tc qdisc del dev wlan0 root
```

Ein Funkloch für alle lässt sich echt erzeugen, indem man den Access Point 30 Sekunden ausschaltet.

**Was sich so nicht nachstellen lässt:** Alle virtuellen Geräte teilen sich die eine Funkkarte des
Laptops. Für den Access Point ist das **ein** Gerät, nicht dreißig. Wie er sich mit dreißig
Handys verhält, die um Sendezeit konkurrieren, zeigen nur echte Geräte: alte Handys und Tablets
mit der App, oder `apps/web/stress` auf zwei, drei Laptops im WLAN.

## Bericht und Abgleich

Der Bericht (`load/ergebnisse/lasttest-<Zeit>.md` plus Rohdaten als `.json`) enthält den Verlauf
aller Änderungen, alle Zähler, die Antwortzeiten je Anfrage mit p50/p95/p99/max und Größe sowie
die echten Geräte. Am Ende fragt der Generator den Server nach jeder verfolgten Position und prüft:

| Prüfung | Soll |
| --- | ---: |
| Bestätigt gebucht, beim Server nicht da | 0 |
| Am Ende noch in einer Outbox | 0 |
| Gebucht, aber nie an der Station angezeigt | 0 |
| Mehr bezahlt als kassiert (Doppelbuchung) | 0 |
| Kassieren bestätigt, beim Server nicht bezahlt | 0 |

Aussagekräftige Läufe nach `docs/lasttest/` übernehmen und Hardware, Netz und Softwarestand von
Hand ergänzen.

## Was die ersten Läufe gefunden haben (2026-10-29)

Auf dem Entwicklungsrechner (Generator, Server und Datenbank auf einer Maschine), 30 Bedienungen,
`spitze`, halb `wackelig`:

1. **Der Server stand nach zwei Minuten still.** `POST /orders` und das Kassieren holten sich nach
   dem Commit eine zweite Datenbankverbindung, während sie die erste noch hielten. Zehn
   gleichzeitige Bestellungen hielten alle zehn Verbindungen und warteten je auf eine elfte.
   `/health` antwortete weiter, alles andere nicht mehr. **Behoben**, dazu eine Wartefrist von
   10 s am Pool.
2. **Deadlocks beim Bestellen,** mehrmals pro Minute: Zwei Bestellungen mit denselben Produkten in
   anderer Reihenfolge sperrten den Bestand über Kreuz. **Behoben** durch Sperren in fester
   Reihenfolge.
3. **Die Neuladerei aller Geräte war der Engpass.** In drei Minuten 8.700 Abrufe der
   Tischübersicht und 6.500 der Speisekarte, aber nur 235 Bestellungen. **Entschärft:**
   Speisekarte, Tischübersicht und Stationsliste werden einmal gerechnet und mit allen Geräten
   geteilt, bis das nächste Ereignis kommt (`src/events/geteilteAntwort.ts`). Das
   `menu`-Ereignis kommt nur noch, wenn sich ein gezählter Bestand ändert. Die Bestellung
   sperrt den Bestand erst nach der Wartezeit-Schätzung.

   Vorher und nachher, gleicher Aufbau, frische Datenbank, je drei Minuten `spitze`:

   | Messgröße | vorher | nachher |
   | --- | ---: | ---: |
   | Bestellungen bestätigt | 299 | 328 |
   | Bestellung senden, p50 / p95 | 3,2 s / 14,3 s | 0,21 s / 1,9 s |
   | Bestellung → Station, p50 / p95 | 5,2 s / 74 s | 0,38 s / 4,0 s |
   | `GET /menu`: Abrufe / Zeitüberschreitungen | 5.520 / 2.772 | 446 / 1 |
   | `GET /tables/overview`: Zeitüberschreitungen | 881 | 67 |
   | Stationsliste: Zeitüberschreitungen | 384 | 0 |
   | Zahlungen ohne Gewissheit aufgegeben | 13 | 0 |
   | `/health` ohne Störung, p95 | 404 ms | 91 ms |

   Was bleibt: Die Tischübersicht wird weiter von allen Bedienungen nach jeder Bestellung
   geladen (14.000 Abrufe in drei Minuten), kostet aber jetzt nur noch eine Datenbankrunde je
   Ereignis. Die Wartezeit-Schätzung liest alle fertigen Positionen des Abends und wird mit der
   Zeit langsamer; geteilt fällt das kaum noch ins Gewicht, im Langlauf (L7) beobachten.
