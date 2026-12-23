<div align="center">

<img src="apps/web/static/icon-192.png" alt="PROSIT-Logo: weißer Bierkrug auf grünem Grund" width="88">

# PROSIT

**Offline-fähiges Bestellsystem für Vereinsfeste**

Bestellen am Handy, Ausgabe an Theke und Küche, Bondruck an jeder Station.<br>
Läuft auf einem eigenen Server im Fest-WLAN, ohne Internet und ohne App-Store.

[Funktionen](#funktionen) · [Installation](#installation) · [Dokumentation](#dokumentation) · [Entwicklung](#entwicklung) · [English](README.en.md)

<br>

<img src="docs/film/zusammenspiel.gif" alt="Eine Bestellung vom Handy bis zum Bon: Die Bedienung bestellt für Tisch 4, die Theke sieht die Bestellung sofort, hakt sie ab und druckt die Bons, am Handy erscheint der Status." width="900">

</div>

## Überblick

Auf einem Vereinsfest muss jede Bestellung genau einmal ankommen: Sie darf nicht verloren gehen, wenn das WLAN wegbricht, und nicht doppelt entstehen, wenn jemand zweimal tippt.

PROSIT speichert deshalb jede Bestellung zuerst auf dem Gerät und überträgt sie danach. Erst wenn der Server den Empfang bestätigt, gilt sie als gesendet. Bei einem Netzausfall arbeitet die Bedienung weiter, und das Gerät holt die Übertragung von selbst nach.

| Eigenschaft | Was das am Fest bedeutet |
|---|---|
| **Ohne Installation** | Läuft im Browser jedes aktuellen Smartphones, Tablets oder Rechners, auch auf privaten Handys der Helfer. |
| **Offline-fähig** | Startet und bestellt ohne Netz. Keine Bestellung geht verloren, keine kommt doppelt an. |
| **Echtzeit** | Theke, Küche und Bedienung sehen Änderungen sofort, ohne Neuladen. |
| **Bondruck** | Arbeitsbons, Abholscheine und Storno-Bons auf Netzwerk- und USB-Druckern, Layout frei gestaltbar. |
| **Kassieren** | Teilzahlung, Rückgeld, Trinkgeld, Sofortabrechnung und Direktverkauf am Tresen. |
| **Ausfallsicher** | Optional [drei Server im Verbund](#ausfallsicherer-betrieb): Fällt einer aus, übernimmt ein anderer von selbst. |

> [!IMPORTANT]
> PROSIT ist keine Registrierkasse. Kassenbuch, TSE und NFC sind bewusst nicht enthalten. Wer eine vollwertige Kasse braucht, ist zum Beispiel bei [OrderSprinter](https://www.ordersprinter.de/) richtig.

## Funktionen

<table>
<tr>
<td width="36%" valign="top">
<b>Bedienung</b><br>
Tisch wählen, Artikel antippen, prüfen, senden, kassieren.<br><br>
<img src="docs/film/bedienung.gif" alt="Bestellablauf am Handy" width="100%">
</td>
<td width="64%" valign="top">
<b>Ausgabe</b><br>
Bestellungen erscheinen live, je Tisch oder zusammengefasst. Abhaken druckt den Bon.<br><br>
<img src="docs/film/ausgabe.gif" alt="Ausgabe an der Theke mit Bondrucker" width="100%">
</td>
</tr>
</table>

Alle Funktionen im Einzelnen, nach Einsatzbereich:

<details>
<summary><b>Bedienung</b>: bestellen, ändern, Überblick behalten</summary>

- **Bestellen in wenigen Tipps:** Tisch aus der Liste oder per Zahlenfeld wählen, Artikel antippen, im Warenkorb prüfen, senden.
- **Schnellsuche:** Eine Buchstaben-Tastatur filtert die Speisekarte und bietet nur Buchstaben an, die noch zu einem Treffer führen.
- **Anmerkungen:** Häufige Anmerkungen schlägt das Gerät vor. Gilt eine nur für eine von drei Bratwürsten, wird die Position automatisch geteilt.
- **Zusammenstellbare Produkte:** Cocktails oder Mischgetränke entstehen am Tisch aus Zutaten. Diese stehen auf dem Bon und gehen vom Bestand ab.
- **Meine Bestellungen:** zeigt, was unterwegs, offen zu kassieren oder an der Station schon fertig ist.
- **Ändern und stornieren:** auch nach dem Senden und auch für einzelne Einheiten, mit Rückgabebetrag, falls schon bezahlt war.
- **Geführter Rundgang** für neue Helfer, anhand einer echten Bestellung.
- **Persönliche Einstellungen** je Person: Schriftgröße, Rückfrage vor dem Kassieren, Art der Tischauswahl.
- **Wartezeit-Schätzung** an der Artikel-Kachel (optional), abhängig davon, wie viel an der Station gerade wartet.

</details>

<details>
<summary><b>Ausgabe</b>: Theke, Küche, Grill</summary>

- **Automatische Aufteilung:** Jede Station sieht nur ihre Positionen einer Bestellung.
- **Zwei Sichten:** „Nach Tisch“ zum Austragen, „Insgesamt herzustellen“ zum Zubereiten, sortierbar nach Wartezeit, Anzahl oder Name.
- **Abhaken mit einem Tipp**, einzeln oder gesammelt, mit Bon für den Weg zum Tisch.
- **Druckzeitpunkt je Station:** Arbeitsbon beim Eingang oder Laufzettel bei Fertigstellung. Ein Änderungsfenster hält den Arbeitsbon kurz zurück, damit eine schnelle Korrektur keinen Zettel kostet.
- **Druckkontrolle:** Eine Position bleibt sichtbar, bis ihr Bon nachweislich gedruckt ist. Nachdruck mit einem Tipp.
- **Vorrang für Direktverkäufe** (optional), damit Gäste am Tresen nicht hinter großen Tischbestellungen warten.

</details>

<details>
<summary><b>Kassieren und Direktverkauf</b></summary>

- **Kassieren am Tisch:** einzelne Positionen oder Teilmengen, mit Rückgeldrechner und Trinkgeld.
- **Sofortabrechnung:** Der Zahldialog öffnet sich direkt nach dem Senden.
- **Sonderpreis oder Kulanz** je Position, wenn die Verwaltung es erlaubt.
- **Verkauf am Tresen:** ohne Tisch, mit Abholschein und großer Abholnummer.
- **Ausverkauf:** Der Bestand wird beim Buchen geprüft, auch bei gleichzeitigen Bestellungen. Die Bedienung wählt direkt einen Ersatzartikel und sieht einen fälligen Erstattungsbetrag.

</details>

<details>
<summary><b>Bons und Drucker</b></summary>

- **Bon-Editor mit Live-Vorschau:** Tisch, Artikel, Anmerkung, Preis, Uhrzeit, freie Texte, QR- und Strichcode, jeweils mit Größe, Auszeichnung und Ausrichtung. Vorschau und Druck nutzen denselben Code.
- **Papiersparende Vorlage** und Sammelzettel für ganze Runden („6× Bier“).
- **Eigene Layouts für den Direktverkauf:** Arbeitsbon und Abholschein.
- **Storno-Bons** werden automatisch gedruckt, wenn eine bereits gedruckte Position storniert wird.
- **Netzwerkdrucker** spricht der Server direkt an, **USB-Drucker** laufen über einen kleinen Druck-Agenten. Mit Testdruck.
- **Bon-Sprache** Deutsch oder Englisch, unabhängig von der App-Sprache.

</details>

<details>
<summary><b>Verwaltung und Betrieb</b></summary>

- **Einrichtung im Browser:** Speisekarte, Preise, Bestand, Räume, Tische, Stationen, Drucker, Personal und Bon-Layout.
- **Rechte je Person**, optional mit PIN, vom Server durchgesetzt.
- **Geräteprofile:** Geräte werden festen Rollen und Stationen zugeordnet, Druck-Agenten richten sich selbst ein.
- **Festprofil:** Die komplette Einrichtung lässt sich als Datei exportieren und beim nächsten Fest wieder einspielen.
- **Auswertung** nach Mengen, Erlösen und Kasseneingängen, dazu ein Protokoll aller Bestellungen, Stornos und Zahlungen.
- **Datensicherung** automatisch im Intervall, mit sichtbarem Status und Wiederherstellung auf einem frischen System.
- **Zentrale fürs Notebook:** mehrere Festsysteme im Blick, Festprofile zwischen ihnen übertragen.
- **Zweisprachig:** Deutsch und Englisch, wählbar pro Person.

</details>

### Mehrere Stationen gleichzeitig

Getränke gehen an die Theke, das Schnitzel an die Küche, die Bratwurstsemmel an den Grill. Jede Station druckt am eigenen Drucker, und die Bedienung sieht am Tisch, was schon fertig ist.

<div align="center">
<img src="docs/film/festbetrieb.gif" alt="Zwei Bedienungen bestellen gleichzeitig, Theke, Küche und Grill erhalten jeweils nur ihre Positionen und drucken eigene Bons." width="820">
</div>

## So arbeitet PROSIT

Eine Bestellung für Tisch 4 auf ihrem Weg vom Handy bis zum Bon. Gestrichelte Teile sind optional.

<img src="docs/bilder/schaubild.svg" alt="Schaubild: Eine Bestellung geht vom Handy über den Festserver aufgeteilt an Theke, Küche und Grill. Jede Station druckt ihren Bon, der Status kommt aufs Handy zurück. Am Server hängen außerdem POS-Kasse, Verwaltung und Datensicherung, optional ein Verbund aus drei Servern und die Zentrale am Notebook." width="100%">

## Ausfallsicherer Betrieb

Für Feste, bei denen ein Serverausfall nicht drin ist, laufen **drei Server im Verbund**. Alle Geräte nutzen weiter eine einzige Adresse und landen immer beim führenden Server.

<img src="docs/bilder/verbund.svg" alt="Drei Server im Verbund: Server 1 führt, 2 und 3 halten Kopien. Fällt Server 1 aus, übernimmt Server 2. Kehrt Server 1 zurück, wird er wieder Reserve." width="100%">

| Was passiert | Folge für das Fest |
|---|---|
| **Führender Server fällt aus** | Ein anderer übernimmt nach rund 20 Sekunden. Bestätigte Bestellungen bleiben erhalten, neue puffert das Handy. |
| **Ein Reserve-Server fällt aus** | Der Betrieb läuft ohne Unterbrechung weiter. |
| **Das Netz reißt auseinander** | Nur die Seite mit der Mehrheit nimmt Bestellungen an. Es entstehen nie zwei verschiedene Stände. |
| **Zwei Server fallen aus** | Der letzte nimmt nichts mehr an, bis jemand eingreift. Die Handys puffern weiter. |

**Warum drei und nicht zwei?** Zwei Server können nicht unterscheiden, ob der andere ausgefallen oder nur nicht erreichbar ist, und würden im Zweifel beide weiterschreiben. Bei drei entscheidet die Mehrheit.

**Was es braucht:** drei Rechner mit SSD und mindestens 4 GB RAM (besser 8 GB), per Kabel am selben Switch, möglichst mit USV. Es müssen keine zusätzlichen Geräte sein: Die Server können zugleich als Station mit Bildschirm an Theke oder Küche stehen.

**Wann ein Server genügt:** Für die meisten Feste reicht ein einzelner Festserver mit automatischer Datensicherung und einem vorbereiteten Ersatzgerät. Der Verbund ersetzt die Datensicherung nicht.

Einrichtung und Betrieb: [Installationshandbuch, Abschnitt 12](docs/handbuch-installation.md#12-ausbaustufe-drei-server-im-verbund)

## Installation

### Voraussetzungen

| Gerät | Anforderung | Einrichtung |
|---|---|---|
| **Festserver** | Ubuntu 24.04 oder Debian 12, 4 GB RAM, feste IP, zur Einrichtung einmalig Internet | Setup-Skript |
| **Handys** | aktueller Browser | keine |
| **Stationen** | Ubuntu 24.04 oder Raspberry Pi OS, Hostname wie im Geräteprofil | ein Befehl |
| **Windows-Station** | Windows 10 oder 11 mit Edge, für USB-Drucker Node.js | [Einrichtungsskript](docs/handbuch-installation.md#windows-kiosk-gerät-windows-1011-doppelklick) |
| **Netzwerkdrucker** | ESC/POS-Bondrucker (z. B. Epson TM-T20), feste IP | keine |

### 1. Server einrichten

```sh
sudo apt-get install -y git
sudo git clone https://github.com/moechr/PROSITv2.git /opt/prosit
sudo sh /opt/prosit/infra/server-setup.sh
```

Das Skript fragt nach Adresse, Zertifikat (die Vorgabe genügt für den Anfang) und Startdaten:

- **Demodaten:** ein vollständiges Beispielfest zum Ausprobieren. Anmeldung als **Christoph** mit allen Rechten.
- **Neue Einrichtung:** ein leeres Fest mit einem Verwalter. Vergib für ihn als Erstes unter *Verwaltung → Personal* eine PIN.

### 2. Handys verbinden

Im Fest-WLAN `https://<server-adresse>` öffnen, die Zertifikatswarnung bestätigen, anmelden und *Zum Startbildschirm hinzufügen* wählen. Danach startet die App auch offline.

### 3. Stationen aufstellen (optional)

Unter *Verwaltung → Geräte* ein Geräteprofil mit dem Hostnamen der Station anlegen, das Aufbaufenster öffnen und auf der Station ausführen:

```sh
curl -fsSL http://<server-adresse>:3000/setup-station.sh | sudo bash
```

Nach dem Neustart zeigt die Station ihre Ausgabe im Vollbild.

### Aktualisieren

```sh
sudo sh /opt/prosit/infra/update.sh
```

Vor dem ersten echten Einsatz: Das [Installationshandbuch](docs/handbuch-installation.md) beschreibt Zertifikate für private Handys, die eigene Speisekarte und die Checkliste für die Generalprobe.

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [Benutzerhandbuch](docs/handbuch-benutzer.md) | Bedienung, Ausgabe, Kasse und Verwaltung, mit Bildern |
| [Installationshandbuch](docs/handbuch-installation.md) | Vom leeren Rechner bis zum laufenden Fest, Generalprobe, Updates |
| [Technisches Handbuch](docs/handbuch-technik.md) | Abläufe, Datenwege und Betrieb |
| [Architektur](docs/architecture.md) | Entscheidungen und ihre Begründung |

## Entwicklung

Voraussetzungen: Node.js ab Version 18 und Docker.

```sh
# Datenbank
docker compose up -d

# Backend (erstes Terminal)
cd apps/server
cp .env.example .env
npm install && npm run migrate && npm run seed
npm run dev

# Frontend (zweites Terminal)
cd apps/web
cp .env.example .env
npm install
npm run dev -- --host
```

Die App läuft danach mit Demodaten unter `http://localhost:5183`.

<details>
<summary><b>Offline-Betrieb und Zugriff vom Handy testen</b></summary>

Den Service Worker gibt es nur im gebauten Stand:

```sh
cd apps/web && npm run build && node tools/start-prod.mts    # Port 4180
```

Für den Zugriff vom Handy in `apps/web/.env` bei `VITE_API_BASE_URL` die LAN-IP des Rechners statt `localhost` eintragen. Über `http://<lan-ip>` bleibt der Service Worker aus, weil der Browser dafür HTTPS verlangt (siehe Ebene 9 in der [Architektur](docs/architecture.md)).

</details>

### Technik

| Bereich | Eingesetzt |
|---|---|
| **Frontend** | SvelteKit 5, Vite, PWA mit Workbox und IndexedDB |
| **Backend** | Node.js, TypeScript, Fastify 5, Zod, Server-Sent Events |
| **Datenbank** | PostgreSQL mit SQL-Migrationen, optional Verbund mit Patroni und etcd |
| **Druck** | eigener ESC/POS-Renderer, gegen einen Emulator getestet |

### Projektstruktur

```text
apps/
  web/          Frontend: Bedienung, Ausgabe, POS-Kasse, Verwaltung
  server/       Backend: API, Echtzeit, Bestand, Druckwarteschlange
  print-agent/  Druck-Agent für USB-Drucker
  zentrale/     Einrichtung und Geräte-Zuordnung vom Notebook aus
docs/           Handbücher, Architektur, Bilder
infra/          Docker Compose, Caddy, Setup- und Update-Skripte
```

Jedes Projekt unter `apps/` hat eigene Abhängigkeiten und wird für sich gebaut. Die Animationen entstehen automatisiert aus der laufenden App, siehe [apps/web/film](apps/web/film/README.md).

## Lizenz

[MIT](LICENSE). PROSIT ist ein eigenständiges Projekt und nicht mit OrderSprinter verbunden.
