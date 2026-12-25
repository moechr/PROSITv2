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

Nicht gegen den e2e-Server (`prosit_e2e`) laufen lassen: Die offenen Bestellungen bleiben liegen und
verstopfen die Ausgabestellen-Specs. Ist es doch passiert, bricht der nächste e2e-Lauf mit einem Hinweis
ab, und `npm run e2e:frisch` setzt die Datenbank neu auf (siehe Technik-Handbuch).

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
| `--fahrplan DATEI` | wechselnde Last nach Plan, siehe unten | – |
| `--drucker ART` | `gemischt`, `netz`, `agent`, `aus`: virtuelle Drucker an Stationen mit Bon; echte Drucker sind in jeder Art abgeklemmt | `gemischt` |
| `--drucker-host ADRESSE` | Adresse dieses Rechners, wie der Server sie erreicht (für Netzwerkdrucker) | erste eigene IPv4 |
| `--telemetrie an\|aus` | Schalter „Messung im Betrieb" für den Lauf umstellen, danach zurück | wie eingestellt |
| `--telemetrie-takt N` | Geräte melden N-fach so oft wie im Betrieb | 1 |
| `--port N` | Steuerseite; `0` = keine | 4488 |
| `--notiz TEXT` | kommt in den Bericht | – |
| `--unsicher` | selbstsigniertes Zertifikat akzeptieren (`tls internal`) | – |

Alles außer `--api`, `--admin`, `--drucker` und `--port` lässt sich auf der Steuerseite im Lauf ändern.

### Fahrplan

Für lange Läufe mit wechselnder Last, ohne dass jemand an der Steuerseite sitzen muss. Eine
JSON-Datei mit Schritten; jeder nennt einen Zeitpunkt in Minuten ab Start, eine Notiz für den
Verlauf, Einstellungen wie auf der Steuerseite und optional eine Aktion (`pause`, `weiter`,
`funkloch`, `drucker-aus`, `beenden`, die beiden mit `sek` als Dauer). Beispiel:
[`fahrplan-festabend.json`](fahrplan-festabend.json), ein Festabend in einer Stunde mit
Stoßzeit, Überlast, Funkloch, Druckerausfall, Pausen und Ansturm.

```bash
npm run lasttest -- --api http://192.168.178.50:3000 --ja-testdaten --bedienungen 10 --fahrplan load/fahrplan-festabend.json
```

Der Bericht enthält dann einen Verlauf je Minute, an dem man sieht, bei welcher Last es kippt.

### Drucker

An jeder Station mit Bon-Modus hängt ein virtueller Drucker, abwechselnd auf beiden Wegen, die
es im Zelt gibt:

- **Netzwerkdrucker:** Der Server schickt die Bon-Bytes per TCP an den Generator, wie an Port
  9100 eines echten Bondruckers. Der Server muss den Generator dafür erreichen können
  (`--drucker-host`, Firewall).
- **Druck-Agent:** Der Generator koppelt sich per Kopplungscode, holt per Long-Poll ab und
  quittiert jeden Bon, wie `apps/print-agent`.

Die Stationen schließen dann über „Bon abschließen" ab, wie die echte Stationsansicht. Gemessen
wird die Zeit von der Fertigmeldung bis zum Bon. „Alle Drucker aus" (Steuerseite oder Fahrplan)
trennt jede Verbindung bzw. stoppt das Abholen, wie ein Stromausfall an der Ausgabe; der Server
muss die Bons danach nachliefern. Am Ende vergleicht der Abgleich erwartete und gedruckte Bons und
fragt den Server nach wartenden und verfallenen.

Der Lauf ordnet den Stationen dafür eigene Drucker zu und stellt die bisherige Zuordnung am Ende
wieder her; die angelegten Drucker und Agenten löscht er. Bricht der Generator hart ab, bleiben
sie stehen und müssen in der Verwaltung von Hand entfernt werden.

**Echte Drucker bleiben in jeder Druckerart draußen, auch mit `--drucker aus`** (`druckerSchutz.ts`).
Am 2026-12-19 hieß `aus` nur „keine virtuellen Drucker" -- die Ausgabestellen behielten ihre echten
Drucker, und die Test-Bons kamen in Küche und Theke heraus (109 davon steckten danach in der
CUPS-Warteschlange eines Knotens). Jetzt löst der Lauf vor dem Start jede echte Zuordnung, auch die des
POS-Kassendruckers (`posKassePrintInstanceId`), prüft nach dem Einrichten, dass nur noch eigene
Drucker zugeordnet sind (sonst Abbruch vor der ersten Bestellung), und stellt am Ende den alten Stand
wieder her. Das Protokoll nennt, was abgeklemmt und was zurückgestellt wurde. Bricht der Generator
hart ab, fehlen die Zuordnungen danach -- sicher, weil dann nichts gedruckt wird, aber vor dem Fest in
Verwaltung → Drucker („Ausgabestellen ohne Drucker") wieder setzen.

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
   Dazu eine Kiosk-Station im Messmodus. Android-Handys am USB-Kabel bedient
   `apps/web/stress/android.ts` von selbst (echte Oberfläche, Funkloch per adb), siehe
   `docs/lasttest/plan-2026-12-cluster.md`. Mitschreiben auf den Knoten:
   `infra/lasttest-mitschreiben.sh`.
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
| Bon verloren (abgeschlossen, nie gedruckt, nicht mehr in der Warteschlange) | 0 |
| Bon zu viel oder doppelt gedruckt | 0 |
| Bon am Ende noch in der Warteschlange / verfallen | 0 |
| Tische, die der Abgleich nicht lesen konnte | 0 |

Ist der Server am Ende nicht erreichbar, entsteht der Bericht trotzdem; die letzte Zeile sagt
dann, dass die übrigen Prüfungen nicht aussagekräftig sind.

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

## Was die Langläufe gefunden haben (2026-10-29)

Zwei Läufe à 60 Minuten mit `fahrplan-festabend.json` (10 bis 40 Bedienungen, Funkloch,
Überlast, Druckerausfall, Pause und Ansturm), virtuellen Druckern (zwei Netzwerkdrucker, ein
Agent) und zwei Ausfällen von außen: Server hart beendet und neu gestartet bei Minute 30,
Datenbank abgestürzt (`pg_ctl -m immediate`) für 20 s bei Minute 43. Alles auf dem
Entwicklungsrechner.

1. **Der Server starb mit der Datenbank und kam nicht wieder.** Bricht eine Datenbankverbindung
   weg, meldet `pg` das als `error`-Ereignis; ohne Zuhörer beendet Node den ganzen Prozess. Im
   ersten Lauf an einer ruhenden Verbindung im Pool, im zweiten an einer, die eine Anfrage
   gerade zwischen zwei Abfragen ihrer Transaktion hielt. Danach 17 Minuten lang keine einzige
   Bestellung, 2.186 in den Outboxen. **Behoben** (`src/db.ts`): Zuhörer am Pool und an jeder
   Verbindung. Ein Prozesswächter (systemd `Restart=always`) gehört trotzdem dazu.
2. **Die Drucker-Weckleitung blieb nach einem Datenbankausfall tot.** Die LISTEN-Verbindung
   versuchte genau einmal, sich neu zu verbinden. Bons kamen dann nur noch über den 15-s-Takt
   und das 25-s-Long-Poll. **Behoben** (`src/printing/jobSignal.ts`): Sie versucht es weiter,
   bis es klappt.
3. **Deadlocks zwischen Abschließen und Bestellen** (87 im ersten, 68 im zweiten Lauf), sichtbar
   als 500 bei `print-batch` und `POST /orders`. Das Abschließen schreibt die Zubereitungszeit
   am Produkt fort und sperrte die Produkte in Abschlussreihenfolge. Nachdem die Reihenfolge
   vereinheitlicht war, blieb eine zweite Ursache: Jede neue Bestellzeile hält über ihren
   Fremdschlüssel eine `key share`-Sperre auf ihr Produkt, in Tipp-Reihenfolge, und `for update`
   wartet darauf. **Behoben:** Alle Vorabsperren auf Produkte nehmen `for no key update`, in
   fester Reihenfolge und nur bei gezähltem Bestand.
4. **Unter Dauerfeuer liefen die geteilten Antworten wieder parallel.** Kamen Ereignisse
   schneller, als eine Berechnung dauerte, startete jeder Abruf nach einem Ereignis eine neue.
   **Behoben:** Je Antwort läuft höchstens eine Berechnung, eine weitere wartet und bedient alle.
5. **Zwei Zahlungen am selben Tisch sperrten über Kreuz** (gefunden im Kontrolllauf, ein
   Deadlock direkt nach dem Server-Neustart, als die Outboxen gleichzeitig nachlieferten). Das
   Kassieren sperrte die Positionen in Auswahlreihenfolge. **Behoben:** Kassieren und Abschließen
   sperren die Positionen vorab nach ID sortiert.

**Kontrolllauf** (derselbe Fahrplan, dieselben Ausfälle, mit den Fixes 1–4): Der Server
überlebte Neustart und Datenbankabsturz. Acht Verbindungen rissen mitten in Anfragen ab und
wurden nur protokolliert. Der Abgleich war sauber: 12.622 Positionen, nichts verloren, nichts doppelt
kassiert, keine Zahlung fehlt, alle 10.054 erwarteten Bons gedruckt. Fehler 500 gab es nur in den
20 s ohne Datenbank (997) und einmal durch Punkt 5. Ein Bon kam doppelt an der Theke; vermutlich
beim harten Beenden zwischen „an den Drucker geschickt“ und „als gedruckt vermerkt“. Ein
Netzwerkdrucker (Port 9100) quittiert nichts, dort ist „lieber zweimal als nie“ gewollt.

Was der Rechner hergibt (kein Fehler, aber die Grenze dieses Aufbaus): Bis etwa 100 Bestellungen
pro Minute bleibt das Senden einer Bestellung im p95 unter 1,5 s. Darüber werden alle Endpunkte
gleichmäßig langsam (Median 2 bis 3 s), weil sich alles die zehn Verbindungen des Pools teilt.
Bei 240 pro Minute (`ueberlast`) und nach dem Server-Neustart steigt „Bestellung → Station“ im
p95 auf 45 bis 125 s, gemessen ab dem Antippen, also mit allem, was die Outboxen aufhält; nach
dem Ansturm mit 40 Bedienungen (Minute 48–55, bis zu 578 Bestellungen in den Outboxen) sogar auf
bis zu 5 Minuten, ehe sich alles nach etwa sieben Minuten wieder fing. Die
Speisekarte wird dank Punkt 3 der ersten Läufe kaum noch abgerufen. Ob das auf echter Hardware
mit getrenntem Generator besser aussieht, zeigt erst der Lauf dort.

## Auf echter Hardware (2026-10-29)

**Aufbau:** HA-Knoten prosit-a (Intel i5-7300U, 2 Kerne/4 Threads, 16 GB, Ubuntu 24.04,
Docker-Stack aus `infra/docker-compose.ha.yml`, Partner B fehlte), per Kabel am Access Point
des WLANs PROSIT. Generator auf einem Notebook im selben WLAN, Ziel
`https://prosit1.moehome.de/api` über die VIP. Derselbe Fahrplan wie oben, Server per
`docker kill` bei Minute 30, Datenbank per `docker kill` für 20 s bei Minute 43, Drucker als
Agent (ein virtueller Netzwerkdrucker bräuchte eine eingehende Verbindung zum Notebook).
Berichte: `docs/lasttest/2026-10-29-hardware-lauf1.md` und `-lauf2.md`; CPU je Container
alle 10 s mit `docker stats` auf dem Server.

**Lauf 1 (Stand 0afcde7)** war in allen Prüfungen sauber, kein Datenverlust, Server und
keepalived überlebten beide Ausfälle (die VIP war je etwa 10 s weg). Er zeigte fünf Dinge:

1. **Die Freigabe nach dem Änderungsfenster meldete sich nicht.** In ruhigen Phasen sah die
   Station eine Position erst beim nächsten Polling, bis zu 25 s nach dem Fenster (p95 22 s bei
   20 Bestellungen pro Minute). **Behoben** (`freigabeNachCommit` in `src/events/bus.ts`).
2. **Die Ereignisse banden einen ganzen Prozessorkern.** Rund fünf `orders` pro Sekunde, und
   jedes ließ 40 Bedienungen die Tischübersicht holen: 175 Abrufe pro Sekunde, 448.000 in der
   Stunde. **Behoben:** `orders`/`menu` gehen höchstens alle 500 ms an die Geräte, das erste
   sofort, die übrigen gesammelt (`src/events/bus.ts`).
3. **„Zuletzt fertig“ an der Station wurde mit dem Abend teurer.** Die Abfrage las alle
   fertigen Positionen der letzten drei Stunden, um 100 davon zu zeigen (131 ms bei 9.400).
   **Behoben** mit zwei Teilindizes (Migration 0052). Ebenso zählt die Bestellung offene
   Positionen nur noch, statt alle zu ranken (51 ms → 10 ms).
4. **Eine gleichzeitig wiederholte Bestellung scheiterte mit 500** (Outbox wiederholt, während
   der erste Versuch läuft). **Behoben** mit einer Advisory-Sperre wie beim Kassieren.
5. **Der Agent-Drucker der Theke kam nicht hinterher:** 4.531 Bons standen am Ende noch an,
   p95 20 Minuten bis zum Druck. Das lag an der Last auf der Datenbank (siehe Lauf 2), nicht
   am Agenten -- aber kein echter Drucker druckt die hier verlangten 150 Bons pro Minute.
   Für die Theke deshalb keinen Bon pro Getränk einstellen.

**Lauf 2 (Stand 176100a)**, gleicher Fahrplan, Datenbank vorher auf denselben Stand
zurückgesetzt. Die virtuelle Station schloss jetzt bis zu 60 statt 20 Positionen je Takt ab.
Zwischen Minute 10 und 16 verlor das Notebook sein WLAN (Treiber, siehe unten); danach liefen
gut 500 aufgestaute Bestellungen mit 680 pro Minute ab, p95 0,4 s je Bestellung.

| | Lauf 1 | Lauf 2 |
| --- | ---: | ---: |
| Bestellungen bestätigt / Positionen | 6.031 / 13.606 | 6.734 / 15.103 |
| Höchste Last ohne Stau | rund 300 pro Minute | 560 pro Minute (Minute 50) |
| `POST /orders` auf dem Gerät, p50 / p95 | 1,1 s / 10,1 s | 0,24 s / 0,82 s |
| Abrufe der Tischübersicht / Zeitüberschreitungen | 448.000 / 23.203 | 143.462 / 1.109 |
| Stationsliste, Zeitüberschreitungen | 3.618 | 73 |
| Fertigmeldung → Bon, p50 / p95 | 256 s / 1.197 s | 2,8 s / 126 s |
| Bons am Ende noch in der Warteschlange | 4.531 | 0 |
| Node-CPU in der Überlast (Minute 20–25) | 108 % | 53 % |
| Fehler 500 außerhalb des Datenbankausfalls | 1 (Punkt 4) | 0 |

Beide Läufe: nichts verloren, nichts doppelt kassiert. Drei bzw. ein Bon kamen doppelt, jeweils
weil eine Quittung des Agenten fünfmal verloren ging -- dann druckt der Server lieber erneut.

**Was offen bleibt:**

- ~~**Offene Positionen einer Station sind unbegrenzt.**~~ Erledigt in df25792 (entschieden:
  „Ja, begrenzen“): Die Station bekommt die in Arbeit befindlichen und dann die ältesten 200
  offenen Positionen, je Station auch in der Supervisions-Ansicht. Die Gesamtzahl kommt als
  Header `X-Open-Lines-Total`, die Station zeigt „N weitere offene Positionen warten
  dahinter“. Vorher wuchs die Abfrage mit dem Rückstand (im Lauf bei 4.000 bis 8.000 offenen
  der virtuellen Theke bis zu 2,6 Kerne Postgres). Auf prosit-a gemessen mit 8.000 offenen
  Positionen an einer Station: 138 ms je Abruf vorher, 39 ms jetzt (33 ms Auswahl, 6 ms
  Anzeige-Joins für 200 Zeilen), und die Antwort trägt 200 statt 8.000 Zeilen.
- **Uhr ohne Zeitquelle:** Der Server erreicht ohne Internet keinen NTP-Server und ging 38 s
  vor. Für echte Geräte und zwei Knoten braucht es eine lokale Zeitquelle (chrony, siehe
  `docs/konzept-cluster.md`).
- **WLAN-Profile der Geräte auf „automatisch verbinden“** stellen: Das Notebook verband sich
  nach einer Trennung durch den Treiber nicht von selbst, sechs Minuten ohne Netz.
- **Beim Deployen erst migrieren, dann Verkehr annehmen:** Eine Anfrage traf den neuen Server,
  bevor die Migrationen durch waren (Spalte fehlte, 500).
