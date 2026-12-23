# Konzept: Telemetrie im Betrieb

Stand 2026-12-22. Entwurf vom 16.12., ergänzt um Geräteprotokoll,
Gerätedaten, Bestätigung der Pakete und Baustufen. Stufe 1 ist auf dem Branch
`feature/telemetrie` umgesetzt. Der Lasttest-Vergleich zeigt keinen Unterschied
(`docs/lasttest/2026-12-22-telemetrie.md`), die Prüfung auf echten Handys steht
noch aus.

## Ziel

Nach einem Fest beantworten können: Wie schnell war das System für die
Bedienung, wo hakte es, und lag es am WLAN, am Server oder am Gerät?
Bisher sieht man davon fast nichts. Der Server schreibt seine eigenen
Antwortzeiten ins Debug-Log, aber je Knoten und nicht dauerhaft. Was auf
den Geräten passiert, erfährt er nie: Zeitüberschreitungen, Funklöcher,
wiederholte Bestellungen, Fehler im Browser.

Dazu kommt die Fehlersuche: Meldet jemand „bei mir ging um 19:40 nichts
mehr“, soll man nachsehen können, was auf diesem Handy davor passiert ist.

## Oberste Regel

Der Betrieb geht immer vor. Die Messung darf keine Bestellung, Zahlung oder
Anzeige verzögern. Im Zweifel wird ein Messwert verworfen, nie gewartet.

Das gilt auch für das Handy: Die Messung darf den Akku nicht spürbar belasten,
das Gerät nicht wach halten und nicht in Sperre oder Energiesparen des
Betriebssystems eingreifen. Alles läuft von selbst, niemand muss etwas
antippen, und niemand bekommt etwas davon zu sehen.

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

**Gerätedaten, einmal je Paket:** App-Version (`BUILD_KENNUNG`),
Betriebssystem und Browser mit Version, Startbildschirm oder Browser-Tab,
Fenstergröße, Sprache, Abweichung der Geräteuhr. Viele Fehler treten nur auf
dem iPhone, nur im Startbildschirm-Modus oder nur mit einer alten App-Version
auf.

## Geräteprotokoll

Zähler zeigen, dass etwas hakte, aber nicht, was davor geschah. Deshalb führt
jedes Gerät zusätzlich ein kurzes Protokoll: die letzten 200 Ereignisse, das
älteste fällt heraus.

**Was drinsteht,** jeweils mit Uhrzeit:
- App gestartet, aktualisiert, in den Hintergrund und zurück
- Ansicht gewechselt (nur das Pfadmuster)
- Anfrage gescheitert oder langsamer als 3 s (Pfadmuster, Status, Dauer)
- Netz weg und wieder da, Live-Verbindung getrennt und wieder verbunden
- Bestellung im Ausgang: angelegt, Versuch gescheitert, bestätigt, abgelehnt
  (nur die Kennung der Bestellung, damit man sie in der Datenbank findet)
- angemeldet, abgemeldet, Anmeldung abgelaufen
- Fehler im Browser

**Was nie drinsteht:** Eingaben, Artikel, Beträge, Notizen, Mitteilungen,
PINs, Token, vollständige Adressen mit Parametern. Fehlertexte werden wie bei
den Zählern auf 300 Zeichen gekürzt.

**Wann es gesendet wird:** nicht laufend, sondern nur bei einem Anlass:
- Fehler im Browser
- eine Bestellung ist endgültig gescheitert oder hing länger als 60 s im
  Ausgang
- das Gerät war länger als 60 s ohne Verbindung, während die App offen war

Zwischen Anlass und Senden liegen mindestens 30 s, damit auch die Folgen im
Protokoll stehen. Ob ein Anlass vorliegt, prüft das Gerät nur, wenn ohnehin
etwas passiert (Versuch beendet, Verbindung wieder da), nicht per Timer.
Höchstens ein Protokoll je 10 Minuten und höchstens 16 KB; ist es
größer, fallen die ältesten Ereignisse weg. Gesendet wird es nach denselben
Regeln wie die Pakete, also erst, wenn der Ausgang leer ist.

**Wo es im Gerät liegt:** im Arbeitsspeicher. In den `localStorage` kommt es
nur bei einem Anlass und wenn die App in den Hintergrund geht. So bleibt es
meist erhalten, wenn iOS die App im Hintergrund beendet. Stürzt die App im
Vordergrund ab, fehlen die Ereignisse seit dem letzten Speichern.

## Wie es den Betrieb nicht stört

**Im Gerät zusammenfassen statt Einzelwerte schicken.** Je 5 Minuten und
Anfrageart (Pfadmuster wie heute: `/tables/:id/bill`) nur Zähler: Anzahl,
Fehler je Art, Zeitklassen unter 100 ms, 300 ms, 1 s, 3 s, 10 s, darüber.
Daraus lassen sich typischer Wert und die langsamsten 5 % genau genug
ablesen. Ein 5-Minuten-Paket hat wenige hundert Byte.

**Puffer im Gerät.** Die Pakete liegen im Speicher des Geräts
(`localStorage`), jedes unter einem eigenen Schlüssel. Es gibt keine zeitliche
Grenze, sondern eine nach Größe: zusammen höchstens 200 KB, davon höchstens
drei Geräteprotokolle. Das reicht für einen ganzen Festtag. Ist es voll,
fällt das Älteste weg. So kommen auch die Daten eines Handys an, das nach
einem Problem weggelegt und erst am nächsten Tag wieder geöffnet wird. Gerade nach einem
Funkloch zählen sie: Was in der Zeit gemessen wurde, kommt danach an, statt
verloren zu gehen. Ein Neuladen der Seite verliert nichts.

**Senden nur nebenbei, ohne laufenden Timer.** Ist das letzte Senden mindestens
5 Minuten her, hängt sich die Meldung an die nächste erfolgreiche Anfrage der
App an, etwa eine Sekunde danach. Dann ist der Funk ohnehin wach. Tut
niemand etwas am Gerät, wird auch nichts gesendet. Gesendet wird nur, wenn:
- der Ausgang leer ist (keine Bestellung, keine Zahlung wartet),
- das Gerät online ist und die Seite sichtbar,
- gerade keine Anfrage der Bedienung läuft.

Sonst beim nächsten Mal. Zeitgrenze 3 s, kein sofortiges Wiederholen, keine
Fehlermeldung an die Bedienung. Die Messanfrage selbst wird nicht gemessen.
Nach einem Funkloch gehen höchstens 20 Pakete auf einmal hinaus, der Rest
beim nächsten Mal. Der Abstand schwankt je Gerät zufällig um bis zu eine
Minute, damit nicht alle gleichzeitig senden.

**Akku und Betriebssystem in Ruhe lassen.**
- Kein Wachhalten: Die Messung fordert nie eine Bildschirmsperre-Ausnahme
  (Wake Lock) an. Die vorhandene in `wakeLock.ts` bleibt unverändert.
- Nichts im Hintergrund: kein Senden bei gesperrtem Bildschirm oder
  verdeckter App, kein Hintergrund-Sync, kein Push, nichts im Service Worker.
  Das Handy darf die App jederzeit anhalten oder beenden.
- Beim Wechsel in den Hintergrund wird nur einmal kurz in den `localStorage`
  geschrieben, nicht gesendet.
- Keine zusätzlichen Sensoren oder Berechtigungen: kein Standort, kein
  Akkustand, keine Rückfrage des Betriebssystems.
- Wenig Arbeit: Je Ereignis nur Zähler erhöhen oder einen Eintrag anhängen.
  In den `localStorage` nur beim Abschluss eines Pakets, bei einem Anlass und
  beim Wechsel in den Hintergrund.
- Schlägt die Messung selbst fehl, schaltet sie sich bis zum nächsten
  App-Start ab.

**Am Server verwerfen statt warten.** Annehmen heißt nur: in den Speicher
legen und sofort antworten. Alle 5 Minuten schreibt der Server alles in
einer einzigen Anweisung in die Datenbank, aber nur, wenn im Pool niemand
wartet. Sonst nächstes Mal, nach drei Versuchen verwerfen. Zeitgrenze für
die Anweisung 2 s. Größenbegrenzung je Meldung (64 KB), Ratenbegrenzung je
Gerät und eine Obergrenze für alles, was im Speicher wartet. Die
Ratenbegrenzung braucht eigenen Code: Die vorhandene läuft nur in der
öffentlichen Vorführung. Dort ist die Telemetrie ganz gesperrt, wie heute
`/messwerte`. Melden geht sonst ohne Anmeldung, weil Kiosk-Stationen keine
haben.

**Größenordnung:** 20 Geräte schicken höchstens alle 5 Minuten je eine Meldung mit
meist einem kleinen Paket, der Server schreibt alle 5 Minuten eine
Anweisung. Ob das im Betrieb wirklich nicht auffällt, zeigt der Lasttest.

## Pakete kommen an, auch bei Failover

Der Server hält Pakete bis zu 5 Minuten im Speicher. Fällt er in dieser Zeit
aus, wären ohne Vorkehrung gerade die Minuten rund um den Ausfall weg.

- **Paketnummer:** Jedes Paket und jedes Protokoll bekommt im Gerät eine
  eigene UUID. Sie ist der Schlüssel in der Tabelle. Kommt ein Paket doppelt
  an, wird es nur einmal gespeichert (`on conflict do nothing`).
- **Erst gespeichert, dann gelöscht:** Der Server antwortet sofort und nennt
  dabei, welche Pakete schon in der Datenbank stehen und welche noch bei ihm
  warten. Nur die gespeicherten löscht das Gerät. Nach den übrigen fragt es
  beim nächsten Mal nur mit der Nummer. Kennt der Server sie nicht mehr,
  schickt es das Paket noch einmal. Normalerweise geht jedes also nur einmal
  hinaus.
- **Keine Abfrage dafür:** Der Server merkt sich die gespeicherten Nummern der
  letzten zwei Stunden im Speicher (Normalfall: Bestätigung nach 5 Minuten).
  Kennt er eine nicht mehr, nimmt er das Paket einfach noch einmal an. Nach einem Failover kennt der neue Knoten
  sie nicht, nimmt die Pakete noch einmal an, und die Datenbank sortiert
  Doppelte aus.
- **Serverwerte:** Die eigenen Werte schreibt der Server auch beim geordneten
  Beenden. Bei einem harten Ausfall fehlen bis zu 5 Minuten. Die Sicht der
  Geräte auf diese Zeit bleibt erhalten.

## Zeit

Alle Zeiten sind Serverzeit. Das Gerät rechnet seine Uhr mit dem vorhandenen
Abgleich um (`clockSync.now()`, auf etwa eine Sekunde genau). Dauern misst es
mit `performance.now()`, damit eine Uhrkorrektur sie nicht verfälscht. Vor dem
ersten Kontakt zum Server ist der Abgleich unbekannt. Solche Pakete werden
gekennzeichnet und beim ersten Kontakt umgerechnet. Der Server vermerkt
zusätzlich, wann ein Paket eintraf.

## Wo es liegt

Eigene Tabelle `telemetrie`: Paketnummer (Schlüssel), Fest, Messlauf, Art
(Zähler, Protokoll, Server), Zeitraum, eingetroffen, Knoten, Gerät, Rolle,
Person, Daten als JSON. Liegt in der Datenbank, wird also gespiegelt
und übersteht einen Failover, anders als die Logs. Gehört zum Fest: im
Export und im Diagnosepaket enthalten, „Nächstes Fest vorbereiten“ leert sie.

**Messlauf:** „Nächstes Fest vorbereiten“ behält das Fest und seine Kennung.
Ein Handy, das danach noch alte Pakete im Puffer hat, würde sie sonst ins neue
Fest schreiben. Deshalb steht am Fest eine zweite Kennung (`telemetrie_lauf`),
die beim Vorbereiten neu vergeben wird. Die Geräte bekommen sie mit den
Event-Einstellungen und schreiben sie in jedes Paket. Pakete mit einer
fremden Kennung verwirft der Server und meldet sie als erledigt, damit das
Gerät sie löscht.

Der heutige Messmodus für den Lasttest (`/messwerte`, Einzelwerte im
Speicher) bleibt, wie er ist. Der Lastgenerator braucht die Einzelwerte.

## Ein- und ausschalten

Schalter in Verwaltung › Event: „Messung im Betrieb“. Die Geräte erfahren
ihn über die Event-Einstellungen, die sie ohnehin laden. Dafür ist keine
zusätzliche Anfrage nötig, und er wirkt sofort auf allen Geräten, auch in
der PWA und am iPhone (anders als `?messen=1`). Aus heißt: keine Messung, kein
Puffer, nichts wird gesendet.

Der Schalter gilt für Zähler und Geräteprotokoll zusammen.

## Anzeige

**Zuerst als Datei** im Diagnosepaket (`telemetrie.json` und ein lesbares
`geraeteprotokolle.txt`, nach Gerät und Uhrzeit sortiert). Der Hinweis in
`info.txt`, was enthalten ist, wird angepasst.

**Danach als Ansicht:** Verwaltung › Auswertung, neuer Abschnitt „Technik“:
- Verlauf über den Abend in 5-Minuten-Schritten: Bestellungen, Antwortzeit
  typisch und langsamste 5 % (Gerät und Server nebeneinander), Fehler,
  Geräte online. Failover und Neustarts als Markierung.
- Geräte mit den schlechtesten Werten oben: Wo gab es Funklöcher?
- Fehler im Browser, gleiche zusammengefasst, mit Anzahl und App-Version.
- Geräteprotokolle, je Gerät und Uhrzeit aufklappbar.
- Die Werte aus der Datenbank: Druckzeit, Durchlauf je Ausgabestelle.

## Baustufen

1. **Erfassen und speichern:** Zähler, Gerätedaten, Geräteprotokoll, Puffer,
   Annahme am Server, Tabelle, Messlauf, Schalter, Ausgabe im Diagnosepaket.
   Damit ist die Fehlersuche schon möglich.
2. **Serverwerte:** Bearbeitungszeit, Datenbank-Pool, Live-Verbindungen,
   Rollenwechsel.
3. **Ansicht „Technik“** in der Auswertung, mit den Werten, die sich
   rückwirkend aus der Datenbank ergeben.

Jede Stufe ist für sich einsetzbar. Der Lasttest-Vergleich steht nach Stufe 1
an und noch einmal nach Stufe 2.

## Test

1. Unit-Tests: Zusammenfassen, Puffer, Sendebedingungen, Verwerfen am Server,
   doppelte Pakete, fremder Messlauf, Uhrabgleich. Dazu ein Test, dass im
   Protokoll keine Eingaben, Beträge oder Token landen.
2. Lasttest-Übung zweimal gleich: Messung aus, dann an. Vergleichen:
   Antwortzeiten, Fehler, Durchsatz. Nur wenn kein Unterschied sichtbar ist,
   geht es weiter.
3. Dieselbe Übung mit Funkloch (Handy kurz offline): Kommen die Pakete
   danach an, stört das Nachsenden den Ausgang nicht?
4. Failover mitten in der Übung: Sind die Pakete der Geräte aus den Minuten
   davor vollständig und nur einmal in der Datenbank?
5. Auf echten Geräten, iPhone und Android, als Startbildschirm-App: Überlebt
   das Protokoll, wenn das System die App im Hintergrund beendet?
6. Akku und Sperre, je ein iPhone und ein Android-Handy: gleiche Bedienung
   über zwei Stunden, einmal ohne und einmal mit Messung. Der Verbrauch darf
   sich nicht erkennbar unterscheiden. Der Bildschirm muss sich wie bisher
   sperren, und bei gesperrtem Gerät darf keine Messanfrage hinausgehen.
7. Erst dann auf den Cluster, nach Absprache, und an einem Fest einschalten.

## Entscheidungen (2026-12-16)

1. **Gerät und angemeldete Person.** Mitgeschrieben werden Gerät (Name,
   Rolle) und die dort angemeldete Person, damit man Probleme zuordnen kann.
   Wechselt die Anmeldung, beginnt ein neues 5-Minuten-Paket.
2. **Standard: an.** Voraussetzung ist der Lasttest-Vergleich: Stört die
   Messung messbar, bleibt sie standardmäßig aus. Abschaltbar in
   Verwaltung › Event. Der Vergleich ist bestanden. Bis zur
   Prüfung auf echten Handys steht der Schalter noch auf aus.
3. **Bericht danach reicht.** Keine Live-Warnung in der Ampel.
4. **Fehlertexte aus dem Browser: ja, nur bei echten Fehlern, ohne
   Schleifen.** Gleiche Fehler werden im Gerät zusammengefasst (Text +
   Anzahl), höchstens 20 verschiedene je Paket, Text auf 300 Zeichen
   gekürzt. Ein Fehler in der Messung selbst wird nie gemeldet, sondern
   still verworfen, damit kein Kreislauf entsteht. Ab einer Obergrenze
   (z. B. 200 Fehler in 5 Minuten) zählt das Gerät nur noch.
5. **Aufbewahrung: mit dem Fest löschen.** „Nächstes Fest vorbereiten“ leert
   die Tabelle. Die automatische Sicherung davor enthält sie, der
   Einsatzbericht lässt sich vorher als Datei herunterladen.
6. **Direkte `fetch`-Aufrufe:** Gemessen werden zusätzlich Anmeldung
   (`/login`), persönliche Einstellungen (`/staff/me/preferences`) und der
   Bon der POS-Kasse (`/direktverkauf/ticket`). Die Seite Sicherung (Download,
   Wiederherstellen, Logs, Diagnosepaket) bleibt außen vor.

## Entscheidungen (2026-12-22)

7. **Kein Knopf „Problem melden“.** Die Daten gehen von selbst hinaus, ohne
   Zutun der Bedienung.
8. **App und Handy bleiben unbeeinflusst.** Kein laufender Timer, nichts im
   Hintergrund, kein Wachhalten, kein spürbarer Akkuverbrauch.
9. **Das Geräteprotokoll darf die angemeldete Person nennen.** Ein Hinweis
   darauf kommt ins Handbuch.

Am selben Tag ergänzt: Geräteprotokoll, Gerätedaten, Paketnummer mit
Bestätigung, Messlauf, Serverzeit und die drei Baustufen.

## Offene Fragen

Keine. Nächster Schritt: Prüfung auf echten Handys.
