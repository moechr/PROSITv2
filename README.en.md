<div align="center">

# 🍻 PROSIT

[Deutsch](README.md) · **English**

**The ordering system for club festivals that keeps running even when the Wi-Fi in the beer tent gives up.**

Waitstaff on their phones · stations at bar and kitchen · tickets on the printer · no more handwritten order slips

<br>

<img src="docs/film/zusammenspiel.gif" alt="Anna orders on her phone for table 4, the order appears instantly at the bar, Anna takes payment, Peter checks it off at the bar, the bar printer prints the tickets and Anna sees at the table: drinks ready, kitchen in progress" width="900">

<sub>A real run, not a mock-up: order → instantly at the bar → take payment → check off and print the ticket → status at the table. (The demo shows the German interface; PROSIT is fully available in English too.)</sub>

</div>

---

## What it's about

At a club festival, an order has to arrive exactly once: it must not get lost when the Wi-Fi drops, and it must not arrive twice when someone taps twice. That is exactly what PROSIT is built for.

**Every order is first stored on the device and only then sent.** The device only clears it once the server has confirmed it. If the network drops in between, the waitstaff simply keep working, and PROSIT resends as soon as the connection is back.

PROSIT grew out of our experience with [OrderSprinter](https://www.ordersprinter.de/) and replaces it for us. OrderSprinter is a comprehensive point-of-sale system that has been maintained for many years, and it showed us what matters when taking orders at a busy festival. If you need a full cash register with a cash ledger and a fiscal signing unit (TSE), that is the place to go. PROSIT is an independent project, not affiliated with OrderSprinter, and deliberately leaner: no cash ledger, no TSE, no NFC. It is a dependable system for ordering, kitchen, bar and tickets.

## What PROSIT can do

| | |
|---|---|
| 📲 **No app needed** | Waitstaff install nothing: PROSIT runs in the browser of any smartphone, tablet or computer. No app store, no app store account, no updates on the device. Helpers' private phones work right away. If you like, add PROSIT to the home screen with two taps, and it looks and behaves like an app. |
| 📶 **Offline-proof** | The app starts without a network, explains every state in plain words and resends on its own. No order gets lost, none arrives twice. |
| ⚡ **Real time** | Bar, kitchen and waitstaff see changes instantly, without reloading. |
| 🧾 **Printing** | Work tickets, pickup slips and cancellation tickets on network or USB printers, designed yourself in a block editor with preview. |
| 💶 **Taking payment** | Partial payment, change, tips, pay-on-send, a dedicated POS till and counter sales. |
| 🛡️ **Fail-safe** | Optionally a server pair with Postgres replication and automatic failover, including a tested failover drill. |

### 📱 For the waitstaff

- **Order in a few taps:** pick a table from the list or via the number pad, tap items, check the cart, send. Tapping again raises the quantity, and everything is within thumb's reach.
- **Find fast instead of scrolling:** an on-screen letter keyboard filters the menu. It only offers letters that still lead to a match.
- **Notes like "no onions":** the device suggests frequent notes on its own, per item and in general. If a note applies to only one of three bratwursts, PROSIT splits the line automatically.
- **Build-your-own products:** cocktails, mixed drinks or snack combos are put together at the table from ingredients ("2× rum, cola"). The ingredients appear on the ticket and are deducted from stock.
- **Keep track:** under "My orders", icons show what is still on its way, what is still to be paid and what the stations have already finished.
- **Change and cancel even after sending:** as long as the station has not seen a line yet, it can be changed. After that it can be cancelled, even single units ("two of three beers back"), with the refund amount if it was already paid.
- **Double taps do no harm:** the send button locks itself, and an order never arrives twice.
- **Onboarding without training:** a guided tour walks new helpers step by step through a real order, from the table all the way to cancelling.
- **Personal settings:** PROSIT remembers font size, confirmation before payment and table selection per person, not per device.
- **Optional wait-time estimate** on the item tile ("usually takes ~8 min"). It takes into account how much is currently waiting at the station.

### 🍺 For bar, kitchen and pickup

- **Every station sees only its part.** An order is split automatically: drinks to the bar, food to the kitchen, pizza to the oven.
- **Two views of the same work:** "By table" for serving and "Total to make" for cooking ("7× currywurst now"), sortable by wait time, quantity or name.
- **Check off with one tap**, one by one or all at once. The ticket prints for the walk to the table.
- **Work ticket on arrival or runner slip on completion**, selectable per station. A change window briefly holds back the ticket, so a quick correction by the waitstaff doesn't cost a slip.
- **Nothing gets lost:** a line stays visible until its ticket has verifiably been printed. If a slip is missing, one tap reprints it.
- **Counter sales first, if you like**, so the guest waiting at the counter doesn't queue behind big table orders.

### 💶 Payment and counter sales

- **Payment happens at the table:** single lines or partial quantities ("two of four beers"), change is calculated and can be booked as a tip.
- **Pay-on-send:** after sending, the payment dialog opens right away, one step instead of two.
- **Special price or goodwill discount** per line, if the admin allows it.
- **POS till for the counter:** sales without a table, with a pickup slip and a big pickup number that the pickup point calls out.
- **Sold out under control:** stock is checked when booking, even when two people order the last pretzel at the same time. The waitstaff learn about it instantly, pick a replacement right away and see the refund amount for lines already paid.

### 🧾 Tickets and printers

- **Ticket builder with live preview:** click together table, item, note, price, time, free text, QR codes and barcodes, each with size, bold, inverse, underline and alignment. The preview uses the same code as the real print.
- **Paper-saving work ticket:** table, item and note large, everything else small on one line. Optionally a whole round comes as one combined slip ("6× beer").
- **Separate slips for counter sales:** work ticket and pickup slip with their own layout.
- **Cancellation tickets on their own:** if an already printed line is cancelled, a clearly marked cancellation slip follows.
- **Network and USB printers:** the server talks to network printers directly, USB printers hang off a small print agent. A test print checks every printer beforehand.
- **Ticket language German or English**, independent of the app language.

### 🛠️ Administration and setup

- **Everything in the browser:** menu with categories, prices and stock, rooms and tables, stations, printers, staff and the ticket layout.
- **Staff with real permissions:** decide per person which views they may open, optionally with a PIN. The server enforces it.
- **Prepare devices:** devices can be assigned to fixed roles and stations, print agents set themselves up automatically.
- **Festival profile:** export the complete setup as one file and import it again at the next festival or on another system.
- **Reports** on quantities, revenue and cash received, plus a log of who ordered, cancelled or took payment for what.
- **Control centre for the laptop:** keeps an eye on several festival systems and transfers festival profiles between them.

### 🛡️ Operations and security

- **Runs on your own festival Wi-Fi**, no internet access needed on the day.
- **Automatic backups** at intervals, with visible status. A full backup can be downloaded and restored on a fresh system.
- **Fail-safe operation** with two servers if you like: if one fails, the other takes over with all data.
- **Set up in fifteen minutes** with a setup and update script. Updates apply database changes on startup by themselves.
- **Bilingual:** German and English, selectable per person.

## What it feels like

<table>
<tr>
<td width="38%" valign="top">

### 📱 Waitstaff

Pick a table, tap items, check the order, send, and take payment right away if you like. Everything within thumb's reach, as an app on the home screen, even without a network.

<img src="docs/film/bedienung.gif" alt="Ordering on the phone: pick a table, tap items, check and send the order, take payment, status at the table" width="100%">

</td>
<td width="62%" valign="top">

### 🍺 Stations

New orders appear without reloading at the bar, kitchen or pizza oven, per table or combined ("4× beer"). One tap checks it off and prints the ticket.

<img src="docs/film/ausgabe.gif" alt="Station at the bar: a new order for table 4 appears live, is checked off with one tap and the bar printer prints the tickets" width="100%">

</td>
</tr>
</table>

### 🎪 A whole festival at once

Several waitstaff, several stations, each with its own printer. Every order is split automatically: drinks go to the bar, the schnitzel to the kitchen, the pizza to the pizza oven. Every station sees only its part, prints its tickets on its own printer, and the waitstaff see at the table what is already done.

<div align="center">
<img src="docs/film/festbetrieb.gif" alt="Anna in the beer tent and Hermine in the beer garden order at the same time. Bar, kitchen and pizza oven each get only their lines, check them off, and the bar, kitchen and pizza printers print the matching tickets. At the end every phone shows done or in progress per station." width="820">
</div>

## How it all fits together

One server on your own festival Wi-Fi, surrounded by as many devices as the festival needs. No internet needed on the day. Dashed lines are what you only add when needed.

```mermaid
flowchart LR
    subgraph handys["📱 Waitstaff"]
        H1["Phone<br/>order · take payment<br/><i>works offline</i>"]
        H2["Phone<br/>status at the table"]
    end

    subgraph kasse["💶 Till"]
        K["Tablet / PC<br/>POS till · counter sales"]
    end

    S(("🖥️ Festival server<br/>database · app<br/>printing · backup"))

    subgraph stationen["🍺 Stations"]
        T["Bar<br/>kiosk screen"]
        KU["Kitchen<br/>kiosk screen"]
        P["Pizza oven<br/>kiosk screen"]
    end

    subgraph drucker["🧾 Receipt printers"]
        UD["USB printer<br/>at the station"]
        ND["Network printer"]
    end

    NB["💻 Laptop<br/>workbench + control centre<br/>prepare the festival"]
    HA["🛡️ second server<br/>takes over on failure"]
    USB["💾 USB stick<br/>automatic backup"]

    H1 & H2 <-->|"WLAN"| S
    K <--> S
    S <-->|"live"| T & KU & P
    T -->|"print agent"| UD
    S -->|"direct"| ND
    NB -.->|"festival profile"| S
    S -.->|"replication"| HA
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

## Quick start: festival server in fifteen minutes

### What gets installed where

| Device | What you need | What you install |
|---|---|---|
| 🖥️ **Festival server** | Ubuntu 24.04 or Debian 12 (NUC or similar, 4 GB RAM), fixed IP on the festival Wi-Fi, internet once for setup | just `git`, the setup script takes care of the rest (Docker, database, time server) |
| 📱 **Waitstaff phones** | any smartphone with an up-to-date browser | **nothing**: open the address, *Add to Home Screen* |
| 🍺 **Stations** (bar, kitchen, till, USB printer) | Ubuntu 24.04 or Raspberry Pi OS (Lite is enough), freshly installed, hostname = name of the device profile | **nothing by hand**: one command fetches kiosk browser, print agent, Node.js and CUPS from the server |
| 🪟 **Windows station** | Windows with Edge, Node.js for USB printers | Edge in kiosk mode, print agent by hand, see the [manual](docs/handbuch-installation.md#windows-station-von-hand) (German) |
| 🧾 **Network printer** | ESC/POS receipt printer (Epson TM-T20 or similar) with a fixed IP | nothing, the server prints directly |

### In three steps

**1. Set up the server.**

```sh
sudo apt-get install -y git
sudo git clone https://github.com/moechr/PROSITv2.git /opt/prosit
sudo sh /opt/prosit/infra/server-setup.sh
```

The script asks for the address (e.g. `192.168.178.50`), the certificate (the default `1 = own` is fine to get started) and what PROSIT should start with:

- **1 = demo data:** a complete small festival to try out, with menu, tables, bar, kitchen, pizza oven and staff. Log in as **Christoph**, who may do everything.
- **2 = new setup:** an empty festival with one admin whose name you enter. You then create menu, tables, staff and printers yourself in the admin area. First thing: set a PIN for the admin there under *Staff*.

**2. Connect the phones.** On the festival Wi-Fi, open `https://<server-address>`, confirm the certificate warning once, log in and *Add to Home Screen*. From then on the app also works offline.

**3. Set up stations** (optional). In the admin area → *Devices*, create a device profile with its hostname for each station and open the setup window, then on the station:

```sh
curl -fsSL http://<server-address>:3000/setup-station.sh | sudo bash
```

After the reboot the station shows its view full-screen, and a USB printer next to it prints along.

**Update** later with `sudo sh /opt/prosit/infra/update.sh`.

For the real festival with your own menu, a proper certificate for private phones and a dress-rehearsal checklist: **[Installation and rollout](docs/handbuch-installation.md)** (German).

## Try it on your own computer

For development or a quick look without your own server:

You need Node.js ≥ 18 and Docker (for Postgres).

```sh
docker compose up -d                       # Postgres
cd apps/server && cp .env.example .env && npm install && npm run migrate && npm run seed && npm run dev
cd apps/web    && cp .env.example .env && npm install && npm run dev -- --host
```

Then open `http://localhost:5183` in the browser. The demo data brings a complete small festival: beer tent and beer garden, drinks, dishes, pizzas, a cocktail menu and the stations bar, kitchen and pizza oven.

<details>
<summary><b>Testing offline, testing on a phone</b></summary>

For anything involving **offline**, `npm run dev` is not enough, because the service worker only exists in the built version:

```sh
cd apps/web && npm run build && node tools/start-prod.mts    # own port, default 4180
```

`--host` is needed to access it from a phone on the same network. For that, put this computer's LAN IP instead of `localhost` into `VITE_API_BASE_URL` in `apps/web/.env`. Important: `http://<lan-ip>:<port>` is not a "secure context". Service workers stay off there (see level 9 in the architecture docs); UUID generation has a fallback (`src/lib/id.ts`).

</details>

## Documentation

The manuals are currently available in German only.

- 📘 **[User manual](docs/handbuch-benutzer.md)**: waitstaff, stations, till and admin, with pictures.
- 🚀 **[Installation and rollout](docs/handbuch-installation.md)**: from a blank machine to a running festival, dress-rehearsal checklist, updates.
- 🔧 **[Technical manual](docs/handbuch-technik.md)**: how the system works, i.e. flows, data paths and operations.
- 🧭 **[Architecture](docs/architecture.md)**: the decision log, i.e. *why* it is built this way and what was deliberately left out.

## Under the hood

- **Frontend:** SvelteKit 5 (runes) + Vite, as a PWA with Workbox and IndexedDB (`idb`) for the offline outbox
- **Backend:** Node.js + TypeScript + Fastify 5 + Zod, with signed tokens that stay valid offline
- **Database:** Postgres, migrations as numbered SQL files, streaming replication for the server pair
- **Printing:** custom ESC/POS renderer, tested against an ESC/POS emulator instead of hardware

```
apps/
  web/          SvelteKit frontend (waitstaff PWA, stations, POS till, admin)
  server/       Fastify backend (API, SSE, idempotency, stock, print queue)
  print-agent/  Node process on the machine with the printer (USB/local)
  zentrale/     setup and device assignment from the laptop
docs/           manuals, architecture, images and animations
infra/          Docker Compose, Caddy, server pair (ha-*.sh)
```

The projects under `apps/` deliberately use **no** npm workspaces. Each has its own dependencies and is built on its own.

<sub>The animations above are not recorded by hand. They are filmed from the running app and can be regenerated after every change, see [apps/web/film/README.md](apps/web/film/README.md).</sub>

## License

PROSIT is licensed under the [MIT License](LICENSE): you may use, modify and share it freely, including for your own club festival.
