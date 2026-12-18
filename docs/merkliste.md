# Merkliste

Offene Punkte, die noch nicht eingeplant sind. Erledigtes wird gestrichen oder entfernt.

## Kiosk

- [ ] **Ordentliche Touch-Tastatur für die Kiosk-Anwendungen**
  Stand: Es gibt eine eigene Bildschirmtastatur in der Web-App, weil der
  Kiosk-Compositor (cage) keine System-Tastatur zulässt.
  - Logik: `apps/web/src/lib/bildschirmtastatur.ts`
  - Oberfläche: `apps/web/src/lib/components/Bildschirmtastatur.svelte`
  - Einbindung: `apps/web/src/lib/kiosk.svelte.ts`

  Noch festzuhalten: Was an der jetzigen Tastatur im Betrieb stört.

- [ ] **Server-Infos und Verwaltung am Kiosk/Server-Gerät selbst**
  Wenn ein Gerät Kiosk und Server zugleich ist, soll man direkt davor sehen
  und erledigen können, was dieses Gerät betrifft:
  - In der Verwaltung unter Geräte (`apps/web/src/routes/(verwaltung)/verwaltung/geraete/`)
    erkennbar machen, welcher Server das Gerät ist, vor dem man steht, und
    wie es ihm geht (Zustand im Cluster, Dienste, Plattenplatz o. Ä.).
  - Von dort aus mehr verwalten, z. B. die Druckereinrichtung für dieses Gerät.
  - Eventuell eine Shell am Gerät öffnen.

  Offen: Wer darf das (nur Admin-PIN?), und ob eine Shell im Kiosk vertretbar
  ist oder besser nur ein festes Menü mit Diagnose-Aktionen.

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

- [ ] **Bessere Fehlererklärungen bei Druckfehlern**
  Beispiel aus der Verwaltung:
  `Letzter Fehler: getaddrinfo ENOTFOUND prosit-print-C3F5BE.lan · 8 wartend ·
  Testdruck fehlgeschlagen: getaddrinfo ENOTFOUND prosit-print-C3F5BE.lan`
  Die rohe Systemmeldung stehen lassen, aber eine verständliche Erklärung
  und was zu tun ist danebenstellen. Hier etwa: „Der Name des Druckers ist
  im Netz nicht bekannt. Ist er an und im WLAN? Sonst die IP statt des
  Namens eintragen.“ Dasselbe für die anderen häufigen Fehler
  (Verbindung abgelehnt, Zeitüberschreitung, kein Papier …).

## Verwaltung

- [ ] **Speisekarten-Einstellung übersichtlicher aufbauen**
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
  Erst nach der Weihnachtsfeier 2026 umsetzen.

- [ ] **Verwaltung auf dem Handy und Desktop überarbeiten**
  Auf dem Handy verschwinden in der Speisekarte die Artikelnamen, Personal
  und Räume sind gequetscht, die Reiterleiste ist kaum bedienbar.
  Befund und Lösungsansätze: [konzept-verwaltung-mobil.md](konzept-verwaltung-mobil.md)
  Erst nach der Weihnachtsfeier 2026, zusammen mit dem Speisekarten-Umbau.

## Bedienung

- [ ] **Buchstaben-Suche: QWERTZ-Tastatur zerfällt, wenn Umlaute vorkommen**
  Ursache (gefunden 2026-12-16): In `ProduktSchnellsuche.svelte` hat jede
  Taste eine feste Breite von 1/9 der Zeile (`flex: 0 0 calc((100% - 8 *
  gap) / 9)`, mit `flex-wrap: wrap`). Der Kommentar dort nimmt an, die
  dichteste Zeile habe neun Tasten. Mit Umlauten stimmt das nicht:
  `QWERTZ_ROWS` in `produktsuche.ts` hat oben `QWERTZUIOPÜ` und in der Mitte
  `ASDFGHJKLÖÄ`, also bis zu elf Tasten. Ab der zehnten bricht die Reihe um,
  und Ü, Ö, Ä landen einzeln in einer eigenen Zeile. Ohne Umlaute fällt es
  meist nicht auf, weil Q, X, Y auf Speisekarten selten vorkommen und die
  Reihen dann bei neun bleiben.
  Bevorzugte Lösung (Christoph, 2026-12-16): keine Umlaut-Tasten mehr.
  - Ä, Ö, Ü zählen beim Suchen als A, O, U, ß als SS. „WU“ findet dann
    „Würstchen“.
  - Wer den Umlaut in der Speisekarte ausschreibt („Wuerstchen“), wird
    genauso gefunden: Jedes Wort zusätzlich in einer Form mit AE/OE/UE → A/O/U
    ablegen und auf beide prüfen. „Bauer“ bleibt dabei über BAUE… findbar.
  - Damit die Bedienung es weiß: auf U, O, A klein Ü, Ö, Ä mit anzeigen.
  - Die Hervorhebung des Treffers (`segmente`) muss dieselbe Umwandlung
    kennen.
  - Die längste Reihe hat dann zehn Tasten (QWERTZUIOP, wenn ein Q vorkommt,
    z. B. „Quiche“). Spaltenzahl deshalb aus der längsten gezeigten Reihe
    berechnen statt fest neun, und nicht umbrechen.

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
