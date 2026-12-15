# Plan: Arbeitsbon schließt die Position ab (Stand 2026-12-12)

**Abgestimmt am 2026-12-12:** E1, E2, E4, E5 und E6 wie empfohlen. Zu E3: Mehrfachzuordnung kommt
praktisch nicht vor (im Produkt-Editor ist nur eine Station wählbar, in der Sicherung vor VdK hat
keines der 18 Produkte mehr als eine). Eingebaut ist deshalb die einfache Regel: Hängt das Produkt
auch an einer Station ohne Haken, bleibt die Position offen; sonst schließt der erste bestätigte Bon
ab. Der volle Lasttest aus Abschnitt 5 (3 Varianten × 3 Läufe) steht noch aus. Vor dem Einspielen
lief eine verkürzte Fassung, je Variante ein Lauf von 6 Minuten auf einer lokalen Test-Datenbank.

## 1. Ausgangslage

Im Modus `bon_mode = 'eingang'` kommt der Arbeitsbon nach dem Änderungsfenster aus dem
Drucker. Am Status der Position ändert das nichts: Sie bleibt `offen`, bis jemand sie am
Display der Ausgabestelle abhakt. Wenn eine Station „nur Bon“ arbeitet und niemand abhakt,
passiert Folgendes:

- **Bedienung:** Die Position steht dauerhaft „in Bearbeitung“. Das betrifft den Zähler in der
  Tischliste (`getTableOverview`, `payTable.ts:247`) und den Filter „Noch in Bearbeitung“ in
  der Statusansicht.
- **Display:** Es zeigt die ältesten 200 offenen Positionen (`OPEN_LINES_LIMIT`). Ab dann kommen
  neue Bestellungen nicht mehr auf den Bildschirm.
- **Datenbank:** Die Menge offener Positionen wächst den ganzen Abend. Mit ihr wachsen
  `fetchQueueRanks` (bei jedem Aufruf von `/tables/:id/orders`), die Kandidatenabfrage von
  `/stations/:id/open-lines` und `computeStationLoad` beim Buchen. Im Lauf vom 2026-10-29
  waren es 8.400 offene Positionen, Postgres lief bei bis zu 258 % CPU, die Ränge kosteten
  51 ms je Aufruf.
- **Wartezeit:** Für diese Station gibt es ohne Fertigmeldungen kein Tempo.

Gemessen ist das alles im Modus `eingang` noch nicht. Die bisherigen Lasttests liefen mit
`bonModus = 'kein'` bzw. mit einer virtuellen Station, die immer abhakt.

## 2. Entscheidungen (mit Empfehlung)

**E1. Form der Einstellung.**
Empfehlung: eine eigene Spalte `stations.arbeitsbon_schliesst_ab boolean not null default false`.
Sie wirkt nur bei `bon_mode = 'eingang'`, in der Verwaltung als Haken „Gedruckter Bon gilt als
erledigt (ohne Abhaken am Display)“, der nur bei „Arbeitsbon“ erscheint.
Die Alternative wäre ein vierter `bon_mode`-Wert. Dann müsste aber jede Stelle, die heute
`bon_mode = 'eingang'` prüft, erweitert werden: Einreihen, Storno-Bon, Sammelzettel, Export und
Import, Lasttest. Eine vergessene Stelle hieße: kein Bon oder kein Storno-Bon. Mit der eigenen
Spalte bleibt der Druckweg unberührt.

**E2. Zeitpunkt des Abschließens.**
Empfehlung: erst, wenn der Druck bestätigt ist (`print_jobs.printed_at` wird gesetzt), nicht
schon bei `not_before`. Ein Bon, der nie herauskam, bleibt dadurch offen und am Display
sichtbar: Drucker aus, Auftrag abgelaufen (`jobExpiry.ts`). Genau diese Positionen muss dann
jemand sehen. Nach einem Nachdruck schließt sie die Bestätigung ab.

**E3. Produkt an mehreren Stationen.**
Der Status hängt an der Position, nicht an der Station. Empfehlung: abschließen nur, wenn
**alle** zuständigen Stationen der Position die Einstellung haben und **jede** ihren Bon
bestätigt hat. Hängt dasselbe Produkt auch an einer Station mit Bildschirm-Betrieb, bleibt es
dort zum Abhaken stehen.

**E4. Anzeige bei der Bedienung.**
„fertig“ hieße hier nur „Bon ist in der Küche“, nicht „abholbereit“.
Empfehlung: Bei Positionen solcher Stationen steht statt „fertig“ der Text „Bon gedruckt“. Für
Filter und Zähler zählen sie trotzdem als erledigt. Der Client kennt die Stationseinstellung
schon über den Katalog (`catalog.stations`), es braucht also keinen neuen Status in der
Datenbank. Die einfachere Alternative: „fertig“ unverändert lassen.

**E5. Wartezeit, Zubereitungsdauer, Bericht.**
Der Druckzeitpunkt sagt nichts über die Zubereitungsdauer. Empfehlung: Solche Stationen nehmen
an Folgendem nicht teil:
- am Tempo (`fetchStationPace`),
- an der Vorhersage beim Buchen (bleibt `null`, die Anzeige fällt auf den Mittelwert zurück
  bzw. zeigt nichts),
- an der Vorhersage-Auswertung im Bericht (`buildReportSummary.ts`).

`updateAvgPrepTime` wird auf diesem Weg ohnehin nicht aufgerufen.

**E6. Einschalten während des Betriebs.**
Empfehlung: Beim Speichern des Hakens werden die Positionen dieser Station, deren Bon schon
gedruckt ist, einmalig nachträglich abgeschlossen. Vorher erscheint eine Rückfrage wie beim
Wechsel des Bon-Modus (`bonModeWechselBestaetigt`), mit Anzahl. Ohne das bliebe der Altbestand
liegen.

## 3. Umsetzung

1. **Migration `0055_arbeitsbon_schliesst_ab.sql`:** nur die neue Spalte samt Kommentar. Sie
   ist additiv, die Knoten brauchen keinen Sondereingriff.
2. **Gemeinsame Funktion** `nachDruckAbschliessen(client, jobId)` in
   `apps/server/src/printing/`.
   - Sie gilt nur für `kind in ('ticket', 'sammel')`, nicht für Storno-Bons und Belege.
   - Positionen: `order_line_id` bzw. `order_line_ids`, nur `result = 'gebucht'` und
     `status in ('offen', 'in_arbeit')`, Regel aus E3.
   - Sie setzt `status = 'fertig'` und `finished_at = now()`. Damit landet die Position am
     Display unter „Zuletzt fertig“ mit Druckersymbol.
   - Sie ruft `publishAfterCommit(client, { type: 'orders' })` auf. Der Bus drosselt `orders`
     bereits (`events/bus.ts`), ein Ereignis je Bon fällt also zusammen.
3. **Beide Bestätigungswege rufen die Funktion auf, in derselben Transaktion wie `printed_at`:**
   - **Netzwerkdrucker:** `spooler.ts`, `deliver()`, vor dem `commit`. Dieser Weg meldet heute
     gar kein `orders`; das kommt damit nebenbei.
   - **Druck-Client:** `routes/printing.ts`, `DELETE /print-jobs/:id`. Das Update läuft dort
     heute ohne Transaktion, also wird es in eine gepackt.
4. **Unverändert bleiben:**
   - Storno: `cancelLine` sperrt nur `serviert`. Eine automatisch abgeschlossene Position lässt
     sich also weiter stornieren, mit Storno-Bon wie heute.
   - Nachdruck (`/reprint`).
   - Die Modi `fertigstellung` und `kein`.
5. **Verwaltung und Datenaustausch:**
   - `routes/admin.ts` (anlegen und ändern), `routes/menu.ts` (`/stations`),
     `exportEventConfig.ts` und `importEventConfig.ts` (Vorgabe `false`, damit alte Sicherungen
     weiter einlesbar sind).
   - `apps/web/src/lib/admin/api.ts` und `catalog.svelte.ts`.
   - `verwaltung/stationen/+page.svelte`: Haken und Rückfrage aus E6.
   - Texte in `de.ts` und `en.ts`.
6. **Wartezeit und Bericht** nach E5: `waitEstimate.ts`, `buildReportSummary.ts`.
7. **Bedienung** nach E4: `orderStatus.ts` (Web) bzw. `TableOrderStatus.svelte`.
8. **Handbuch:** ein Absatz in `docs/handbuch-benutzer.md` beim Bon-Modus der Ausgabestelle.

## 4. Tests

Vitest gegen die Test-Datenbank, im Stil von `enqueuePrintJob.test.ts`.

**Nachstellen (rot vor dem Fix):**
- Arbeitsbon gedruckt, niemand hakt ab: Die Position bleibt `offen`, `getTableOverview` zählt
  sie als aktiv.

**Nach dem Fix (je Weg einmal, Netzwerkdrucker und Druck-Client):**
- Mit Einstellung schließt die Druckbestätigung die Position ab.
  Ohne Einstellung bleibt alles wie heute.
- Sammelzettel: Alle Positionen des Zettels sind danach fertig.
- Abgelaufener oder nie gedruckter Auftrag: Die Position bleibt offen. Nach einem Nachdruck
  und dessen Bestätigung ist sie fertig.
- Storno nach dem automatischen Abschluss erzeugt einen Storno-Bon.
- Mehrfachzuordnung nach E3: Eine Station ohne Einstellung hält die Position offen.
- Doppelte Bestätigung (Druck-Client meldet zweimal): nur ein Abschluss.
- Tempo und Vorhersage nach E5 ohne diese Station.
- `fertigstellung` und `kein` unverändert. Die bestehenden Tests bleiben grün.

Dazu ein Playwright-Test für den Haken in der Verwaltung, der nur bei „Arbeitsbon“ sichtbar ist.

## 5. Vorher/Nachher im Lasttest

Ziel: Den Rückstau zuverlässig nachstellen und mit derselben Übung zeigen, dass er weg ist.

**Erweiterung des Lasttests (`apps/server/load`):**
- Die virtuelle `Station` bekommt die Eigenschaft `abhaken` (Option `--abhaken nein` für
  Stationen im Modus `eingang`). Ohne Abhaken lädt sie weiter ihre Ansicht wie ein Display,
  schließt aber nichts ab.
- Der virtuelle Drucker erwartet bei `eingang` je gebuchter Position der Station einen Bon.
  Bisher zählt `fertigGemeldet` nur bei `fertigstellung`, sonst stimmt der Abgleich
  (fehlend/doppelt) nicht.
- Der Lauf stellt Modus und Haken der Teststation zu Beginn selbst ein und am Ende zurück. Das
  geht wie heute bei der Druckerzuordnung (`druckerEinrichten`).
- Neue Messwerte:
  - offene Positionen der Station je Minute (Header `X-Open-Lines-Total`),
  - Anteil der Positionen, die 2 Minuten nach dem Bon bei der Bedienung noch „in Bearbeitung“
    stehen.

  Antwortzeiten von `POST /orders`, `GET /tables/:id/orders`, `GET /stations/:id/open-lines` und
  der Tischübersicht misst der Bericht schon. CPU von Postgres und Server schreibt
  `infra/lasttest-mitschreiben.sh` mit.

**Läufe:** gleicher Fahrplan, gleiche Bedienungen, Drucker `gemischt` (beide Wege), je
Variante 3 Läufe. Vorschlag: 30 Minuten `spitze`, darin einmal `drucker-aus` für 60 s.

| Variante | Station | Erwartung |
| --- | --- | --- |
| V0 vorher | `eingang`, kein Abhaken, heutiger Stand | offene Positionen wachsen linear, Antwortzeiten steigen über den Lauf |
| V1 nachher | `eingang` + Haken, kein Abhaken | offene Positionen pendeln um Zulauf × (Änderungsfenster + Druckdauer), flach |
| K Kontrolle | `eingang`, virtuelle Station hakt ab | Bezugsgröße. V1 soll nicht schlechter sein |

**Als behoben gilt es, wenn:**
- In V1 die Kurve der offenen Positionen in allen 3 Läufen flach bleibt.
- Die Antwortzeiten in der letzten Laufminute im Rahmen von K liegen.
- Im Abgleich kein Bon fehlt oder doppelt kommt.
- Nach dem Druckerausfall die nicht gedruckten Positionen offen blieben und nach dem Druck
  abgeschlossen wurden.

**Wo:** auf einer Testinstallation, nicht auf dem Vor-Ort-System. Die geplante eigene
Lasttest-Konfiguration (Testprofil einspielen und zurückspielen) gibt es noch nicht. Bis dahin
stellt der Lauf nur Modus und Haken einer Station um und setzt sie zurück.

### Ergebnis der verkürzten Läufe (2026-12-12, nachts)

Der Aufbau war bescheidener als oben geplant:
- lokaler Entwicklungsserver gegen eine eigene Datenbank `prosit_e2e` mit frischem Seed,
- Generator auf demselben Rechner,
- 20 Bedienungen, Profil `spitze`, Drucker `gemischt`,
- je Variante **ein** Lauf von 6 Minuten,
- offene Positionen alle 15 s per SQL mitgeschrieben.

| Variante | offene Positionen Theke, Verlauf | Ende |
| --- | --- | --- |
| V0 vorher (Arbeitsbon, kein Abhaken) | steigt gleichmäßig, ca. 150/min | 920 |
| V1 nachher (Haken gesetzt, kein Abhaken) | pendelt zwischen 0 und 8 | 0 |
| K Kontrolle (Station hakt ab) | steigt ebenfalls, ca. 115/min | 709 |

- **Bons in V1:** Alle 1.059 Theke-Positionen wurden über den bestätigten Druck abgeschlossen.
  Die virtuellen Drucker erhielten genau 1.059 Bons, also keiner doppelt und keiner fehlend.
- **Warum K steigt:** Die virtuelle Theke schafft in diesem Profil weniger, als hereinkommt. Das
  ist dieselbe Schieflage wie im Lauf vom 2026-12-11 (eine Arbeitskraft gegen viel Zulauf). Die
  geplante eigene Lasttest-Konfiguration soll genau das beheben. Als Vergleich für Antwortzeiten
  taugt K deshalb nicht sauber.
- **Antwortzeiten:** Bei unter 1.000 offenen Positionen auf einem Entwicklungsrechner liegen die
  Unterschiede im Rauschen. Beispiel `POST /orders`, p95: V0 2,2 s, V1 1,3 s, K 0,5 s. Die
  CPU-Wirkung zeigt sich erst bei mehreren tausend offenen Positionen (Lauf 2026-10-29).
- **Artefakte im Abgleich, keine Fehler:**
  - „Bon zu viel“: Der Generator erwartet Arbeitsbons bisher nicht. Die Zahl entspricht genau der
    Zahl der Arbeitsbons.
  - „Nie an der Station angezeigt“: In V1 ist eine Position oft schon abgeschlossen, bevor die
    virtuelle Station sie als offen lädt. Das echte Display zeigt sie dann unter „Zuletzt fertig“.

Offen bleibt der volle Lauf (3 × 3, Testprofil mit passendem Abfluss, Druckerausfall im Fahrplan)
auf der Testinstallation.

## 6. Ausrollen

Wie gewohnt:
1. Commit auf `feature/cluster`.
2. Bundle auf die Knoten, dort `git pull --ff-only`.
3. `sh infra/knoten.sh up -d --build --no-deps` für Server und Web.

Die Migration ist additiv. Neu gestartet wird erst nach Rückfrage. Der Haken ist anfangs bei
allen Stationen aus, am Verhalten ändert sich also nichts, bis er in der Verwaltung gesetzt wird.

## 7. Offen

- E1 bis E6 bestätigen oder ändern.
- Auf welcher Installation die Läufe aus Abschnitt 5 laufen sollen.
