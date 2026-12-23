<div align="center">

<img src="apps/web/static/icon-192.png" alt="PROSIT logo: white beer mug on a green background" width="88">

# PROSIT

**Offline-capable ordering system for club festivals**

Order on the phone, prepare at bar and kitchen, print tickets at every station.<br>
Runs on your own server on the festival Wi-Fi, without internet and without an app store.

[Features](#features) · [Installation](#installation) · [Documentation](#documentation) · [Development](#development) · [Deutsch](README.md)

<br>

<img src="docs/film/zusammenspiel.gif" alt="An order from phone to ticket: the waitstaff order for table 4, the bar sees the order instantly, checks it off and prints the tickets, and the status appears on the phone." width="900">

<sub>The animations show the German interface. PROSIT is fully available in English.</sub>

</div>

## Overview

At a club festival, every order has to arrive exactly once: it must not get lost when the Wi-Fi drops, and it must not be created twice when someone taps twice.

PROSIT therefore stores every order on the device first and transmits it afterwards. An order only counts as sent once the server has confirmed receipt. If the network fails, the waitstaff keep working, and the device catches up on its own.

| Property | What it means at the festival |
|---|---|
| **No installation** | Runs in the browser of any up-to-date smartphone, tablet or computer, including helpers' private phones. |
| **Offline-capable** | Starts and takes orders without a network. No order gets lost, none arrives twice. |
| **Real time** | Bar, kitchen and waitstaff see changes instantly, without reloading. |
| **Ticket printing** | Work tickets, pickup slips and cancellation tickets on network and USB printers, with a customisable layout. |
| **Payment** | Partial payment, change, tips, pay-on-send and counter sales. |
| **Fail-safe** | Optionally [three servers as a cluster](#high-availability): if one fails, another takes over by itself. |

> [!IMPORTANT]
> PROSIT is not a cash register. A cash ledger, a fiscal signing unit (TSE) and NFC are deliberately not included. If you need a full point-of-sale system, [OrderSprinter](https://www.ordersprinter.de/) is one option.

## Features

<table>
<tr>
<td width="36%" valign="top">
<b>Waitstaff</b><br>
Pick a table, tap items, check, send, take payment.<br><br>
<img src="docs/film/bedienung.gif" alt="Ordering on the phone" width="100%">
</td>
<td width="64%" valign="top">
<b>Stations</b><br>
Orders appear live, per table or combined. Checking off prints the ticket.<br><br>
<img src="docs/film/ausgabe.gif" alt="Station at the bar with receipt printer" width="100%">
</td>
</tr>
</table>

All features in detail, by area:

<details>
<summary><b>Waitstaff</b>: order, change, keep track</summary>

- **Order in a few taps:** pick a table from the list or via the number pad, tap items, check the cart, send.
- **Quick search:** a letter keyboard filters the menu and only offers letters that still lead to a match.
- **Notes:** the device suggests frequent notes. If a note applies to only one of three bratwursts, the line is split automatically.
- **Build-your-own products:** cocktails or mixed drinks are put together at the table from ingredients. These appear on the ticket and are deducted from stock.
- **My orders:** shows what is on its way, still to be paid or already finished at the station.
- **Change and cancel:** even after sending and even for single units, with the refund amount if it was already paid.
- **Guided tour** for new helpers, based on a real order.
- **Personal settings** per person: font size, confirmation before payment, type of table selection.
- **Wait-time estimate** on the item tile (optional), depending on how much is currently waiting at the station.

</details>

<details>
<summary><b>Stations</b>: bar, kitchen, grill</summary>

- **Automatic splitting:** every station sees only its own lines of an order.
- **Two views:** "By table" for serving, "Total to make" for preparing, sortable by wait time, quantity or name.
- **Check off with one tap**, one by one or all at once, with a ticket for the walk to the table.
- **Print timing per station:** work ticket on arrival or runner slip on completion. A change window briefly holds back the work ticket, so a quick correction doesn't cost a slip.
- **Print control:** a line stays visible until its ticket has verifiably been printed. Reprint with one tap.
- **Priority for counter sales** (optional), so guests at the counter don't wait behind big table orders.

</details>

<details>
<summary><b>Payment and counter sales</b></summary>

- **Payment at the table:** single lines or partial quantities, with change calculation and tips.
- **Pay-on-send:** the payment dialog opens right after sending.
- **Special price or goodwill discount** per line, if the admin allows it.
- **Counter sales:** without a table, with a pickup slip and a big pickup number.
- **Sold out:** stock is checked when booking, even for simultaneous orders. The waitstaff pick a replacement right away and see any refund due.

</details>

<details>
<summary><b>Tickets and printers</b></summary>

- **Ticket editor with live preview:** table, item, note, price, time, free text, QR codes and barcodes, each with size, emphasis and alignment. Preview and print use the same code.
- **Paper-saving template** and combined slips for whole rounds ("6× beer").
- **Separate layouts for counter sales:** work ticket and pickup slip.
- **Cancellation tickets** are printed automatically when an already printed line is cancelled.
- **Network printers** are addressed directly by the server, **USB printers** run through a small print agent. With test print.
- **Ticket language** German or English, independent of the app language.

</details>

<details>
<summary><b>Administration and operations</b></summary>

- **Setup in the browser:** menu, prices, stock, rooms, tables, stations, printers, staff and ticket layout.
- **Permissions per person**, optionally with a PIN, enforced by the server.
- **Device profiles:** devices are assigned to fixed roles and stations, print agents set themselves up.
- **Festival profile:** export the complete setup as a file and import it again at the next festival.
- **Reports** on quantities, revenue and cash received, plus a log of all orders, cancellations and payments.
- **Backups** run automatically at intervals, with visible status and restore on a fresh system.
- **Control centre for the laptop:** keep an eye on several festival systems and transfer festival profiles between them.
- **Bilingual:** German and English, selectable per person.

</details>

### Several stations at once

Drinks go to the bar, the schnitzel to the kitchen, the sausage roll to the grill. Every station prints on its own printer, and the waitstaff see at the table what is already done.

<div align="center">
<img src="docs/film/festbetrieb.gif" alt="Two waitstaff order at the same time; bar, kitchen and grill each get only their lines and print their own tickets." width="820">
</div>

## How PROSIT works

An order for table 4 on its way from the phone to the ticket. Dashed parts are optional.

<img src="docs/bilder/schaubild.en.svg" alt="Diagram: an order goes from the phone via the festival server, split up, to bar, kitchen and grill. Every station prints its ticket, and the status returns to the phone. The server also connects the POS till, administration and backup, optionally a three-server cluster and the laptop control centre." width="100%">

## High availability

For festivals that cannot afford a server failure, **three servers run as a cluster**. All devices keep using a single address and always reach the leading server.

<img src="docs/bilder/verbund.en.svg" alt="Three servers as a cluster: server 1 leads, 2 and 3 hold copies. If server 1 fails, server 2 takes over. When server 1 returns, it becomes a standby again." width="100%">

| What happens | Effect on the festival |
|---|---|
| **The leading server fails** | Another one takes over after about 20 seconds. Confirmed orders are kept, the phone buffers new ones. |
| **A standby server fails** | Operation continues without interruption. |
| **The network splits** | Only the side with the majority accepts orders. There are never two diverging versions. |
| **Two servers fail** | The last one accepts nothing until someone steps in. The phones keep buffering. |

**Why three and not two?** Two servers cannot tell whether the other one has failed or is merely unreachable, and in doubt both would keep writing. With three, the majority decides.

**What it takes:** three computers with an SSD and at least 4 GB RAM (8 GB is better), wired to the same switch, preferably on a UPS. No additional devices are required: the servers can double as stations with a screen at the bar or in the kitchen.

**When one server is enough:** for most festivals, a single festival server with automatic backups and a prepared spare device will do. The cluster does not replace backups.

Setup and operation: [installation manual, section 12](docs/handbuch-installation.md#12-ausbaustufe-drei-server-im-verbund) (German)

## Installation

### Requirements

| Device | Requirement | Setup |
|---|---|---|
| **Festival server** | Ubuntu 24.04 or Debian 12, 4 GB RAM, fixed IP, internet once for setup | setup script |
| **Phones** | up-to-date browser | none |
| **Stations** | Ubuntu 24.04 or Raspberry Pi OS, hostname as in the device profile | one command |
| **Windows station** | Windows 10 or 11 with Edge, Node.js for USB printers | [setup script](docs/handbuch-installation.md#windows-kiosk-gerät-windows-1011-doppelklick) (German) |
| **Network printer** | ESC/POS receipt printer (e.g. Epson TM-T20), fixed IP | none |

### 1. Set up the server

```sh
sudo apt-get install -y git
sudo git clone https://github.com/moechr/PROSITv2.git /opt/prosit
sudo sh /opt/prosit/infra/server-setup.sh
```

The script asks for the address, the certificate (the default is fine to get started) and the initial data:

- **Demo data:** a complete sample festival to try out. Log in as **Christoph** with full permissions.
- **New setup:** an empty festival with one admin. First, set a PIN for the admin under *Admin → Staff*.

### 2. Connect the phones

On the festival Wi-Fi, open `https://<server-address>`, confirm the certificate warning, log in and choose *Add to Home Screen*. After that the app also starts offline.

### 3. Set up stations (optional)

Under *Admin → Devices*, create a device profile with the station's hostname, open the setup window and run this on the station:

```sh
curl -fsSL http://<server-address>:3000/setup-station.sh | sudo bash
```

After the reboot the station shows its view full-screen.

### Updating

```sh
sudo sh /opt/prosit/infra/update.sh
```

Before the first real event: the [installation manual](docs/handbuch-installation.md) (German) covers certificates for private phones, your own menu and the dress-rehearsal checklist.

## Documentation

The manuals are currently available in German only.

| Document | Contents |
|---|---|
| [User manual](docs/handbuch-benutzer.md) | Waitstaff, stations, till and admin, with pictures |
| [Installation manual](docs/handbuch-installation.md) | From a blank machine to a running festival, dress rehearsal, updates |
| [Technical manual](docs/handbuch-technik.md) | Flows, data paths and operations |
| [Architecture](docs/architecture.md) | Decisions and the reasons behind them |

## Development

Requirements: Node.js 18 or later and Docker.

```sh
# Database
docker compose up -d

# Backend (first terminal)
cd apps/server
cp .env.example .env
npm install && npm run migrate && npm run seed
npm run dev

# Frontend (second terminal)
cd apps/web
cp .env.example .env
npm install
npm run dev -- --host
```

The app then runs with demo data at `http://localhost:5183`.

<details>
<summary><b>Testing offline operation and access from a phone</b></summary>

The service worker only exists in the built version:

```sh
cd apps/web && npm run build && node tools/start-prod.mts    # port 4180
```

For access from a phone, put the computer's LAN IP instead of `localhost` into `VITE_API_BASE_URL` in `apps/web/.env`. Over `http://<lan-ip>` the service worker stays off, because the browser requires HTTPS for it (see level 9, "Ebene 9", in the [architecture document](docs/architecture.md)).

</details>

### Technology

| Area | Used |
|---|---|
| **Frontend** | SvelteKit 5, Vite, PWA with Workbox and IndexedDB |
| **Backend** | Node.js, TypeScript, Fastify 5, Zod, Server-Sent Events |
| **Database** | PostgreSQL with SQL migrations, optional cluster with Patroni and etcd |
| **Printing** | custom ESC/POS renderer, tested against an emulator |

### Project structure

```text
apps/
  web/          Frontend: waitstaff, stations, POS till, admin
  server/       Backend: API, real time, stock, print queue
  print-agent/  Print agent for USB printers
  zentrale/     Setup and device assignment from the laptop
docs/           Manuals, architecture, images
infra/          Docker Compose, Caddy, setup and update scripts
```

Each project under `apps/` has its own dependencies and is built on its own. The animations are generated automatically from the running app, see [apps/web/film](apps/web/film/README.md).

## License

[MIT](LICENSE). PROSIT is an independent project and not affiliated with OrderSprinter.
