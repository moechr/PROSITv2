<div align="center">

# 🍻 PROSIT

**Das Bestellsystem für Vereinsfeste, das auch dann weiterläuft, wenn das WLAN im Festzelt aufgibt.**

Bedienung am Handy · Ausgabe an Theke und Küche · Bons auf dem Drucker · ganz ohne Zettelwirtschaft

<br>

<img src="docs/film/zusammenspiel.gif" alt="Anna bestellt am Handy für Tisch 4, die Bestellung erscheint sofort an der Theke, Anna kassiert, Peter hakt an der Theke ab, der Thekendrucker druckt die Bons und Anna sieht am Tisch: Getränke fertig, Küche in Arbeit" width="900">

<sub>Ein echter Durchlauf, keine Attrappe: Bestellen → sofort an der Theke → kassieren → abhaken und Bon drucken → Status am Tisch.</sub>

</div>

---

## Worum es geht

Auf einem Vereinsfest muss eine Bestellung genau einmal ankommen: nicht verloren gehen, wenn das WLAN wegbricht, und nicht doppelt, wenn jemand zweimal tippt. Genau darauf ist PROSIT gebaut.

**Jede Bestellung wird zuerst auf dem Gerät festgeschrieben und erst danach verschickt.** Das Gerät räumt erst auf, wenn der Server bestätigt hat. Geht das Netz zwischendurch verloren, arbeitet die Bedienung einfach weiter, und PROSIT schickt nach, sobald wieder Verbindung da ist.

PROSIT ist als Nachfolger des bisherigen OrderSprinter-Systems entstanden und ist bewusst schlank: kein Kassenbuch, keine TSE, kein NFC. Es ist ein verlässliches System für Bestellen, Küche, Theke und Bons.

## Was PROSIT kann

| | |
|---|---|
| 📶 **Offline-fest** | Die App startet ohne Netz, erklärt jeden Zustand verständlich und sendet von selbst nach. Keine Bestellung geht verloren, keine kommt doppelt an. |
| ⚡ **Echtzeit** | Theke, Küche und Bedienung sehen Änderungen sofort, per Server-Sent Events statt Dauerabfrage. |
| 🧾 **Drucken** | Arbeitsbons, Abholscheine und Storno-Bons auf Netzwerk- oder USB-Druckern. Die Bons stellst du im Baukasten mit Vorschau selbst zusammen, inklusive QR- und Strichcode. |
| 💶 **Kassieren** | Zahldialog mit Teilzahlung, Sofortabrechnung, Trinkgeld, eigener POS-Kasse und Direktverkauf. |
| 🥨 **Ausverkauft im Griff** | Bestand wird beim Buchen atomar geprüft, auch wenn zwei Leute gleichzeitig die letzte Brezel bestellen. Ersatzartikel und Rückerstattung gehen direkt in der Bestellung. |
| 🛠️ **Verwaltung** | Speisekarte, Tische, Stationen, Personal und Rechte, Geräte, Auswertung und Datensicherung, alles im Browser. |
| 🛡️ **Ausfallsicher** | Auf Wunsch ein Server-Paar mit Postgres-Replikation und automatischem Umschalten (keepalived), samt erprobter Ausfallübung. |
| 🌍 **Zweisprachig** | Deutsch und Englisch, wählbar pro Person. |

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
