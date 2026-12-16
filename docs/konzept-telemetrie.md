# Konzept: Telemetrie im Betrieb

Stand 2026-12-16, Entwurf zum gemeinsamen Durchdenken. Umsetzung auf eigenem
Branch, Test und Einsatz erst nach der Weihnachtsfeier am 19.12.2026.

## Ziel

Nach einem Fest beantworten können: Wie schnell war das System für die
Bedienung, wo hakte es, und lag es am WLAN, am Server oder am Gerät?
Bisher sieht man davon fast nichts. Der Server schreibt seine eigenen
Antwortzeiten ins Debug-Log, aber je Knoten und nicht dauerhaft. Was auf
den Geräten passiert, erfährt er nie: Zeitüberschreitungen, Funklöcher,
wiederholte Bestellungen, Fehler im Browser.

## Oberste Regel

Der Betrieb geht immer vor. Die Messung darf keine Bestellung, Zahlung oder
Anzeige verzögern. Im Zweifel wird ein Messwert verworfen, nie gewartet.

## Was gemessen wird

**Auf jedem Gerät** (Bedienung, POS-Kasse, Ausgabestelle, Verwaltung):

| Messung | Woher | Wozu |
|---|---|---|
| Antwortzeit je Anfrage, mit WLAN | `fetchWithTimeout` (misst schon heute) | Wie schnell fühlt es sich an |
| Fehler je Anfrage: Zeitüberschreitung, kein Netz, 4xx, 5xx | `fetchWithTimeout` | Funklöcher, Serverfehler |
| Ausgang: Zeit bis bestätigt, Wiederholungen, Fehlschläge | `outbox/outbox.svelte.ts` | Wie lange hing eine Bestellung |
| Live-Verbindung: Abbrüche, Dauer bis wieder verbunden | `sse.ts` | Warum kam die Bestellung spät an |
| Ohne Netz: wie oft, wie lange | `online`/`offline`, Erreichbarkeit | Funklöcher im Saal |
| Fehler im Browser | `error`, `unhandledrejection` | Programmfehler, die sonst niemand sieht |
| Bestellung bis Bildschirm (Ausgabestelle) | `stationsZeilenGesehen` (vorhanden) | Wie lange bis die Küche es sieht |

**Auf dem Server, je Knoten:**

| Messung | Wozu |
|---|---|
| Bearbeitungszeit je Anfrageart, 5xx | WLAN und Server auseinanderhalten |
| Datenbank-Pool: belegt, wartend | Engpass am Server erkennen |
| Verbundene Geräte, Live-Verbindungen | Last einordnen |
| Rollenwechsel, Failover, Neustart des Servers | Ereignisse im Verlauf markieren |

**Rückwirkend aus der Datenbank** (braucht keine neue Messung, geht auch für
alte Sicherungen): Bestellungen je Viertelstunde, Zeit von Bestellung bis Bon
gedruckt, Druckwiederholungen und verfallene Bons, Zeit bis fertig und bis
serviert je Ausgabestelle.

## Wie es den Betrieb nicht stört

**Im Gerät zusammenfassen statt Einzelwerte schicken.** Je 5 Minuten und
Anfrageart (Pfadmuster wie heute: `/tables/:id/bill`) nur Zähler: Anzahl,
Fehler je Art, Zeitklassen unter 100 ms, 300 ms, 1 s, 3 s, 10 s, darüber.
Daraus lassen sich typischer Wert und die langsamsten 5 % genau genug
ablesen. Ein 5-Minuten-Paket hat wenige hundert Byte.

**Puffer im Gerät.** Die Pakete liegen im Speicher des Geräts
(`localStorage`), höchstens die letzten zwei Stunden. Gerade nach einem
Funkloch zählen sie: Was in der Zeit gemessen wurde, kommt danach an, statt
verloren zu gehen. Ein Neuladen der Seite verliert nichts.

**Senden nur nebenbei.** Alle 5 Minuten, und nur wenn:
- der Ausgang leer ist (keine Bestellung, keine Zahlung wartet),
- das Gerät online ist und die Seite sichtbar,
- gerade keine Anfrage der Bedienung läuft.

Sonst beim nächsten Mal. Zeitgrenze 3 s, kein Wiederholen, keine
Fehlermeldung an die Bedienung. Die Messanfrage selbst wird nicht gemessen.

**Am Server verwerfen statt warten.** Annehmen heißt nur: in den Speicher
legen und sofort antworten. Alle 5 Minuten schreibt der Server alles in
einer einzigen Anweisung in die Datenbank, aber nur, wenn im Pool niemand
wartet. Sonst nächstes Mal, nach drei Versuchen verwerfen. Zeitgrenze für
die Anweisung 2 s. Größenbegrenzung je Meldung und Ratenbegrenzung je Gerät.

**Größenordnung:** 20 Geräte schicken alle 5 Minuten je ein Paket, der
Server schreibt alle 5 Minuten eine Anweisung. Das ist weniger, als eine
einzige Bestellung kostet.

## Wo es liegt

Eigene Tabelle `telemetrie` (Zeitraum, Knoten, Quelle Gerät oder Server,
Gerät, Rolle, Daten als JSON). Liegt in der Datenbank, wird also gespiegelt
und übersteht einen Failover, anders als die Logs. Gehört zum Fest: im
Export und im Diagnosepaket enthalten, „Nächstes Fest vorbereiten“ leert sie.

Der heutige Messmodus für den Lasttest (`/messwerte`, Einzelwerte im
Speicher) bleibt, wie er ist. Der Lastgenerator braucht die Einzelwerte.

## Ein- und ausschalten

Schalter in Verwaltung › Event: „Messung im Betrieb“. Die Geräte erfahren
ihn über die Event-Einstellungen, die sie ohnehin laden. Dafür ist keine
zusätzliche Anfrage nötig, und er wirkt sofort auf allen Geräten, auch in
der PWA und am iPhone (anders als `?messen=1`). Aus heißt: kein Timer, kein
Puffer, nichts wird gesendet.

## Anzeige

Verwaltung › Auswertung, neuer Abschnitt „Technik“:
- Verlauf über den Abend in 5-Minuten-Schritten: Bestellungen, Antwortzeit
  typisch und langsamste 5 % (Gerät und Server nebeneinander), Fehler,
  Geräte online. Failover und Neustarts als Markierung.
- Geräte mit den schlechtesten Werten oben: Wo gab es Funklöcher?
- Fehler im Browser, gleiche zusammengefasst, mit Anzahl.
- Die Werte aus der Datenbank: Druckzeit, Durchlauf je Ausgabestelle.

## Test (nach dem 19.12.)

1. Unit-Tests: Zusammenfassen, Puffer, Sendebedingungen, Verwerfen am Server.
2. Lasttest-Übung zweimal gleich: Messung aus, dann an. Vergleichen:
   Antwortzeiten, Fehler, Durchsatz. Nur wenn kein Unterschied sichtbar ist,
   geht es weiter.
3. Dieselbe Übung mit Funkloch (Handy kurz offline): Kommen die Pakete
   danach an, stört das Nachsenden den Ausgang nicht?
4. Erst dann auf den Cluster, nach Absprache, und an einem Fest einschalten.

## Entscheidungen (2026-12-16)

1. **Gerät und angemeldete Person.** Mitgeschrieben werden Gerät (Name,
   Rolle) und die dort angemeldete Person, damit man Probleme zuordnen kann.
   Wechselt die Anmeldung, beginnt ein neues 5-Minuten-Paket.
2. **Standard: an.** Voraussetzung ist der Lasttest-Vergleich: Stört die
   Messung messbar, bleibt sie standardmäßig aus. Abschaltbar in
   Verwaltung › Event.
3. **Bericht danach reicht.** Keine Live-Warnung in der Ampel.
4. **Fehlertexte aus dem Browser: ja, nur bei echten Fehlern, ohne
   Schleifen.** Gleiche Fehler werden im Gerät zusammengefasst (Text +
   Anzahl), höchstens 20 verschiedene je Paket, Text auf 300 Zeichen
   gekürzt. Ein Fehler in der Messung selbst wird nie gemeldet, sondern
   still verworfen, damit kein Kreislauf entsteht. Ab einer Obergrenze
   (z. B. 200 Fehler in 5 Minuten) zählt das Gerät nur noch.
5. **Aufbewahrung:** offen. Siehe unten.
6. **Direkte `fetch`-Aufrufe:** Gemessen werden zusätzlich Anmeldung
   (`/login`), persönliche Einstellungen (`/staff/me/preferences`) und der
   Bon der POS-Kasse (`/direktverkauf/ticket`). Die Seite Sicherung (Download,
   Wiederherstellen, Logs, Diagnosepaket) bleibt außen vor.

## Offene Fragen

- **Aufbewahrung:** „Nächstes Fest vorbereiten“ löscht heute Bestellungen,
  Zahlungen und Mitteilungen; es bleibt nur die Einrichtung. Bleibt die
  Telemetrie stehen, wäre sie das einzige Betriebsdatum, das ein Fest
  überlebt. Vorschlag: mit dem Fest löschen. Die automatische Sicherung, die
  vor dem Leeren läuft, enthält sie, und der Einsatzbericht lässt sich vorher
  als Datei herunterladen. Zum Vergleichen zweier Feste reicht das.
