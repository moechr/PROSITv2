# Merkliste

Offene Punkte, die noch nicht eingeplant sind. Erledigtes wird gestrichen oder entfernt.

## Kiosk

- [x] **Ordentliche Touch-Tastatur für die Kiosk-Anwendungen**
  Stand: Es gibt eine eigene Bildschirmtastatur in der Web-App, weil der
  Kiosk-Compositor (cage) keine System-Tastatur zulässt.
  - Logik: `apps/web/src/lib/bildschirmtastatur.ts`
  - Oberfläche: `apps/web/src/lib/components/Bildschirmtastatur.svelte`
  - Einbindung: `apps/web/src/lib/kiosk.svelte.ts`

  - erledigt 2026-12-16: Zahlenreihe oben, Umschalt-Zeichen wie auf der echten
    Tastatur, Sonderzeichen-Ebene "#+=" (4d61621); Buchstaben-Suche ohne
    Umlaut-Tasten, QWERTZ bricht nicht mehr um (e1cbc4f).

- [ ] **Server-Infos und Verwaltung am Kiosk/Server-Gerät selbst**
  Entschieden 2026-12-16 nach Mockup (claude.ai/artifact/MAaXQnC3X4xeNYUHewyopZ):
  - Stufe 1 bauen: Ampel in der Kopfzeile der Verwaltung, ein Tipp zeigt
    Ausfallsicherheit (Rolle, Spiegelung), Plattenplatz, letzte Sicherung,
    verbundene Geräte. Nur was der Server schon weiß, kein Eingriff am Host.
  - Diagnosepaket als ZIP-Download (Verwaltung › Sicherung), von jedem
    Gerät mit Verwaltungsrolle: Zustand, Debug-Log, Transaktionsprotokoll,
    Drucker, Geräte, hängende Bestellungen/Druckaufträge, Einstellungen ohne
    Geheimnisse.
  - Stufe 2 (Temperatur, Dienste, Uhrzeit-Sync, Neustart/Herunterfahren am
    Gerät) nur bei Bedarf: braucht einen Helfer mit Rechten auf dem Host.
  - Keine Shell im Kiosk.
  - erledigt 2026-12-16 auf feature/verwaltung-mobil: Ampel (71ce43c) und
    Diagnosepaket (d6f1411). Offen bleibt nur Stufe 2, bei Bedarf.

- [ ] **USB-Drucker beim Einbinden eindeutig erkennen**
  Heute: `prosit-usb-drucker` legt je USB-Drucker eine Roh-Warteschlange
  `Hersteller_Modell_<Ende der Seriennummer>` an, der Agent meldet sie, und in
  Verwaltung → Geräte steht sie als Vorschlag `os:…` im Zielfeld. Welcher
  echte Drucker dahintersteht, sieht man nur am Namen. Der Testdruck geht
  erst nach Zuordnung und Neustart der Station. Bei zwei gleichen Druckern
  bleibt dann nur Raten oder Umstecken.
  Idee:
  - Knopf „Erkennen“ je gemeldeter Warteschlange. Der Agent druckt sofort
    einen kurzen Zettel mit dem Warteschlangennamen darauf, ohne Zuordnung
    und ohne Neustart.
  - In der Liste die Seriennummer ganz zeigen, damit man sie mit dem Typenschild
    vergleichen kann. Wenn möglich auch den USB-Anschluss.
  - Passt zum Punkt darüber: am Gerät selbst „meine Drucker“ sehen und zuordnen.

## Drucker

- [ ] **USB-Drucker an einer Kiosk-Station, die zugleich Server ist (oder nicht)**
  Offen seit 2026-12-16. So läuft es heute, egal ob das Gerät auch Server ist:
  - Das Geräteprofil hat „Agent“ an. `setup-station.sh` richtet auf dem Gerät
    CUPS, den Druck-Agenten und `prosit-usb-drucker` ein. Beim Einstecken legt
    udev die Roh-Warteschlange an, der Agent meldet sie an den Server.
  - Der Agent spricht immer über die VIP mit dem Server, auch auf einem Knoten
    wie prosit-b. Aufträge holt er für den Drucker, der ihm in der Verwaltung
    zugeordnet ist. Die Zuordnung hängt an diesem Gerät.
  - Server, Datenbank, Kiosk und Agent laufen dort nebeneinander, ohne dass sie
    voneinander wissen.
  Offene Fragen:
  - Fällt ein Knoten mit USB-Drucker aus, übernimmt ein anderer die Datenbank,
    der Drucker ist aber mit weg. Die Bons stauen sich als „wartend“, bis das
    Gerät wieder läuft. Der Ausweg wäre: Drucker umstecken, an einem anderen
    Gerät mit Agent neu zuordnen. Geht das schnell genug? Brauchen wir einen
    Knopf „Drucker umziehen“, der offene Bons mitnimmt?
  - Ein Netzwerkdrucker hat dieses Problem nicht. Bei Ausgabestellen, die
    nicht ausfallen dürfen, lieber Netzwerkdrucker empfehlen?
  - Der Windows-Küchen-PC (`setup-station.ps1`) hat keinen USB-Druckweg.
    Wird der gebraucht?
  - Eine reine Station ohne Server braucht zum Einrichten und zum Drucken
    die VIP. Ohne Server druckt sie nichts. Das ist so gewollt, sollte aber
    beim Aufbau klar sein.
  - Zusammen mit „USB-Drucker beim Einbinden eindeutig erkennen“ (oben)
    angehen: erkennen, zuordnen und umziehen am Gerät selbst.

- [x] **Bessere Fehlererklärungen bei Druckfehlern**
  Beispiel aus der Verwaltung:
  `Letzter Fehler: getaddrinfo ENOTFOUND prosit-print-C3F5BE.lan · 8 wartend ·
  Testdruck fehlgeschlagen: getaddrinfo ENOTFOUND prosit-print-C3F5BE.lan`
  Die rohe Systemmeldung stehen lassen, aber eine verständliche Erklärung
  und was zu tun ist danebenstellen. Hier etwa: „Der Name des Druckers ist
  im Netz nicht bekannt. Ist er an und im WLAN? Sonst die IP statt des
  Namens eintragen.“ Dasselbe für die anderen häufigen Fehler
  (Verbindung abgelehnt, Zeitüberschreitung, kein Papier …).
  - erledigt 2026-12-16: Unter der Rohmeldung steht in der Verwaltung und an
    der Ausgabestelle eine Erklärung mit dem nächsten Schritt
    (`apps/web/src/lib/druckFehler.ts`): Name unbekannt, Verbindung
    abgelehnt, Zeitüberschreitung, Netz nicht erreichbar, Abbruch beim
    Drucken, USB-Drucker nicht gefunden, USB-Druck abgebrochen.
  - offen: "Kein Papier" erkennt PROSIT nicht. Ein Netzwerk-Bondrucker
    nimmt die Daten auch ohne Papier an und meldet nichts zurück. Ginge nur
    über eine Statusabfrage an den Drucker (ESC/POS DLE EOT).

- [x] **Druckaufträge ganz löschen können, bis in die Warteschlange des Rechners**
  Anlass (19.12.2026, Festtag-Tests): Der Küchendrucker (EPSON TM-T70II per USB an
  prosit-b, über den Druck-Agenten) hing; 109 Test-Bons lagen danach in der
  CUPS-Warteschlange von prosit-b. Für PROSIT galten sie als gedruckt, weil der Agent
  sie schon an CUPS übergeben hatte. Leeren ging nur per ssh mit
  `sudo cancel -a EPSON_TM-T70II_890000`; am Windows-Küchen-PC wäre es der Spooler.
  Gewünscht in der Verwaltung, je Drucker:
  - „Wartende Aufträge löschen“ für die PROSIT-Warteschlange (wartend und verfallen),
    mit Anzahl und Rückfrage.
  - „Warteschlange am Gerät leeren“: Der Agent bekommt den Befehl und leert die
    Warteschlange des Betriebssystems (Linux: `cancel -a <Drucker>`, Windows:
    `Get-PrintJob | Remove-PrintJob`). Dafür braucht der Agent das Recht dazu,
    ohne allgemeines sudo.
  - Anzeige, wie viele Aufträge im Gerät stecken, damit man den Stau überhaupt sieht.
  - erledigt 2026-12-22: beide Knöpfe und die Anzahl in Verwaltung › Drucker. Gegen echtes
    CUPS geprüft. Offen: an einem Windows-Rechner und an einem echten hängenden Drucker
    ausprobieren. Stationen brauchen dafür den neuen Druck-Agenten.

- [ ] **Lasttest: echte Drucker sicher aussparen**
  Mit `--drucker aus` gingen die Test-Bons trotzdem an die echten Drucker der Ausgabestellen
  (Festtag-Tests 2026-12-19).

## Verwaltung

- [ ] **Einsatzbericht: Wie lief das System am Fest?**
  Konzept: `docs/konzept-telemetrie.md` (Entwurf, offene Fragen am Ende).
  Idee 2026-12-16. Heute gibt es: Auswertung mit Zubereitungszeit je Artikel
  und Treffsicherheit der Wartezeit-Schätzung, und den Messmodus (`?messen=1`)
  mit Antwortzeiten aus Gerätesicht, der aber nur im Speicher liegt und für
  Lasttests gedacht ist. Was fehlt, ist ein Bericht nach dem Einsatz.
  - Aus der Datenbank, auch rückwirkend aus jeder Sicherung: Bestellungen je
    Viertelstunde (Spitzenlast), Zeit von Bestellung bis Bon gedruckt (Median,
    langsamste 5 %), Druckwiederholungen und verfallene Bons, Zeit bis fertig
    und bis serviert je Ausgabestelle.
  - Neu mitschreiben (kleine Tabelle, alle 5 Min. eine Zeile je Knoten):
    Antwortzeiten des Servers (Median, langsamste 5 %), Fehlerquote, Zahl
    verbundener Geräte, Verbindungsabbrüche, Rollenwechsel/Failover.
  - Anzeige in Verwaltung › Auswertung als Verlauf über den Abend, dazu im
    Diagnosepaket.
  - Anfragezeiten der Clients (Wunsch 2026-12-16), darf den Betrieb auf keinen
    Fall bremsen. Plan: den vorhandenen Messmodus (`lib/messwerte.ts`) zum
    Dauerbetrieb ausbauen.
    - Messen kostet fast nichts: `fetchWithTimeout` nimmt schon heute zwei
      Zeitstempel je Anfrage.
    - Im Gerät zusammenfassen statt Einzelwerte: je Pfadmuster und 5 Minuten
      Anzahl, Fehler und Zeitklassen (unter 100 ms, 300 ms, 1 s, 3 s, darüber).
      Ein paar hundert Byte je Gerät.
    - Senden alle 5 Min. nur nebenbei: nicht, solange Bestellungen oder
      Zahlungen im Ausgang warten oder das Netz weg ist, kurze Zeitgrenze, kein
      Wiederholen. Geht es schief, fällt der Wert weg, nie die Bestellung.
    - Server: sammelt im Speicher, schreibt alle 5 Min. eine Zeile in eine
      eigene Tabelle (gespiegelt, übersteht Failover). Ist der Pool belegt,
      wird verworfen statt gewartet. Dazu die Zeit im Server selbst, damit
      man WLAN und Server auseinanderhalten kann.
    - Schalter in Verwaltung › Event, mit dem man es abstellen kann.
    - Vorher/nachher im Lasttest messen: gleiche Übung mit und ohne. Erst
      wenn kein Unterschied sichtbar ist, im Fest einschalten.

- [ ] **Logs im Cluster liegen je Knoten** (nach dem 19.12. umbauen)
  Gemeldet 2026-12-16: Am Cluster war eines der Logs leer, obwohl kurz vorher
  getestet wurde. Jeder Knoten hat seinen eigenen Server mit eigenen Logs. Was
  man herunterlädt, kommt vom Knoten, der gerade die VIP hat. Hat die VIP
  seit dem Test gewechselt (Neustart, Failover, Einschaltknopf), stehen die
  Einträge auf einem anderen Knoten. Dazu leerte bis 0280f1a jeder Neubau beim
  Einspielen die Logs.
  - Vor Ort prüfen: Liegt die Datei auf einem anderen Knoten
    (`docker exec … ls /app/logs`)?
  - Lösung: Transaktionsprotokoll in die Datenbank schreiben (wird gespiegelt,
    übersteht Failover). Debug-Log: Diagnosepaket sammelt die Logs aller
    Knoten ein, jeweils mit Knotennamen.

- [x] **Speisekarten-Einstellung übersichtlicher aufbauen**
  Umgesetzt auf Branch `feature/verwaltung-mobil` (2026-12-16) nach dem
  Mockup unten. Merge nach master nach der Weihnachtsfeier.
  Der Aufbau ist noch unübersichtlich, z. B. stehen die Komponenten mitten
  zwischen den Gerichten.
  Idee: Komponenten und Kategorien getrennt in einer eigenen Spalte.
  Vorher ein Mockup für eine einfachere Zuordnung und Erstellung der Karte.
  Mockup (2026-12-14): https://claude.ai/artifact/XrgZjoTPxxy2ZtBLzxdkTw
  (Übersicht mit drei Spalten und eigene Ansicht „Zuordnung offen“)
  Benennung vereinheitlicht (2026-12-14, Commit 944c52e):
  - überall „Artikel“ statt „Produkt“, „Zutat“ statt „Komponente“,
    „Ausgabestelle“ statt „Station“
  - Arten: Einzelartikel / Feste Zutaten / Zutaten nach Wahl / Zutat
    („Kombigericht“ fällt weg, weil auch Getränke wie Radler feste Zutaten haben)
  - Gerät mit Kiosk-Browser heißt „Kiosk-Gerät“, nicht mehr „Station“
  - englische Texte und die drei Handbücher sind nachgezogen
  - offen: Bildschirmfotos in docs/bilder zeigen noch die alten Texte;
    Skriptnamen (setup-station.sh, Station-einrichten.cmd) bleiben vorerst

- [x] **Verwaltung auf dem Handy und Desktop überarbeiten**
  Befund und Lösungsansätze: [konzept-verwaltung-mobil.md](konzept-verwaltung-mobil.md)
  Umgesetzt auf Branch `feature/verwaltung-mobil` (2026-12-16), Merge nach
  master nach der Weihnachtsfeier:
  - Navigation: Seitenleiste ab 768 px, auf dem Handy Kacheln in drei Gruppen.
  - Speisekarte: Bereiche, Liste, Editor nebeneinander; „Zuordnung offen“
    als Karten.
  - Personal und Räume: Zeile antippen statt kleiner Knöpfe.
  - Erklärtexte rechts in „So funktioniert's“ ab 1280 px, darunter per ⓘ.
  - Bon-Layout: Vorschau neben den Einstellungen, Feldhinweise per ⓘ.
  - Handybreiten-Prüfung (e2e) über alle Verwaltungsseiten.
  - offen: Bildschirmfotos in docs/bilder und Handbücher zeigen noch die
    alte Reiterleiste und Speisekarte.

- [x] **Auswertung nach Bereichen gruppieren**
  Gewünscht (Christoph, 2026-12-20): Die Auswertung soll nach den einzelnen
  Bereichen gruppiert sein.
  Heute (`apps/web/src/routes/(verwaltung)/verwaltung/auswertung/+page.svelte`):
  Erlös gibt es je Kategorie und je Artikel. Mengen, Restmengen und
  Durchlaufzeiten sind aber je eine lange flache Liste über alle Artikel;
  Kategorie bzw. Ausgabestelle steht nur als Spalte daneben.
  Idee: Diese Listen in Abschnitte je Bereich aufteilen, mit Zwischensumme
  je Abschnitt, auf- und zuklappbar.
  Offen: Was ein „Bereich“ ist, die Ausgabestelle (Grill, Küche, Ausschank …)
  oder die Kategorie, und ob man zwischen beidem umschalten können soll.
  - erledigt 2026-12-22: umschaltbar zwischen Kategorie und Ausgabestelle,
    für Mengen, Restmengen und Durchlaufzeiten. Je Bereich ein Stand
    (Stückzahl, Zahl der knappen Artikel, längste Dauer), einzeln oder alle
    zusammen zuklappbar.

## Bedienung

- [x] **Zusammengestellte Artikel im Warenkorb bearbeiten**
  Gemeldet 2026-12-16: Einen zusammenstellbaren Artikel (z. B. Cocktail
  nach Wahl) kann man im Warenkorb nicht mehr ändern, nur neu anlegen.
  Dazu gehört, was das Minus an der Kachel bei verschieden
  zusammengestellten Einheiten tut: Heute nimmt es eine Einheit der
  zuletzt angelegten Zusammenstellung weg (`removeUnit` in
  `apps/web/src/lib/cart.ts`), und der Hinweis oben sagt nur „Cocktail −1“,
  nicht welche. Idee: Bei mehreren Zusammenstellungen nennt der Hinweis
  die Zutaten, oder das Minus öffnet eine kurze Auswahl, welche weg soll.
  - erledigt 2026-12-16: Im Bearbeiten-Dialog "Zutaten ändern" (bei
    mehreren Einheiten standardmäßig nur eine), der rote Hinweis nach dem
    Minus nennt die Zutaten, z. B. "Cocktail nach Wahl (Rum) −1".

## Installation

- [x] **Docker-Logs der Container begrenzen**
  Gefunden 2026-12-16: Docker schreibt jede Ausgabe von Server, Patroni usw.
  zusätzlich in sein eigenes Container-Log, ohne Größengrenze (kein
  `logging:` in den Compose-Dateien, keine `daemon.json`). Bei der VdK-Feier
  1,1–1,5 MB Patroni-Log je Knoten in wenigen Stunden. Wird beim Neuanlegen
  des Containers geleert, wächst bei monatelangem Durchlaufen aber ohne Ende.
  - Lösung: je Dienst `logging: { driver: json-file, options: { max-size: 10m,
    max-file: '3' } }` in den Compose-Dateien, wirksam beim nächsten
    Einspielen. Alternativ einmal in `/etc/docker/daemon.json` per
    knoten-setup.sh.
  - Die Plattenanzeige der Server-Ampel würde ein Volllaufen melden.
  - erledigt 2026-12-22: höchstens 3 × 10 MB je Container in allen Compose-Dateien (`x-logging`).
    Wirkt, sobald ein Container neu angelegt wird.

- [ ] **Zeitzone bei der Installation einstellbar machen**
  Gefragt 2026-12-16. Heute steht Europe/Berlin fest an mehreren Stellen:
  `apps/server/src/zeit.ts` (Sicherungen, CSV, Aktionsprotokoll),
  `apps/server/src/printing/bonTexte.ts` (`BON_ZEITZONE`, Bons),
  `apps/web/vite.config.ts` (Build-Zeit in der Login-Maske),
  `infra/stick/autoinstall.yaml` und `infra/pxe/maschinen-erzeugen.sh`
  (Zeitzone der Knoten). Idee: eine Einstellung `PROSIT_ZEITZONE` in der
  `.env` (Standard Europe/Berlin), die Server, Build und PXE lesen; der
  Stick fragt sie im Installer ab oder übernimmt sie beim Erstellen.
  Aufwand grob ein halber bis ganzer Tag, davon das meiste für Stick und
  PXE und den Test auf echter Hardware. Code und Compose-Dateien sind
  eine Stunde. Nötig erst, wenn PROSIT außerhalb Deutschlands läuft.

## Öffentliches Repo

- [ ] **Eigene Domain und interne Adressen aus dem Repo nehmen**
  Seit das Repo öffentlich ist, steht `moehome.de` (`prosit.`, `prosit1.`,
  `demo.`) offen drin, z. B. in `infra/Caddyfile`, `infra/Caddyfile.demo`,
  `apps/web/vite.config.ts` (`allowedHosts`), `apps/web/Dockerfile`,
  `apps/server/src/zertifikat.ts`, den Handbüchern und den Lasttest-Dokus;
  dazu die Knotenadressen `prosit@10.10.10.11–13`.
  Kein Geheimnis (Scan vom 2026-12-16 fand keine Passwörter oder Schlüssel),
  aber Betriebsdetails. Lösung: im Repo nur `example.com`/Platzhalter, echte
  Werte in die `.env` der Knoten bzw. ein privates Betriebs-Repo. Die
  Historie behält die alten Werte; das ist hinnehmbar.
  Erst nach der Weihnachtsfeier 2026 umsetzen.
