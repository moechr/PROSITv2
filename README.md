<div align="center">

# 🍻 PROSIT

**Deutsch** · [English](README.en.md)

**Das Bestellsystem für Vereinsfeste, das auch dann weiterläuft, wenn das WLAN im Festzelt aufgibt.**

Bedienung am Handy · Ausgabe an Theke und Küche · Bons auf dem Drucker · keine handgeschriebenen Bestellzettel

<br>

<img src="docs/film/zusammenspiel.gif" alt="Anna bestellt am Handy für Tisch 4, die Bestellung erscheint sofort an der Theke, Anna kassiert, Peter hakt an der Theke ab, der Thekendrucker druckt die Bons und Anna sieht am Tisch: Getränke fertig, Küche in Arbeit" width="900">

<sub>Ein echter Durchlauf, keine Attrappe: Bestellen → sofort an der Theke → kassieren → abhaken und Bon drucken → Status am Tisch.</sub>

</div>

---

## Worum es geht

Auf einem Vereinsfest muss eine Bestellung genau einmal ankommen: nicht verloren gehen, wenn das WLAN wegbricht, und nicht doppelt, wenn jemand zweimal tippt. Genau darauf ist PROSIT gebaut.

**Jede Bestellung wird zuerst auf dem Gerät festgeschrieben und erst danach verschickt.** Das Gerät räumt erst auf, wenn der Server bestätigt hat. Geht das Netz zwischendurch verloren, arbeitet die Bedienung einfach weiter, und PROSIT schickt nach, sobald wieder Verbindung da ist.

PROSIT ist aus unseren Erfahrungen mit [OrderSprinter](https://www.ordersprinter.de/) entstanden und löst es bei uns ab. OrderSprinter ist eine umfangreiche Kassensoftware, die seit vielen Jahren gepflegt wird, und hat uns gezeigt, worauf es beim Bestellen im Festbetrieb ankommt. Wer eine vollwertige Kasse mit Kassenbuch und TSE braucht, ist dort richtig. PROSIT ist ein eigenständiges Projekt, nicht mit OrderSprinter verbunden, und bewusst schlanker: kein Kassenbuch, keine TSE, kein NFC. Es ist ein verlässliches System für Bestellen, Küche, Theke und Bons.

## Was PROSIT kann

| | |
|---|---|
| 📲 **Keine App nötig** | Die Bedienung braucht nichts zu installieren: PROSIT läuft im Browser jedes Smartphones, Tablets oder Rechners. Kein App-Store, kein App-Store-Konto, keine Updates auf dem Gerät. Auch private Handys der Helfer gehen sofort. Wer will, legt PROSIT mit zwei Tipps auf den Startbildschirm, dann sieht es aus und verhält sich wie eine App. |
| 📶 **Offline-fest** | Die App startet ohne Netz, erklärt jeden Zustand verständlich und sendet von selbst nach. Keine Bestellung geht verloren, keine kommt doppelt an. |
| ⚡ **Echtzeit** | Theke, Küche und Bedienung sehen Änderungen sofort, ohne Neuladen. |
| 🧾 **Drucken** | Arbeitsbons, Abholscheine und Storno-Bons auf Netzwerk- oder USB-Druckern, im Baukasten mit Vorschau selbst gestaltet. |
| 💶 **Kassieren** | Teilzahlung, Rückgeld, Trinkgeld, Sofortabrechnung, eigene POS-Kasse und Direktverkauf. |
| 🛡️ **Ausfallsicher** | Auf Wunsch ein Server-Paar mit Postgres-Replikation und automatischem Umschalten, samt erprobter Ausfallübung. |

### 📱 Für die Bedienung

- **Bestellen in wenigen Tipps:** Tisch aus der Liste oder per Zahlenfeld wählen, Artikel antippen, im Warenkorb prüfen, senden. Mehrfach tippen erhöht die Menge, alles liegt in Daumenreichweite.
- **Schnell finden statt lange blättern:** Eine eingeblendete Buchstaben-Tastatur filtert die Speisekarte. Sie bietet nur Buchstaben an, die noch zu einem Treffer führen.
- **Anmerkungen wie „ohne Zwiebeln“:** Häufige Anmerkungen schlägt das Gerät von selbst vor, je Artikel und allgemein. Gilt eine Anmerkung nur für eine von drei Bratwürsten, teilt PROSIT die Position automatisch.
- **Zusammenstellbare Produkte:** Cocktails, Mischgetränke oder Baukasten-Snacks werden am Tisch aus Zutaten zusammengestellt („2× Rum, Cola“). Die Zutaten stehen auf dem Bon und gehen vom Bestand ab.
- **Den Überblick behalten:** Unter „Meine Bestellungen“ zeigen Symbole, was noch unterwegs ist, was offen zu kassieren ist und was an den Ausgabestellen schon fertig ist.
- **Ändern und stornieren auch nach dem Senden:** Solange die Station die Position noch nicht sieht, lässt sie sich ändern. Danach geht stornieren, auch nur einzelne Einheiten („zwei von drei Bier zurück“), mit Rückgabebetrag, falls schon bezahlt war.
- **Doppelt tippen schadet nicht:** Der Senden-Knopf sperrt sich, eine Bestellung kommt nie zweimal an.
- **Einarbeitung ohne Schulung:** Ein geführter Rundgang zeigt neuen Helfern Schritt für Schritt eine echte Bestellung, vom Tisch bis zum Stornieren.
- **Persönlich einstellbar:** Schriftgröße, Rückfrage vor dem Kassieren und Tischauswahl merkt sich PROSIT je Person, nicht je Gerät.
- **Auf Wunsch eine Wartezeit-Schätzung** an der Artikel-Kachel („dauert normalerweise ~8 Min“). Sie berücksichtigt, wie viel an der Station gerade wartet.

### 🍺 Für Theke, Küche und Ausgabe

- **Jede Station sieht nur ihren Teil.** Eine Bestellung wird automatisch aufgeteilt: Getränke an die Theke, Essen an die Küche, Pizza an den Ofen.
- **Zwei Sichten auf dieselbe Arbeit:** „Nach Tisch“ zum Austragen und „Insgesamt herzustellen“ zum Zubereiten („jetzt 7× Currywurst“), sortierbar nach Wartezeit, Anzahl oder Name.
- **Abhaken mit einem Tipp**, einzeln oder alles auf einmal. Dabei druckt der Bon für den Laufweg zum Tisch.
- **Arbeitsbon beim Eingang oder Laufzettel bei Fertigstellung**, je Station wählbar. Ein Änderungsfenster hält den Bon kurz zurück, damit eine schnelle Korrektur der Bedienung keinen Zettel kostet.
- **Nichts geht unter:** Eine Position bleibt sichtbar, bis ihr Bon nachweislich gedruckt ist. Fehlt ein Zettel, druckt ein Tipp ihn nach.
- **Direktverkäufe auf Wunsch zuerst**, damit der wartende Gast am Tresen nicht hinter großen Tischbestellungen steht.

### 💶 Kassieren und Direktverkauf

- **Kassiert wird am Tisch:** einzelne Positionen oder Teilmengen („zwei von vier Bier“), Rückgeld wird ausgerechnet, auf Wunsch als Trinkgeld verbucht.
- **Sofortabrechnung:** Nach dem Senden geht der Zahldialog direkt auf, ein Schritt statt zwei.
- **Sonderpreis oder Kulanz** pro Position, wenn die Verwaltung das erlaubt.
- **POS-Kasse für den Tresen:** Verkauf ohne Tisch, mit Abholschein und großer Abholnummer, nach der die Ausgabe den Gast aufruft.
- **Ausverkauft im Griff:** Der Bestand wird beim Buchen geprüft, auch wenn zwei Leute gleichzeitig die letzte Brezel bestellen. Die Bedienung erfährt es sofort, wählt direkt einen Ersatzartikel und sieht bei schon bezahlten Positionen den Betrag zur Rückerstattung.

### 🧾 Bons und Drucker

- **Bon-Baukasten mit Live-Vorschau:** Tisch, Artikel, Anmerkung, Preis, Uhrzeit, freie Texte, QR- und Strichcode zusammenklicken, jeweils mit Größe, Fettdruck, invers, Unterstreichung und Ausrichtung. Die Vorschau nutzt denselben Code wie der echte Druck.
- **Papiersparender Arbeitsbon:** Tisch, Artikel und Anmerkung groß, alles andere klein in einer Zeile. Auf Wunsch kommt eine ganze Runde als Sammelzettel („6× Bier“).
- **Eigene Zettel für den Direktverkauf:** Arbeitsbon und Abholschein mit eigenem Layout.
- **Storno-Bons von selbst:** Wird eine schon gedruckte Position storniert, kommt ein deutlich markierter Storno-Zettel hinterher.
- **Netzwerk- und USB-Drucker:** Netzwerkdrucker spricht der Server direkt an, USB-Drucker hängen an einem kleinen Druck-Agenten. Ein Testdruck prüft jeden Drucker vorab.
- **Bon-Sprache Deutsch oder Englisch**, unabhängig von der Sprache der App.

### 🛠️ Verwaltung und Einrichtung

- **Alles im Browser:** Speisekarte mit Kategorien, Preisen und Bestand, Räume und Tische, Stationen, Drucker, Personal und das Bon-Layout.
- **Personal mit echten Rechten:** Je Person festlegen, welche Ansichten sie öffnen darf, optional mit PIN. Der Server setzt das durch.
- **Geräte vorbereiten:** Geräte lassen sich festen Rollen und Stationen zuordnen, Druck-Agenten richten sich automatisch ein.
- **Festprofil:** Die komplette Einrichtung als eine Datei exportieren und beim nächsten Fest oder auf einem anderen System wieder einspielen.
- **Auswertung** nach Mengen, Erlösen und Kasseneingängen, dazu ein Protokoll, wer was bestellt, storniert oder kassiert hat.
- **Zentrale fürs Notebook:** behält mehrere Festsysteme im Blick und überträgt Festprofile zwischen ihnen.

### 🛡️ Betrieb und Sicherheit

- **Läuft im eigenen Fest-WLAN**, ein Internetzugang ist am Festtag nicht nötig.
- **Automatische Datensicherung** im Intervall, mit sichtbarem Status. Eine vollständige Sicherung lässt sich herunterladen und auf einem frischen System wiederherstellen.
- **Ausfallsicherer Betrieb** mit zwei Servern auf Wunsch: Fällt einer aus, übernimmt der andere mit allen Daten.
- **Einrichtung in einer Viertelstunde** mit Einrichtungs- und Update-Skript. Updates spielen Datenbank-Änderungen beim Start selbst ein.
- **Zweisprachig:** Deutsch und Englisch, wählbar pro Person.

## So fühlt es sich an

<table>
<tr>
<td width="38%" valign="top">

### 📱 Bedienung

Tisch wählen, Artikel antippen, Bon prüfen, senden, auf Wunsch sofort kassieren. Alles mit dem Daumen erreichbar, als App auf dem Startbildschirm, auch ohne Netz.

<img src="docs/film/bedienung.gif" alt="Bestellablauf am Handy: Tisch wählen, Artikel antippen, Bon prüfen und senden, kassieren, Status am Tisch" width="100%">

</td>
<td width="62%" valign="top">

### 🍺 Ausgabe

Neue Bestellungen erscheinen ohne Neuladen an Theke, Küche oder Pizza-Ofen, je Tisch oder zusammengefasst („4× Bier“). Ein Tipp hakt ab und druckt den Bon.

<img src="docs/film/ausgabe.gif" alt="Ausgabe an der Theke: eine neue Bestellung für Tisch 4 erscheint live, wird mit einem Tipp abgehakt und der Thekendrucker druckt die Bons" width="100%">

</td>
</tr>
</table>

### 🎪 Ein ganzes Fest auf einmal

Mehrere Bedienungen, mehrere Ausgabestellen, jede mit eigenem Drucker. Jede Bestellung wird automatisch aufgeteilt: Getränke gehen an die Theke, das Schnitzel an die Küche, die Pizza an den Pizza-Ofen. Jede Station sieht nur ihren Teil, druckt ihre Bons am eigenen Drucker, und die Bedienung sieht am Tisch, was schon fertig ist.

<div align="center">
<img src="docs/film/festbetrieb.gif" alt="Anna im Festzelt und Hermine im Biergarten bestellen gleichzeitig. Theke, Küche und Pizza-Ofen bekommen jeweils nur ihre Positionen, haken sie ab, und Thekendrucker, Küchendrucker und Pizzadrucker drucken die passenden Bons. Am Ende zeigt jedes Handy pro Station fertig oder in Arbeit." width="820">
</div>

## So hängt alles zusammen

Ein Server im eigenen Fest-WLAN, drumherum so viele Geräte, wie das Fest braucht. Internet ist am Festtag nicht nötig. Gestrichelt ist, was du nur bei Bedarf dazunimmst.

```mermaid
flowchart LR
    subgraph handys["📱 Bedienung"]
        H1["Handy<br/>bestellen · kassieren<br/><i>auch offline</i>"]
        H2["Handy<br/>Status am Tisch"]
    end

    subgraph kasse["💶 Kasse"]
        K["Tablet / PC<br/>POS-Kasse · Direktverkauf"]
    end

    S(("🖥️ Festserver<br/>Datenbank · App<br/>Bon-Druck · Sicherung"))

    subgraph stationen["🍺 Ausgabestellen"]
        T["Theke<br/>Kiosk-Bildschirm"]
        KU["Küche<br/>Kiosk-Bildschirm"]
        P["Pizza-Ofen<br/>Kiosk-Bildschirm"]
    end

    subgraph drucker["🧾 Bondrucker"]
        UD["USB-Drucker<br/>an der Station"]
        ND["Netzwerkdrucker"]
    end

    NB["💻 Notebook<br/>Werkbank + Zentrale<br/>Fest vorbereiten"]
    HA["🛡️ zweiter Server<br/>springt bei Ausfall ein"]
    USB["💾 USB-Stick<br/>automatische Sicherung"]

    H1 & H2 <-->|"WLAN"| S
    K <--> S
    S <-->|"live"| T & KU & P
    T -->|"Druck-Agent"| UD
    S -->|"direkt"| ND
    NB -.->|"Festprofil"| S
    S -.->|"Replikation"| HA
    S -.-> USB

    classDef server fill:#ffd166,stroke:#b8860b,stroke-width:3px,color:#000
    classDef handy fill:#90e0ef,stroke:#0077b6,color:#000
    classDef kasse fill:#b7e4c7,stroke:#2d6a4f,color:#000
    classDef station fill:#ffadad,stroke:#c1121f,color:#000
    classDef druck fill:#e0e0e0,stroke:#555,color:#000
    classDef extra fill:#e9d5ff,stroke:#7b2cbf,stroke-dasharray:5 5,color:#000
    class S server
    class H1,H2 handy
    class K kasse
    class T,KU,P station
    class UD,ND druck
    class NB,HA,USB extra
```

## Schnellstart: Festserver in einer Viertelstunde

### Was wo installiert wird

| Gerät | Was du brauchst | Was du installierst |
|---|---|---|
| 🖥️ **Festserver** | Ubuntu 24.04 oder Debian 12 (NUC o. Ä., 4 GB RAM), feste IP im Fest-WLAN, zur Einrichtung einmal Internet | nur `git`, den Rest (Docker, Datenbank, Zeitserver) erledigt das Setup-Skript |
| 📱 **Handys der Bedienungen** | beliebiges Smartphone mit aktuellem Browser | **nichts**: Adresse öffnen, *Zum Startbildschirm hinzufügen* |
| 🍺 **Stationen** (Theke, Küche, Kasse, USB-Drucker) | Ubuntu 24.04 oder Raspberry Pi OS (Lite genügt), frisch installiert, Hostname = Name des Geräteprofils | **nichts von Hand**: ein Befehl holt Kiosk-Browser, Druck-Agent, Node.js und CUPS vom Server |
| 🪟 **Windows-Station** | Windows mit Edge, für USB-Drucker Node.js | Edge im Kiosk-Modus, Druck-Agent von Hand, siehe [Handbuch](docs/handbuch-installation.md#windows-station-von-hand) |
| 🧾 **Netzwerkdrucker** | ESC/POS-Bondrucker (Epson TM-T20 o. Ä.) mit fester IP | nichts, der Server druckt direkt |

### In drei Schritten

**1. Server einrichten.**

```sh
sudo apt-get install -y git
sudo git clone https://github.com/moechr/PROSITv2.git /opt/prosit
sudo sh /opt/prosit/infra/server-setup.sh
```

Das Skript fragt nach der Adresse (z. B. `192.168.178.50`), dem Zertifikat (Vorgabe `1 = eigenes` passt zum Loslegen) und womit PROSIT starten soll:

- **1 = Demodaten:** ein komplettes kleines Fest zum Ausprobieren mit Speisekarte, Tischen, Theke, Küche, Pizza-Ofen und Personal. Anmelden als **Christoph**, der darf alles.
- **2 = neue Einrichtung:** ein leeres Fest mit einem Verwalter, dessen Namen du angibst. Speisekarte, Tische, Personal und Drucker legst du dann selbst in der Verwaltung an. Als Erstes dort unter *Personal* einen PIN für den Verwalter setzen.

**2. Handys verbinden.** Im Fest-WLAN `https://<server-adresse>` öffnen, die Zertifikatswarnung einmal bestätigen, anmelden und *Zum Startbildschirm hinzufügen*. Ab dann läuft die App auch offline.

**3. Stationen aufstellen** (optional). In der Verwaltung → *Geräte* je Station ein Geräteprofil mit ihrem Hostnamen anlegen und das Aufbaufenster öffnen, dann auf der Station:

```sh
curl -fsSL http://<server-adresse>:3000/setup-station.sh | sudo bash
```

Nach dem Neustart zeigt die Station im Vollbild ihre Ausgabe, ein USB-Drucker daneben druckt mit.

**Aktualisieren** später mit `sudo sh /opt/prosit/infra/update.sh`.

Für das echte Fest mit eigener Speisekarte, echtem Zertifikat für private Handys und Generalprobe-Checkliste: **[Installation und Ausrollen](docs/handbuch-installation.md)**.

## Ausprobieren auf dem eigenen Rechner

Zum Entwickeln oder Reinschnuppern ohne eigenen Server:

Du brauchst Node.js ≥ 18 und Docker (für Postgres).

```sh
docker compose up -d                       # Postgres
cd apps/server && cp .env.example .env && npm install && npm run migrate && npm run seed && npm run dev
cd apps/web    && cp .env.example .env && npm install && npm run dev -- --host
```

Danach im Browser `http://localhost:5183` öffnen. Die Demodaten bringen ein komplettes kleines Fest mit: Festzelt und Biergarten, Getränke, Gerichte, Pizzen, eine Cocktail-Karte sowie die Stationen Theke, Küche und Pizza-Ofen.

<details>
<summary><b>Offline testen, am Handy testen</b></summary>

Für alles rund um **Offline** reicht `npm run dev` nicht, denn den Service Worker gibt es nur im gebauten Stand:

```sh
cd apps/web && npm run build && node tools/start-prod.mts    # eigener Port, Vorgabe 4180
```

`--host` ist nötig, um vom Handy im selben Netz zuzugreifen. Trag dafür in `apps/web/.env` die LAN-IP dieses Rechners statt `localhost` in `VITE_API_BASE_URL` ein. Wichtig: `http://<lan-ip>:<port>` ist kein „secure context“. Service Worker bleiben dort aus (siehe Ebene 9 in der Architekturdoku), für die UUID-Erzeugung gibt es einen Fallback (`src/lib/id.ts`).

</details>

## Dokumentation

- 📘 **[Benutzerhandbuch](docs/handbuch-benutzer.md)**: Bedienung, Ausgabe, Kasse und Verwaltung, mit Bildern.
- 🚀 **[Installation und Ausrollen](docs/handbuch-installation.md)**: vom leeren Rechner bis zum laufenden Fest, Checkliste für die Generalprobe, Updates.
- 🔧 **[Technisches Handbuch](docs/handbuch-technik.md)**: wie das System funktioniert, also Abläufe, Datenwege und Betrieb.
- 🧭 **[Architektur](docs/architecture.md)**: das Entscheidungs-Logbuch, also *warum* es so gebaut ist und was bewusst weggelassen wurde.

## Unter der Haube

- **Frontend:** SvelteKit 5 (Runes) + Vite, als PWA mit Workbox und IndexedDB (`idb`) für die Offline-Outbox
- **Backend:** Node.js + TypeScript + Fastify 5 + Zod, mit signierten Tokens, die auch offline gültig sind
- **Datenbank:** Postgres, Migrationen als nummerierte SQL-Dateien, Streaming-Replikation für das Server-Paar
- **Druck:** eigener ESC/POS-Renderer, geprüft gegen einen ESC/POS-Emulator statt gegen Hardware

```
apps/
  web/          SvelteKit-Frontend (Bedien-PWA, Ausgabestellen, POS-Kasse, Verwaltung)
  server/       Fastify-Backend (API, SSE, Idempotenz, Bestand, Druckwarteschlange)
  print-agent/  Node-Prozess am Rechner mit dem Drucker (USB/lokal)
  zentrale/     Einrichtung und Geräte-Zuordnung vom Notebook aus
docs/           Handbücher, Architektur, Bilder und Animationen
infra/          Docker-Compose, Caddy, Server-Paar (ha-*.sh)
```

Die Projekte unter `apps/` haben bewusst **keine** npm-Workspaces. Jedes hat eigene Abhängigkeiten und wird für sich gebaut.

<sub>Die Animationen oben sind nicht von Hand aufgenommen. Sie werden aus der laufenden App gedreht und lassen sich nach jedem Umbau neu erzeugen, siehe [apps/web/film/README.md](apps/web/film/README.md).</sub>

## Lizenz

PROSIT steht unter der [MIT-Lizenz](LICENSE): Du darfst es frei nutzen, verändern und weitergeben, auch für dein eigenes Vereinsfest.
