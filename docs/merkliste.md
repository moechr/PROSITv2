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

## Verwaltung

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
