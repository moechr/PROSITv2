# PROSIT — Technisches Handbuch

Wie PROSIT funktioniert: Abläufe, Datenwege, Betrieb.

Dieses Handbuch beschreibt den **Ist-Zustand**. Es ist nicht `docs/architecture.md` — das ist ein
Entscheidungs-Logbuch, chronologisch nach Ebenen geordnet, und beantwortet **warum** etwas so gebaut
ist. Hier steht, **wie** es sich verhält. Wo eine Entscheidung den Ausschlag gibt, verweise ich auf
die Ebene dort, statt sie noch einmal zu erzählen.

Aus diesem Handbuch ist das [Benutzerhandbuch](handbuch-benutzer.md) abgeleitet — es erklärt
dieselben Abläufe für die Bedienung, mit Bildern und ohne Innenleben.

## Inhalt

1. [Was PROSIT ist](#1-was-prosit-ist)
2. [Die Bestandteile](#2-die-bestandteile)
3. [Rollen und Ansichten](#3-rollen-und-ansichten)
4. [Der Weg einer Bestellung](#4-der-weg-einer-bestellung)
5. [Offline: die Outbox](#5-offline-die-outbox)
6. [Ausverkauft](#6-ausverkauft)
7. [Ausgabestellen](#7-ausgabestellen)
8. [Bezahlen](#8-bezahlen)
9. [Drucken](#9-drucken)
10. [Der Bon-Baukasten](#10-der-bon-baukasten)
11. [Echtzeit: SSE](#11-echtzeit-sse)
12. [Datenmodell](#12-datenmodell)
13. [Einstellungen](#13-einstellungen)
14. [Betrieb](#14-betrieb)
15. [Wenn etwas ausfällt](#15-wenn-etwas-ausfällt)
16. [Entwicklung und Tests](#16-entwicklung-und-tests)

---

## 1. Was PROSIT ist

PROSIT ist ein Bestell- und Abrechnungssystem für ein Vereinsfest. Bedienungen nehmen an Tischen
Bestellungen auf, Küche und Ausschank sehen sie sofort, es entstehen Bons zum Austragen, und am Ende
wird kassiert.

Der eine Satz, aus dem sich fast alles Übrige ergibt:

> **Eine aufgenommene Bestellung darf nicht verloren gehen — auch dann nicht, wenn das Netz weg ist,
> der Akku leer wird oder jemand die App abschießt.**

Deshalb schreibt das Bediengerät jede Bestellung zuerst in eine **lokale Warteschlange (Outbox)** und
erst danach zum Server. Deshalb ist die Weboberfläche eine **PWA**, die vollständig offline startet.
Und deshalb liegen die Druckaufträge in der **Datenbank** statt im Speicher eines Geräts.

Ein Server bedient genau **ein laufendes Fest**. Es gibt keine Event-Auswahl, kein Mandantenmodell.

## 2. Die Bestandteile

Vier eigenständige Projekte im selben Verzeichnis, bewusst **ohne** npm-Workspaces — jedes hat seine
eigenen Abhängigkeiten und wird für sich gebaut:

| Verzeichnis | Was es ist | Läuft wo |
|---|---|---|
| `apps/server` | Fastify 5 + Zod, Postgres | auf dem Festserver |
| `apps/web` | SvelteKit 5 (Runes), als PWA gebaut | im Browser jedes Geräts |
| `apps/print-agent` | Node-Prozess, holt Druckaufträge ab | am Rechner mit dem Drucker |
| `apps/zentrale` | Node-Prozess, Übersicht + Festprofil-Transport (Ebene 11) | auf einem Einrichtungs-Notebook, nicht im Betrieb |

Dazu, außerhalb dieses Repos:

- **Postgres** — die einzige Quelle der Wahrheit.
- **`d:\dev\escpos-emulator`** — ein ESC/POS-Emulator in Rust. Er nimmt Druckaufträge über TCP
  entgegen und zeigt den Bon, wie ihn ein echter Thermodrucker setzen würde. Damit lässt sich die
  ganze Druckkette ohne Hardware prüfen (siehe [Drucken](#9-drucken)).

### Wo was liegt

```
apps/server/src/
  routes/        HTTP-Endpunkte (orders, printing, admin, reports, backup, …)
  orders/        Buchungslogik (bookOrder: Bestand, Ausverkauft, Anhängen)
  printing/      Bon-Rendering, ESC/POS-Bytes, Spooler, Warteschlange
  events/        Ereignisbus für SSE
  db.ts          Verbindungspool
  db/migrations/ Nummerierte SQL-Dateien, über Dateinamen verfolgt

apps/web/src/
  routes/        Ansichten, nach Rollen gruppiert: (bedienung) (kasse) (station) (verwaltung)
  lib/outbox/    Die lokale Warteschlange samt IndexedDB
  lib/orderstate/Ableitung des Zustands einer Position
  lib/admin/     API-Aufrufe der Verwaltung
  lib/components/Geteilte Bausteine
```

## 3. Rollen und Ansichten

Angemeldet wird auf der Startseite: **Name aus der Personalliste + Ansicht**, optional **PIN**.

**Seit Ebene 11 (2026-08-27) eine echte Anmeldung**, kein reiner Client-Zustand mehr: `POST /login`
prüft den PIN serverseitig (sofern gesetzt) und stellt ein selbst gebautes, signiertes HS256-Token
aus (`auth/token.ts`, kein Fremdpaket). Ein globaler Fastify-`preHandler` (`auth/requireAuth.ts`)
sperrt **standardmäßig jede schreibende Route und ausgewählte sensible Lesezugriffe** -- Ausnahmen
stehen dort einzeln mit Begründung, damit eine künftig vergessene Route automatisch geschützt bleibt
statt offen. Das Token lebt im `localStorage` (`session.svelte.ts`), übersteht Neustarts und
funktioniert **offline weiter**: `verifyToken()` prüft nur Signatur und Ablauf, ohne Datenbankzugriff
-- genau das macht die Outbox mit dem Token kompatibel. Widerruf über `staff.token_version`
("Alle Anmeldungen dieser Person beenden" in Verwaltung → Personal); eine abgelehnte Anfrage setzt
die betroffene Outbox-Position auf den Zustand `auth_erforderlich` statt sie endlos als Netzfehler zu
werten. Details und Abwägungen: `architecture.md`, Ebene 11.

| Ansicht | Route | Wofür | Kritisch? |
|---|---|---|---|
| Bedienung | `/tables`, `/tables/[id]`, `/my-orders` | Bestellungen aufnehmen, eigene Bestellungen verfolgen | — |
| Ausgabe (Station) | `/station`, `/station/[id]` | Offene Positionen abarbeiten | — |
| POS-Kasse | `/kasse` | Verkauf über den Tresen, ohne Tisch | ✓ |
| Verwaltung | `/verwaltung/…` | Einrichtung, Auswertung, Geräte, Sicherung | ✓ |

Die gewählte Rolle steht im Gerät (`session.svelte.ts`), nicht auf dem Server. Ein Gerät kann
jederzeit wechseln.

**Zugriffssteuerung** (Migration 0031, `zugriff.svelte.ts`) läuft seit 2026-08-16 **pro Person**,
nicht mehr über einen einzigen globalen Verwaltungs-PIN (der frühere Mechanismus,
`events.verwaltung_pin`, ist mit Migration 0031 entfallen — nicht mit „Was es NICHT gibt" unten zu
verwechseln, das betrifft den Hybrid-Modus). In Verwaltung → Personal legt jede Person fest:

- welche der vier Ansichten sie öffnen darf (`staff_allowed_views`) — dieselbe Liste treibt auch das
  Ansicht-Dropdown auf der Anmeldeseite,
- optional einen eigenen **PIN**, gefragt nur vor den beiden **kritischen** Ansichten (Kasse,
  Verwaltung) und nur, wenn diese Person überhaupt einen hinterlegt hat. Ohne PIN wird nichts
  gefragt — ausdrücklich so gewünscht.

Der PIN-Freischaltstatus ist reiner In-Memory-Zustand im Gerät, kein `localStorage`: ein frischer
Seitenaufruf sperrt wieder, das Wechseln zwischen Verwaltungsbereichen nicht. Wie beim
Verwaltungs-PIN davor gilt weiterhin: Das schützt gegen Verirren an einem liegen gelassenen Gerät,
nicht gegen Angriff — die API selbst bleibt offen erreichbar (`routes/admin.ts`).

## 4. Der Weg einer Bestellung

```
Bedienung tippt                Server                          Ausgabe
─────────────────              ──────────────────              ──────────────
Warenkorb
  │
  └─ „Absenden"
       │
       ├─► Outbox (IndexedDB)  ─── POST /orders ───►  bookOrder()
       │   Zustand: wartend                             ├─ Bestand prüfen/abbuchen
       │                                                ├─ Position: gebucht | ausverkauft
       │                                                └─ Ereignis „orders"
       │                                                        │
       │◄── Antwort je Position ────────────────────────────────┤
       │    gebucht / ausverkauft                               │
       │                                                        └──► SSE ──► Stationsansicht
       └─ Zustand: bestätigt (oder abgelehnt)
```

Wichtig an dieser Kette:

1. **Die Outbox kommt vor dem Netz.** Der Warenkorb wird lokal zu einer Bestellung mit eigener UUID,
   bevor irgendein Byte den Server sieht. Die UUID kommt vom Gerät — damit ist ein erneutes Senden
   ungefährlich (`POST /orders` ist idempotent über die Bestell-ID).
2. **Jede Position wird einzeln beschieden.** Eine ausverkaufte Position lässt die anderen Positionen
   derselben Bestellung stehen. Es gibt kein „alles oder nichts".
3. **Das Ereignis wird erst beim Commit veröffentlicht** (`commitAndPublish`). Ein Rollback
   veröffentlicht nichts — die Ausgabe sieht nie eine Bestellung, die es nicht gibt.

### Der ganze Weg als Ablaufdiagramm

Die ASCII-Skizze oben zeigt nur das Absenden. Die folgenden vier Diagramme laufen den Rest ab:
Buchen, Ausgabestelle und Druck, Stornieren, Bezahlen. Sie gelten **je Position**, nicht je
Bestellung: Jede Position wird einzeln gebucht, abgehakt, gedruckt, storniert und bezahlt.

**1 · Absenden und Buchen**

```mermaid
flowchart TB
  subgraph Geraet["Bedienung · Handy (PWA)"]
    W1["Warenkorb: „Absenden“"]
    W2["Outbox (IndexedDB)<br/>Zustand Wartend<br/>Bestell-UUID kommt vom Gerät"]
    W3{"Server<br/>erreichbar?"}
    W4["Wartet, Backoff 1,5 s bis 20 s<br/>zusätzlich bei „online“ und App-Resume"]
    W5["Chip „bestätigt“<br/>Eintrag verschwindet nach ca. 2 s aus der Outbox"]
    W6["Popup „ausverkauft“<br/>Zustand Abgelehnt, nie automatischer Retry"]
    W7["Ersatz wählen<br/>POST /orders/:id/lines<br/>(selbe Bestellung)"]
    W8["Ersatzlos erledigt<br/>outbox.dismiss"]
    W9["Später entscheiden<br/>Position bleibt in „Meine Bestellungen“"]
  end

  subgraph Server["Server"]
    S1["POST /orders<br/>idempotent über die Bestell-ID"]
    S2["bookOrder(): je Position<br/>Zutaten sperren (select … for update)"]
    S3{"Bestand reicht<br/>oder allow_oversell?"}
    S4["Position gebucht<br/>Bestand abgebucht"]
    S5["Position ausverkauft<br/>nichts abgebucht"]
    S6["Commit, danach Ereignisse<br/>„orders“ und „menu“ (SSE)"]
    S7{"Ergebnis<br/>je Position"}
  end

  W1 --> W2 --> W3
  W3 -- nein --> W4 --> W3
  W3 -- ja --> S1 --> S2 --> S3
  S3 -- ja --> S4 --> S6
  S3 -- nein --> S5 --> S6
  S6 --> S7
  S7 -- gebucht --> W5
  S7 -- ausverkauft --> W6
  W6 --> W7
  W6 --> W8
  W6 --> W9
  W7 -- "wird genauso gebucht" --> S2
  S6 -.-> ST["weiter an der Ausgabestelle<br/>(Diagramm 2)"]
```

**2 · Ausgabestelle, Abschluss und Druck**

```mermaid
flowchart TB
  A["Position gebucht<br/>Status offen"]
  B{"Freigabeverzögerung der Station<br/>(release_delay_seconds) abgelaufen?"}
  C["Für die Station unsichtbar<br/>Bedienung kann noch spurlos ändern oder stornieren"]
  D["Position erscheint in der Stationsansicht<br/>Ändern nicht mehr möglich, Stornieren schon"]
  E["Helfer bearbeitet die Position<br/>und hakt sie ab (Bon drucken)"]
  F["Status fertig<br/>finished_at gesetzt, Durchschnittszeit aktualisiert"]
  R["Zuträger bringt die Bestellung zum Tisch<br/>fertig ist der Endzustand, kein Quittieren"]
  G{"bon_mode<br/>der Station"}
  H["Arbeitsbon schon beim Bestellen angelegt<br/>print_jobs mit not_before = Freigabezeitpunkt"]
  I["Laufzettel jetzt anlegen<br/>(Direktverkauf-Sammelmodus: erst wenn<br/>nichts mehr offen ist, dann ein Zettel)"]
  J["kein weiterer Bon<br/>eingang: kam schon beim Bestellen<br/>kein: rein digital"]
  T["Auftrag in print_jobs (Postgres)<br/>Spooler wird beim Commit per pg_notify geweckt"]
  U{"transport"}
  P1["network: Spooler im Server<br/>schreibt per TCP 9100"]
  P2["agent: Print-Agent holt per Long-Poll ab<br/>druckt per USB oder TCP"]
  P3["manual: wartet auf Bestätigung<br/>in der Verwaltung"]
  V{"Ausgeliefert?"}
  Z["Bon liegt am Drucker"]
  X["Wiederholung nach 0/2/5/15/60 s<br/>zu alt: Auftrag verfällt"]
  Y["Station zeigt den Rückstand<br/>Nachdruck per Knopf möglich"]

  A --> B
  A -. "bon_mode = eingang" .-> H
  B -- nein --> C
  C -- "Zeit vergeht" --> B
  B -- ja --> D --> E --> F
  F --> R
  F --> G
  G -- fertigstellung --> I
  G -- "eingang oder kein" --> J
  H --> T
  I --> T
  T --> U
  U --> P1
  U --> P2
  U --> P3
  P1 --> V
  P2 --> V
  P3 --> V
  V -- ja --> Z
  V -- nein --> X
  X -- "solange nicht verfallen" --> U
  X -.-> Y
```

Der Abschluss der Position (`fertig`) hängt nie am Drucker: Ohne Drucker oder bei ausgeschaltetem
Drucker läuft der Ablauf an der Station unverändert weiter, nur der Zettel fehlt. `in_arbeit` und
`serviert` gibt es im Schema, die Oberfläche setzt sie im normalen Ablauf nicht.

**3 · Stornieren**

```mermaid
flowchart TB
  A["„Stornieren“ tippen<br/>Sicherheitsabfrage mit Menge und Produkt<br/>(war die Position bezahlt: Rückgabebetrag steht in der Abfrage)"]
  B["POST /order-lines/:id/cancel<br/>Zeile gesperrt (for update)"]
  C{"Status der Position"}
  D["bereits storniert<br/>nichts passiert (idempotent)"]
  E["serviert<br/>Fehler: schon serviert"]
  F{"Beim Bestellen<br/>tatsächlich gebucht?"}
  G["Bestand zurückbuchen"]
  H["nichts zurückbuchen<br/>(ausverkauft hat nie abgebucht)"]
  I["Status storniert<br/>cancelled_at gesetzt"]
  J{"Arbeitsbon<br/>schon gedruckt?"}
  K["Auftrag aus der Warteschlange entfernen<br/>es kam nie Papier heraus"]
  L["Storno-Bon hinterherschicken<br/>ein Zettel je Drucker"]
  M{"Station hat die Position schon gesehen?<br/>(Freigabeverzögerung vorbei)"}
  N["Verschwindet spurlos"]
  O["Bleibt an der Station sichtbar<br/>mit Markierung storniert"]
  P["Ereignis „orders“<br/>bei Rückbuchung zusätzlich „menu“"]

  A --> B --> C
  C -- storniert --> D
  C -- serviert --> E
  C -- "offen, in Arbeit, fertig" --> F
  F -- ja --> G --> I
  F -- nein --> H --> I
  I --> J
  J -- nein --> K
  J -- ja --> L
  I --> M
  M -- nein --> N
  M -- ja --> O
  I --> P
```

**4 · Bezahlen**

```mermaid
flowchart TB
  A{"Wie wird abgerechnet?"}
  B["Laufender Tab pro Tisch<br/>Zahldialog manuell öffnen:<br/>Status → Bezahldialog oder Symbol in der Tischliste"]
  C["Sofortabrechnung<br/>Zahldialog öffnet direkt nach „Absenden“"]
  D["Direktverkauf an /kasse<br/>bucht beim Wechsel zu „checkout“,<br/>die Ausgabestellen arbeiten schon, der Gast zahlt noch"]
  E["Zahldialog: Positionen und Mengen antippen<br/>Teilzahlung ist der Normalfall"]
  F{"Server<br/>erreichbar?"}
  G["Offline nicht möglich<br/>Bezahlen braucht den Server"]
  H["payTableLines()<br/>jede gewählte Zeile gesperrt,<br/>Menge gegen die offene Menge geprüft"]
  I["paid_qty erhöht<br/>payments und payment_lines angelegt<br/>Rückgeld oder Trinkgeld im selben Vorgang"]
  J{"Alle Positionen<br/>vollständig bezahlt?"}
  K["Rest bleibt offen<br/>paid_qty kleiner qty ist ein gültiger Zwischenstand"]
  L["Tisch ohne offenen Betrag"]
  M{"Direktverkauf und<br/>Abholschein-Modus nicht aus?"}
  N["Abholschein-Jobs (pro_station oder einzelbon)<br/>an den POS-Kasse-Drucker"]
  O["Abbruch vor dem Bezahlen:<br/>„Neuer Verkauf“ storniert die gebuchten Positionen<br/>schlägt das fehl, bleiben sie stehen und lassen sich erneut versuchen"]

  A -- Tab --> B
  A -- Sofort --> C
  A -- Direktverkauf --> D
  B --> E
  C --> E
  D --> E
  E --> F
  F -- nein --> G
  F -- ja --> H --> I --> J
  J -- nein --> K
  J -- ja --> L
  I --> M
  M -- ja --> N
  D -. "Gast bricht ab" .-> O
```

### Anmerkungen: Gedächtnis und Geltungsbereich

Zwei Feinheiten im Positionseditor (`LineEditor.svelte`), beide 2026-08-29 nachgeschärft:

**Das Gedächtnis** (`noteMemory.svelte.ts`) führt zwei Töpfe statt einer flachen Liste: bis zu
**drei Vorschläge zum jeweiligen Produkt** (`MAX_PRODUCT_ENTRIES`) und bis zu **drei allgemeine**
(`MAX_OTHER_ENTRIES`), produktbezogene zuerst, textgleiche entfallen. Vorher war es eine
undifferenzierte Liste, die schnell so lang wurde, dass Suchen länger dauerte als Tippen — und bei
der Bratwurst „ohne Eis" vom Cocktail vorschlug. Gespeichert werden intern bis zu
`MAX_STORED_ENTRIES` (60) Einträge; `loadInitial()` überführt das alte `string[]`-Format in
produktlose Einträge, damit ein Gerät mit Altbestand nicht leer startet.

**Der Geltungsbereich** (`splitOne`) steht auf **`true`** als Vorgabe: Eine Anmerkung an einer Zeile
mit Menge > 1 spaltet standardmäßig **eine** Einheit ab (`scope: 'one'`, Knopf „Für 1 übernehmen").
Der häufigere Fall ist, dass ein einzelner Gast etwas anders will, nicht die ganze Runde. Umschalten
über einen Schalter im Editor; bei Menge 1 blendet `showSplitUi = splitOne && qty > 1` die gesamte
Umschaltung aus, weil es dort nichts abzuspalten gäbe.

> Beim Umbau des Schalters auf eine Kippschalter-Optik schluckten die dafür nötigen `<span>`-Elemente
> die Klicks, weil sie im DOM **nach** dem `<input>` stehen. `pointer-events: none` auf der Bahn
> gibt sie wieder frei — ein Fehler, der ohne Antippen am Gerät unsichtbar bleibt.

### Nachträglich anhängen

`POST /orders/:id/lines` hängt Positionen an eine **bestehende** Bestellung. Das ist der Weg für den
Ersatzartikel nach „ausverkauft": Der Ersatz gehört zum selben Vorgang. Ein zweiter `POST /orders`
würde der Ausgabe zwei Bestellungen für einen Tisch zeigen, und der Zusammenhang wäre weg.

## 5. Offline: die Outbox

Die Outbox (`lib/outbox/`) ist ein Zustandsautomat je Bestellung, gespeichert in **IndexedDB**:

```
Entwurf ──► Wartend ──► Übertragen ──┬──► Bestätigt
              ▲                      │
              └──────────────────────┴──► Abgelehnt   (ausverkauft)
                   Netzfehler
```

- **Wartend** ist ein *Netzproblem*. Es wird automatisch erneut versucht, mit Backoff
  (1,5 s bis 20 s), zusätzlich sofort bei `online` und beim Zurückkehren in den Vordergrund.
- **Abgelehnt** ist eine *Serverentscheidung*. Sie wird **nie** automatisch wiederholt. Die Bedienung
  muss entscheiden: entfernen, oder Ersatz buchen.
- Beim Start werden Bestellungen im Zustand „Übertragen" auf „Wartend" zurückgesetzt. Die App wurde
  mitten in einer Übertragung geschlossen; das als Erfolg zu werten wäre geraten.

### Was offline noch geht

Die Anwendung ist als PWA mit Workbox gebaut (`generateSW`). Die App-Hülle liegt im Precache, dazu
`navigateFallback` auf `/` — die App startet also auch ohne Netz, auf **jeder** Unterseite.

| Offline verfügbar | Nicht verfügbar |
|---|---|
| App starten, Rolle wählen | Aktuelle Bestände |
| Speisekarte (zwischengespeichert) | Fremde Bestellungen, Stationsansicht |
| Bestellungen aufnehmen und in die Outbox legen | Bezahlen |
| Eigene Bestellungen in „Meine Bestellungen" | Verwaltung |

Damit das nicht raten lässt, erklärt `offlineErklaerung.ts` an **jeder** betroffenen Stelle in
Klartext, was der Offline-Zustand dort bedeutet — nicht bloß ein Symbol in der Ecke.

Die Personalliste wird lokal zwischengespeichert (`staffCache.ts`), sonst hinge die Anmeldung nach
einem Kaltstart ohne Netz endlos. Alle Netzaufrufe laufen über `fetchWithTimeout.ts`; ein Aufruf ohne
Zeitgrenze ist im Festbetrieb ein hängender Bildschirm.

## 6. Ausverkauft

Bestand hängt an **Zutaten** (`product_ingredients`), nicht am fertigen Artikel: Eine Bratwurst im
Brötchen verbraucht eine Wurst und ein Brötchen. Nur Zutaten haben eine gepflegte `stock`-Spalte.
`stock = NULL` heißt „keine Bestandsführung" (Fassbier).

Beim Buchen werden die betroffenen Produkte mit `select … for update` gesperrt. Zwei Bedienungen, die
gleichzeitig das letzte Stück bestellen: Eine gewinnt (`gebucht`), die andere bekommt `ausverkauft`.

Ist `allow_oversell` gesetzt, wird trotzdem gebucht — für Feste, die lieber nachliefern als absagen.

**Was die Bedienung sieht:** Direkt im Moment der Ablehnung poppt ein Popup auf
(`SoldOutAlert.svelte`, app-weit im `(bedienung)`-Layout eingehängt, unabhängig davon, wo die
Bedienung gerade ist) -- eine aktive Unterbrechung ergänzend zur passiven Hervorhebung in „Meine
Bestellungen", die weiterhin steht, bis eine Entscheidung fällt. Drei Wege je betroffener Position:

- **Ersatz wählen** — direkt aus dem Popup, landet über `POST /orders/:id/lines` in **derselben**
  Bestellung.
- **Ersatzlos, erledigt** — `outbox.dismiss()`, entfernt die Position endgültig.
- **Später entscheiden** — schließt nur das Popup (rein lokaler Zustand, nicht persistiert); die
  Bestellung bleibt unverändert in „Meine Bestellungen" stehen. Bewusst nicht „OK" benannt, siehe
  Kommentar in `SoldOutAlert.svelte`.

Wurde die Position bereits bezahlt, wird zusätzlich der **Rückerstattungsbetrag** angezeigt
(`refundAck.ts`), damit an der Kasse nicht gerechnet werden muss.

### Artikel mit Zutaten nach Wahl (Migration 0037)

Ursprünglich für Cocktails und gemischte Schnäpse gebaut, im Naming bewusst allgemeiner gehalten
(hands-on gemeldet, 2026-08-29: "der produkttyp 'mixgetränk' war vom naming nur als beispiel
gedacht") -- der Mechanismus ist nicht an Getränke gebunden, ein Baukasten-Snack funktioniert
genauso. Die Bedienung stellt beim Bestellen aus einer vordefinierten Liste zusammen, dazu ein
Freitextfeld (`MixSheet.svelte`, Dateiname historisch, siehe unten).

Kein eigener Produkt-Typ im Sinne einer neuen Tabelle -- nur `products.is_mixable` plus eine andere
Auslegung derselben `product_ingredients`-Kantenliste. **Bewusst NUR das sichtbare Naming
umgestellt** (Verwaltungs-UI, Benutzerhandbuch; seit 2026-12 heißt die Art „Zutaten nach Wahl“), nicht die DB-Spalte/den TS-Feldnamen/den
Export-Format-Schlüssel `isMixable` oder `MixSheet.svelte`: Eine Umbenennung dort würde eine neue
Migration, alle Server-Queries, den Backup-Export/-Import und diverse Tests anfassen, ohne dass
eine Bedienung davon je etwas sieht -- ein reiner interner Bezeichner, kein Grund für den Aufwand.

| `is_mixable` | Bedeutung von `product_ingredients` |
|---|---|
| `false` | Festes Rezept -- gilt immer, bestimmt die Verfügbarkeit |
| `true` | **Auswahlliste** -- was hineindarf; was hineinkommt, entscheidet die Bedienung |

Damit erbt der Typ die gesamte vorhandene Bestandsmaschinerie (Blatt-Auflösung, Sperren,
`is_pseudo`), statt sie danebenzubauen. Der Preis bleibt der Produktpreis; Zutaten summieren sich
nicht auf.

**Der Bestandsabzug folgt der gewählten Menge je Zutat**, nicht dem Rezept: `bookLine()` baut aus
den Komponenten eine Map `Blatt → Menge` und zieht per `unnest` je Blatt mit seinem eigenen Faktor
ab. Ein pauschales „einmal je Blatt" wäre hier falsch -- „2× Wodka" belastete sonst nur eine Flasche,
und der Bestand bliebe über den Abend systematisch zu hoch.

Die Zusammenstellung hängt an **jeder** Einheit (`order_line_components`), nicht nur an der ersten:
Jede Einheit ist eine eigene Position mit eigenem Bon und eigenem Status.

`order_line_components.ingredient_id` ist `on delete restrict` -- eine Zutat in einer gebuchten
Bestellung darf nicht unter der Historie weggelöscht werden. Wer ein Event löscht, muss deshalb
**erst die Bestellungen** löschen (siehe `seedDemo.ts`), sonst blockiert die Sicherung.

**Gruppierung:** Warenkorb, Bestellstatus und Stationsansicht fassen Positionen über
`produkt|notiz|status` zusammen. Die Zusammenstellung gehört zwingend in diesen Schlüssel
(`mixKey()`), sonst verschmelzen zwei verschieden gemischte Getränke zu einer Zeile und eine der
Mischungen verschwindet lautlos.

**Auf dem Bon** erscheinen die Zutaten unter dem Artikelnamen -- bewusst IM `artikel`-Baustein
(`artikelMitZutaten()`), nicht als neuer Baustein: Jedes gespeicherte Layout enthält „Artikel", aber
kein bestehendes kennt einen neuen Baustein. Sonst wären die Zutaten auf allen schon eingerichteten
Druckern still verschwunden.

**Im Demo-Datensatz** liegt seit 2026-08-31 eine eigene Kategorie **Cocktails** mit drei
zusammenstellbaren Einträgen (*Cocktail nach Wahl*, *Longdrink nach Wahl*, *Alkoholfreier Cocktail*),
dazu ein vierter unter Beilagen. Die drei sind bewusst unterschiedlich zugeschnitten -- kurze
Auswahl, lange Auswahl, ohne Alkohol --, weil erst der Vergleich zeigt, dass derselbe Mechanismus
alle drei trägt. Feste Rezepte (ein „Cuba Libre" als Artikel mit festen Zutaten)
demonstriert der Seed schon über *Currywurst mit Pommes*; die Cocktail-Karte deckt den anderen Fall
ab: der Gast entscheidet an der Theke. Die Spirituosen haben knappere Bestände als die Filler,
damit sich das „eine Zutat wird knapp"-Verhalten an einer Zutat zeigen lässt, die in **mehreren**
Karten steckt. Abgesichert durch `seedDemo.test.ts` (jeder Eintrag: zusammenstellbar, Auswahlliste
vorhanden, Ausgabestelle gesetzt).

## 7. Ausgabestellen

**Begriffe:** Die Oberfläche sagt seit 2026-12 durchgehend **Ausgabestelle**, **Artikel** und
**Zutat**. Code, Datenbank und Export bleiben bei `station`, `product` und `ingredient` (eine Zutat
ist ein Produkt mit `is_pseudo = true`). Die vier Arten im Editor: **Einzelartikel**, **Feste
Zutaten** (`product_ingredients` als Rezept), **Zutaten nach Wahl** (`is_mixable`) und **Zutat**
(`is_pseudo`). Ein Gerät mit Kiosk-Browser heißt **Kiosk-Gerät**, nicht Station; nur die Skripte
(`setup-station.sh`, `Station-einrichten.cmd`) tragen den alten Namen noch.

Eine **Station** (im Code) ist eine Ausgabestelle: Küche, Grill, Ausschank. Produkte werden ihr über
`product_stations` zugeordnet (Verwaltung → Zuordnung). Eine Position erscheint genau bei der
Station, die sie herstellt.

Die Stationsansicht (`/station/[id]`) hat zwei Darstellungen:

- **Tischweise** — was gehört zu Tisch 7?
- **Gruppiert** — wie viele Currywürste insgesamt? Für die Zubereitung.

Auf schmalen Geräten reicht die Breite nicht für beides, deshalb wird dort umgeschaltet statt
nebeneinandergestellt.

Jede Station hat einen **Bon-Modus** (`stations.bon_mode`):

| Wert | Bedeutung |
|---|---|
| `fertigstellung` | Standard. Der Bon läuft heraus, wenn die Position abgeschlossen wird — als Laufzettel zum Austragen. |
| `eingang` | Arbeitsbon: Der Bon läuft beim Eintreffen der Bestellung heraus. |
| `kein` | Rein digitale Bearbeitung, es entsteht kein Druckauftrag. |

Zwei weitere Einstellungen wirken hier:

- **Kurze Halte-Pause vor dem Nachrücken** (`grace_hold_enabled`) — verhindert, dass eine gerade
  abgehakte Zeile sofort verschwindet und die Finger auf der falschen Zeile landen.
- **Unbedruckte Positionen bleiben sichtbar** (`keep_unprinted_visible`) — eine abgeschlossene, aber
  noch nicht gedruckte Position verschwindet nicht aus dem Blick.

### Geschätzte Wartezeit

Zwei unabhängige Zahlen, beide über `menu/waitEstimate.ts`:

- **`avg_prep_seconds`** (pro Produkt, `products`): gleitender Mittelwert (EWMA, α=0,2) der Zeit
  von Bestellung bis Fertigmeldung, aktualisiert bei jedem Abschluss (`updateAvgPrepTime()`,
  `orders/printLine.ts`). Ein reiner historischer Wert — reagiert erst NACH einigen
  Fertigmeldungen auf einen wachsenden Rückstand, dafür robust und einfach. Die
  "Durchlaufzeiten" der Auswertung nehmen dagegen den Mittelwert aus den Positionen des Festes.
- **`estimatedWaitSeconds`** (live berechnet, kein eigenes Feld in der DB): warteschlangen-bewusst,
  seit 2026-08-18. Zwei Bausteine je Station — **Tempo** (Durchschnittsabstand der letzten 8
  Fertigmeldungen) und **Warteschlangen-Position** (`row_number()` je offener Zeile, sortiert nach
  Bestellzeit, event-weit über alle Tische einer Station hinweg). Wartezeit = Position × Tempo.
  Reagiert sofort auf einen wachsenden Rückstand, nicht erst nach dessen Auflösung. Ohne Station
  oder ohne mindestens zwei jüngste Fertigmeldungen `null` — der Client fällt dann auf
  `avgPrepSeconds` zurück (`preferredWaitSeconds()`, `catalog.svelte.ts`).

Angezeigt wird das Ergebnis an zwei Stellen: an der Artikel-Kachel beim Bestellen (nur wenn
**Geschätzte Zubereitungsdauer an der Kachel zeigen** an ist, siehe Abschnitt 13) und in der
Statusansicht der Bedienung (immer, unabhängig von diesem Schalter — dort ist die Frage nicht neu).

### Stornieren

Jede Stornierung geht über `POST /order-lines/:id/cancel` und fragt vorher nach. War die Position
schon bezahlt, steht der Rückgabebetrag in der Abfrage.

Aus einer **zusammengefassten** Zeile heraus (mehrere Einheiten desselben Artikels) öffnet
`GroupCancelSheet.svelte` eine Auswahl je Einheit -- mit Kennung, Status und, falls zutreffend, dem
schon bezahlten Betrag. Bewusst eine Auswahl statt eines „alles stornieren"-Knopfes: Der häufige
Fall ist der Teilrückzug. Die einzelnen Stornos laufen **nacheinander**, nicht parallel -- jeder
zieht serverseitig Bestand zurück und schreibt ins Transaktionsprotokoll.

Der Storno-Knopf sitzt als **Geschwister** neben dem Ausklapp-Button, nicht darin: Verschachtelte
`<button>` wären ungültiges HTML und auf dem Handy nicht sauber treffbar.

## 8. Bezahlen

Bezahlt wird tischweise (`/tables/[id]`) oder direkt an der POS-Kasse (`/kasse`).

- **Teilzahlung** ist der Normalfall: `order_lines.paid_qty` zählt mit, wie viel einer Position
  schon bezahlt ist. Vier Bier, zwei bezahlt — das ist ein gültiger Zwischenstand.
- **Sofortabrechnung** (`sofortabrechnung_enabled`): Bestellen und Kassieren in einem Schritt, gilt
  global für alle Tische, nicht pro Tisch.
- **Rückgeld als Trinkgeld** (`tip_as_change_enabled`) blendet im Zahldialog die entsprechende Option
  ein.
- **Bestätigen vor dem Kassieren** (`confirm_before_payment`) schiebt eine Rückfrage davor.

Zahlungen liegen in `payments` mit `payment_lines` je Position — eine Zahlung kann mehrere Positionen
teilweise abdecken.

### Direktverkauf

Ist `direktverkauf_enabled` gesetzt, gibt es einen Verkauf ohne Tisch: Der Gast steht vor der
Ausgabe. Mit `prioritize_direktverkauf` rücken solche Positionen in der Stationsansicht nach vorn —
der Gast wartet dort, während eine Tischbestellung erst noch ausgetragen werden muss.

**Der Abbruch eines angefangenen Verkaufs** ist der heikle Teil und war bis 2026-08-30 fehlerhaft.
Ablauf: `/kasse` bucht die Bestellung schon beim Übergang nach `step = 'checkout'`, damit die
Ausgabestellen sofort arbeiten können, während der Gast noch zahlt. „Neuer Verkauf" setzte danach
**nur den lokalen Zustand** zurück (`cart = []`, `bookedLines = []`) — serverseitig blieb eine
gebuchte, unbezahlte Bestellung stehen.

Das fiel deshalb so lange nicht auf, weil ein solcher Beleg praktisch unsichtbar ist: Direktverkaufs-
Räume sind aus `GET /sitzplan` ausgenommen, `catalog.tableById()` findet den Tisch also nie, und ein
Antippen in „Meine Bestellungen" führt ins Leere („findet keinen Punkt"). Ein DV gilt per Definition
als bezahlt — ein unbezahlter DV ist ein Widerspruch, den keine Ansicht vorsah.

`newSale()` storniert die gebuchten Positionen jetzt aktiv über `cancelLine()`
(`Promise.allSettled`, damit ein einzelner Fehlschlag die übrigen nicht verhindert). **Schlägt das
Stornieren fehl, bricht der Verkauf nicht ab**: Die fehlgeschlagenen Positionen bleiben in
`bookedLines` stehen, ein roter Hinweis erscheint, und es lässt sich erneut versuchen. Ein Abbruch,
der bei Netzverlust nur die Anzeige leert, würde genau den Geisterbeleg wieder erzeugen, den der Fix
beseitigen soll. Dazu sichern `beforeNavigate` und `beforeunload` denselben Zustand
(`offeneBuchung = step === 'checkout' && bookedLines.length > 0`) gegen Wegnavigieren ab.

## 9. Drucken

Die Druckkette ist bewusst so gebaut, dass **kein Gerät im Saal** einen Druckauftrag im Speicher
hält. Ein Auftrag entsteht in der Datenbank und verschwindet erst, wenn er gedruckt ist.

```
Ereignis (Position fertig / Abholschein)
   │
   ├─► print_jobs  (Zeile in Postgres, mit Verfallsgrenze)
   │
   ├─ transport = 'network' ─► Spooler im Server ─── TCP 9100 ───► Drucker
   ├─ transport = 'agent'   ─► Print-Agent holt ab ── USB/TCP ───► Drucker
   └─ transport = 'manual'  ─► wartet auf Bestätigung in der Verwaltung
```

**Beide Wege rendern über dieselbe Funktion** (`renderJob()` → `buildEscPosBytes()`). Es gibt keinen
zweiten Bon-Renderer, der auseinanderlaufen könnte.

### Der Spooler

`printing/spooler.ts` bedient `transport = 'network'`. Er ist **ereignisgesteuert**: `enqueuePrintJob()`
setzt per `pg_notify` in derselben Transaktion ein Signal, das Postgres erst beim Commit zustellt.
Dazu ein Sicherheits-Tick alle 15 s, der ein verpasstes Signal, einen Neustart mit wartenden Aufträgen
und die Wiederholungen abfängt.

Fehlversuche zählen in `print_jobs.attempts` und werden mit wachsendem Abstand wiederholt
(0/2/5/15/60 s). Ein ausgeschalteter Drucker blockiert damit weder die Warteschlange noch die anderen
Drucker.

Ein Detail mit Folgen: **Als Erfolg zählt, dass die Bytes herausgeschrieben sind** — nicht, dass die
Gegenstelle die Verbindung schließt. Viele Bondrucker schicken kein zeitnahes FIN. Würde erst
`close` zählen, liefe jeder Druck in die Zeitüberschreitung, der Auftrag würde als fehlgeschlagen
gewertet und **doppelt** gedruckt.

### Hängende Aufträge löschen

`printing/druckstau.ts` (Migration 0058). Ein Bon kann an zwei Stellen feststecken:

- **In PROSITs Warteschlange:** `DELETE /print-instances/:id/jobs?bis=<ms>` löscht alle ungedruckten
  Aufträge (wartend und verfallen). `bis` ist der Moment der Rückfrage; ein Bon, der währenddessen
  dazukommt, bleibt stehen.
- **Im Drucksystem des Agent-Rechners:** Dort gilt der Bon für PROSIT schon als gedruckt. Der Agent
  meldet alle 20 s die Zahl der Aufträge (`POST /print-agents/me/queues`, `print_instances.geraet_jobs`)
  und bekommt in der Antwort den Wunsch zum Leeren (`POST /print-instances/:id/geraet-leeren`). Er
  leert, zählt nach und meldet das Ergebnis. Ein Wunsch gilt nur 2 Minuten, damit ein erst am nächsten
  Morgen eingeschalteter Rechner nicht frische Bons wegwirft.

Der Agent braucht dafür kein sudo: Unter Linux bricht er seine Aufträge einzeln ab (`cancel <Nummer>`),
denn `cancel -a` erlaubt CUPS nur Verwaltern. Aufträge anderer Benutzer bleiben stehen und werden als
Rest gemeldet. Unter Windows läuft es über `Get-PrintJob | Remove-PrintJob`.

### Der Print-Agent

`apps/print-agent` ist ein kleiner Node-Prozess für Drucker, die nur lokal erreichbar sind (USB). Er
holt Aufträge per **Long-Poll** ab (`GET /print-instances/:id/next-jobs`, hält bis ~25 s offen) und
bestätigt mit `DELETE /print-jobs/:id`. Er bringt eine eigene kleine Weboberfläche für die
Einrichtung mit und meldet regelmäßig seinen Zustand.

Gekoppelt wird über einen **Pairing-Code** aus der Verwaltung (`print_pairing_codes`), nicht über eine
von Hand gepflegte Konfigurationsdatei. Der Server bleibt alleinige Quelle der Wahrheit; Umbenennen,
Transportwechsel oder ein neues Bon-Layout brauchen danach kein Anfassen des Geräts mehr.

### Sichtbarkeit

Jede Druckerinstanz führt `last_seen_at`, `last_error` und `last_error_at`. Verwaltung → **Drucker**
zeigt daraus „zuletzt aktiv vor X", den Fehlertext und die Zahl wartender bzw. verfallener Aufträge. Ohne das lässt
sich ein toter Drucker nicht von einem unbenutzten unterscheiden.

Aufträge, die zu lange liegen, verfallen (`jobExpiry.ts`) — sonst rauscht nach einer Störung der
Rückstau einer ganzen Stunde auf Papier heraus.

### Abholscheine an der POS-Kasse

`pos_kasse_receipt_mode` steuert, was beim Verkauf über den Tresen gedruckt wird:

| Wert | Ergebnis |
|---|---|
| `aus` | kein Abholschein |
| `pro_station` | je Ausgabestelle ein Bon (nur deren Positionen) |
| `einzelbon` | ein Bon über die ganze Bestellung |

Sein Aussehen kommt seit Migration 0048 aus einem eigenen Layout im Bon-Baukasten (siehe unten), nicht
mehr aus festem Code.

### Sammelzettel beim Direktverkauf

Der **Arbeitsbon** eines Direktverkaufs kommt wahlweise wie beim Tisch **je Teil** oder als
**Sammelzettel je Bestellung und Station** (`bon_settings.dv_ticket_mode`: `je_position` / `sammel`).
Tischbestellungen sind davon nie betroffen — dort trägt der Helfer jeden Zettel einzeln an den Tisch.

Ein Sammelzettel ist **ein** Druckauftrag (`print_jobs.kind = 'sammel'`) mit den Positionen in
`order_line_ids` (uuid[]). Ein Auftrag bleibt damit genau ein Stück Papier, und Druck-Agent, Spooler,
Verfall und Sammel-Nachdruck laufen unverändert. Wann er entsteht, hängt am Bon-Modus der Station:

| Bon-Modus | Sammelzettel |
|---|---|
| `eingang` | beim Bestellen, ein Auftrag je Station, ausgeliefert nach dem Änderungsfenster (ab der jüngsten Zeile) |
| `fertigstellung` | erst, wenn an dieser Station **nichts** von der Bestellung mehr offen ist — dann ist sie abholbereit |
| `kein` | nichts |

Die übrigen Wege gehen mit:

- **Storno vor dem Druck:** Das Teil fliegt aus `order_line_ids`; war es das letzte, entfällt der
  Auftrag (ein leerer Sammelzettel ist per Constraint unmöglich).
- **Storno nach dem Druck:** Storno-Bon für genau das eine Teil, im DV-Layout.
- **Nachdruck** einer Position: der ganze Zettel neu, mit dem aktuellen Stand (stornierte Teile
  fallen heraus) — und wie überall kein zweiter, solange einer wartet.
- **Ersatzartikel:** Ein nachträglich ergänztes Teil steht auf keinem Zettel und bekommt einen
  eigenen, ohne die schon ausgegebenen zu wiederholen.
- **Druckstatus an der Station:** Die Abfrage je Position sucht über `order_line_id` **und**
  `order_line_ids` (btree- bzw. GIN-Index, beide mit 0048 angelegt — vorher gab es für diese
  Abfrage gar keinen Index).

## 10. Der Bon-Baukasten

Das Bon-Layout ist eine **Liste von Bausteinen** (`bon_settings.blocks`, JSONB), keine feste
Reihenfolge mit Schaltern. Die Liste *ist* das Layout: Reihenfolge zählt, Bausteine dürfen doppelt
vorkommen, und was nicht in der Liste steht, wird nicht gedruckt.

**Drei Layouts** (seit Migration 0048), je eine eigene Liste, in der Verwaltung über einen Umschalter
auf derselben Seite bearbeitet:

| Zettel | Spalte | Standard, solange nie bearbeitet |
|---|---|---|
| Tischbon (Arbeitsbon/Laufzettel) | `blocks` | abgeleitet aus den alten Schaltern |
| DV-Arbeitsbon | `dv_blocks` | `standardDvBloecke()`: inverser Balken „DIREKTVERKAUF", Nummer sehr groß, Abholstelle, kein Preis |
| DV-Abholschein | `receipt_blocks` | `standardAbholscheinBloecke()`: Nummer sehr groß, Positionen mit Preis, Summe — liest die alten Kopf-/Fuß-/Preis-Schalter |

Alle drei laufen durch **denselben** Renderer (`renderBon()` in `renderTicket.ts`) über eine
gemeinsame Form `BonInhalt` — deshalb kann jedes Layout jeden Baustein. „Artikel" passt sich an:
bei genau einem Teil wie gewohnt (Anmerkung und Preis in eigenen Bausteinen), bei mehreren eine
Liste „2x Bratwurst" mit eingerückten Anmerkungen, und „Anmerkung"/„Preis" entfallen. Gleiche Teile
fasst `postenZusammenfassen()` zusammen — gleich heißt Name, Anmerkung, Preis **und** Zutaten.

**Bausteintypen:** Freier Text · Tisch/Bon-Nummer · Artikel · Anmerkung · Preis · Kennung ·
Bedienung · Bestellzeit · Druckzeit · Trennlinie · Leerzeile · QR-Code · Strichcode — und nur in den
DV-Layouts angeboten: Abholstelle („Abholung: Küche") · Positionen mit Preis (Betrag rechtsbündig,
rutscht bei Platzmangel in die nächste Zeile) · Summe · Anzahl Teile (erst ab zwei)

**Je Baustein einstellbar:** Größe (1–3) · Fett · Ausrichtung · Unterstrichen (einfach/dick) ·
Invers · Doppeldruck · Schriftart A/B

Das entspricht den ESC/POS-Befehlen `GS !`, `ESC E`, `ESC a`, `ESC -`, `GS B`, `ESC G`, `ESC M`.
QR-Code läuft über `GS ( k` (fünfteilige Folge: Modell, Modulgröße, Fehlerkorrektur, Daten ablegen,
drucken), Strichcode über `GS k` als CODE39. Ohne eigenen Text verschlüsseln beide die Bon-Kennung —
Abholschein einscannen statt abtippen.

Zwei Dinge sind **bewusst keine Bausteine**:

- **Der Storno-Hinweis.** Ein Widerruf landet auf demselben Stapel wie die echten Arbeitsbons und muss
  sich beim Durchblättern auf einen Blick unterscheiden. Ein versehentlich entfernter Hinweis wäre ein
  Zettel, der wie ein Arbeitsauftrag aussieht.
- **Papierbreite und Schriftart des Geräts.** Die beschreiben den Drucker, nicht das Layout. Aus ihnen
  ergibt sich die Zeichenzahl je Zeile (58 mm: 32/42, 80 mm: 48/64) und damit die Länge der
  Trennlinien.

### Die Vorschau

Die Verwaltung zeigt einen **Papierstreifen** in der Breite des eingestellten Papiers, mit echten
Größen, echter Ausrichtung und echten Auszeichnungen. Sie entsteht aus derselben Befehlsliste, die
auch die Druckbytes erzeugt (`renderPreviewLines()` neben `buildEscPosBytes()`).

Codes zeichnet die Vorschau als **Feld in ihrer Papiergröße mit dem Inhalt darunter**, nicht als
gemaltes Symbol: Ein selbst gezeichneter QR-Code wäre nicht scanbar, sähe aber wie einer aus.

> **Regel für Erweiterungen:** Jede neue Formatierung muss durch **drei** Stellen —
> `escpos.ts` (Bytes), `escposPreview.ts` (Vorschau) und den Emulator. Fehlt eine, zeigt das
> Prüfwerkzeug etwas anderes als das Gerät. Genau das war am 13./14.08.2026 zweimal der Fall.

## 11. Echtzeit: SSE

Änderungen erreichen die Geräte über **Server-Sent Events** (`GET /events`), nicht über Polling. Der
Ereignisbus (`events/bus.ts`) veröffentlicht **nach dem Commit**; vorher wäre das Ereignis eine
Behauptung über eine Transaktion, die noch scheitern kann.

Zusätzlich gibt es **Broadcasts** (`broadcasts`): kurze Mitteilungen der Verwaltung an alle Geräte
(„Bier ist alle", „Küche schließt in 20 Minuten").

Die Uhr der Geräte wird gegen die Serverzeit abgeglichen (`clockSync.svelte.ts`, aus dem
`Date`-Header jeder Antwort). Ohne das würde ein Gerät mit falsch gestellter Uhr „zuletzt erreichbar
vor 3 Stunden" anzeigen, obwohl der Drucker gerade eben gedruckt hat.

### Verbindungszustand: eine Quelle, zwei Anzeigen

`connectionStatus.svelte.ts` liefert **einen** abgeleiteten Zustand, aus dem sich sowohl der Punkt in
der Kopfzeile als auch der Hinweisstreifen speisen:

| `stufe()` | Bedingung | Punkt | Streifen (`bannerFaellig()`) |
|---|---|---|---|
| `gestoert` | `!online` oder eine schwere Warnung | rot + „Offline" | sofort |
| `instabil` | SSE getrennt oder letzter Aufruf fehlgeschlagen | orange | erst nach `INSTABIL_BANNER_MS` (15 s) |
| `ok` | sonst | grün | nie |

Beide Komponenten (`ConnectionNotch.svelte`, `ConnectionBanner.svelte`) tickern im Sekundentakt gegen
diesen Zustand. Vorher rechnete **jede Komponente ihre eigene Variante** — mit dem Risiko, dass Punkt
und Streifen Unterschiedliches behaupten.

Die Staffelung ist eine Betriebsentscheidung, keine Kosmetik: Im Zelt ist ein kurzer WLAN-Hüpfer der
Normalfall, und ein Streifen kostet eine Bildschirmzeile. Der Punkt reagiert deshalb sofort, der
platzraubende Streifen erst, wenn es wirklich länger klemmt.

> **Testfalle:** `connectionStatus` ist ein Modul-Singleton, und `subscribeToEvents` hält seine
> Verbindung ebenfalls modulweit (`if (!source) connect()`); `init()` setzt `sseConnected` nicht
> zurück. Ein „alles in Ordnung"-Test kann deshalb nur **vor** dem SSE-Block stehen, sonst hängt sein
> Ergebnis an der Testreihenfolge.

## 12. Datenmodell

Die tragenden Tabellen:

| Tabelle | Inhalt |
|---|---|
| `events` | Das eine Fest samt aller globalen Schalter |
| `rooms`, `tables` | Räume und Tische (`display_name` = der Alias, den die Bedienung sieht) |
| `categories`, `products` | Speisekarte |
| `product_ingredients` | Zutaten mit `stock` — daran hängt „ausverkauft". **Doppelte Bedeutung** (Migration 0037): bei `products.is_mixable = false` das feste Rezept, bei `true` die Auswahlliste, aus der die Bedienung zusammenstellt |
| `order_line_components` | Was die Bedienung bei einem Mixgetränk tatsächlich gewählt hat, mit Menge je Zutat — bestimmt dann den Bestandsabzug ANSTELLE des Rezepts |
| `product_stations` | Welche Ausgabestelle stellt was her |
| `stations` | Ausgabestellen samt `bon_mode` |
| `staff` | Personalliste für die Anmeldung |
| `orders`, `order_lines` | Bestellungen und Positionen (`paid_qty`, `finished_at`, `added_at`) |
| `payments`, `payment_lines` | Zahlungen, auch teilweise |
| `print_instances` | Drucker: `transport`, `host`, `port`, `last_seen_at`, `last_error` |
| `print_jobs` | Druckwarteschlange: `kind` (`ticket`/`storno`/`receipt`/`sammel`), `order_line_ids` (Sammelzettel), `attempts`, `expired_at` |
| `print_agents`, `print_pairing_codes` | Agenten und ihre Kopplung |
| `bon_settings` | Bon-Layout: `blocks` (Tischbon), `dv_blocks`, `receipt_blocks` (JSONB), `dv_ticket_mode` |
| `broadcasts` | Mitteilungen an alle Geräte |

**Migrationen** liegen als nummerierte SQL-Dateien in `apps/server/db/migrations/` und werden über
den Dateinamen verfolgt. Sie laufen beim Serverstart. Jede trägt oben in Prosa, *warum* sie existiert
— mehrere davon sind das ehrlichste Protokoll dieses Projekts.

## 13. Einstellungen

Global, in `events`, gesetzt unter Verwaltung → Event:

| Schalter | Wirkung | Default (neues Event) |
|---|---|---|
| Sofortabrechnung | Bestellen und Kassieren in einem Schritt | an |
| Rückgeld als Trinkgeld | Zusätzliche Option im Zahldialog | aus |
| Kurze Halte-Pause vor dem Nachrücken | Abgehakte Zeile verschwindet nicht sofort | an |
| Unbedruckte Positionen bleiben sichtbar | Fertig, aber noch nicht gedruckt bleibt im Blick | aus |
| Bestätigen vor dem Kassieren | Rückfrage vor der Zahlung | an |
| Direktverkauf | Verkauf ohne Tisch | aus |
| Direktverkauf bevorzugen | Solche Positionen zuerst in der Ausgabe | aus |
| Überverkauf erlauben | Buchen trotz zu geringem Bestand | aus |
| Tischauswahl öffnet mit | Zahlenfeld oder Scroll-Liste | Liste |
| Geschätzte Zubereitungsdauer an der Kachel zeigen | „dauert normalerweise ~X Min" schon beim Bestellen, nicht erst im Status | aus |
| Preis pro Position darf angepasst werden (`price_override_enabled`, Migration 0043) | Blendet im Positionseditor ein Preisfeld ein | aus |

Beim **Preisfeld** ist die Umsetzung bewusst „gar nicht da" statt „vorhanden, aber gesperrt"
(hands-on gewünscht, 2026-08-29: *„Die Option soll dann einfach gar nicht angezeigt werden wenn
nicht konfiguriert"*). Ein sichtbares, aber totes Feld erzeugt an der Theke die Frage, warum es
nicht geht; ein fehlendes Feld erzeugt gar keine.

Die drei "an"-Defaults kommen seit Migration 0036 (2026-08-25) als Spalten-Default von `events`,
nicht aus dem Anwendungscode -- ein `insert into events (name) values (...)` ohne diese drei Spalten
übernimmt sie automatisch. Wirkt **nur auf künftig neu angelegte Events** (Demo-Reseed über
`routes/demo.ts`, oder ein neues echtes Event), bewusst kein rückwirkendes `update` auf schon
bestehende Zeilen.

Der frühere globale **Verwaltungs-PIN** stand ebenfalls hier — mit Migration 0031 durch die
personenbezogene Zugriffssteuerung ersetzt, siehe Abschnitt 3.

Gerätebezogen (im Browser gespeichert): gewählte Rolle, Gerätename, Anzeigethema, die Sprachwahl der
Anmeldeseite.

### Sprache

Deutsch oder Englisch, **pro Person** statt pro Fest — damit eine englischsprachige Aushilfe Englisch
sieht, während die Küche daneben bei Deutsch bleibt. Es gilt, in dieser Reihenfolge:

1. die persönliche Wahl (Menü → Einstellungen; `staff.language`, Migration 0049) — am
   Konto gespeichert, gilt also auf jedem Gerät, auf dem sich die Person anmeldet;
2. die Wahl an diesem Gerät (Umschalter auf der Anmeldeseite, im Browser gespeichert);
3. die Browsersprache;
4. Deutsch.

Ein Wechsel greift sofort, ohne Neuladen. Meldungen des Servers kommen in derselben Sprache: Die App
schickt sie als `Accept-Language` mit, ohne diesen Header antwortet der Server Deutsch.

Die **Bon-Sprache** ist davon getrennt: ein Wert für das ganze Event unter Verwaltung → Bon-Layout
(`bon_settings.language`, Migration 0050), Vorgabe Deutsch — den Bon liest die Küche, nicht die
Aushilfe. Übersetzt werden nur die festen Teile („Tisch", „Summe", „STORNO", Datum …).

Nie übersetzt wird, was jemand selbst eingetragen hat: Artikel-, Raum- und Ausgabestellennamen, Aliase,
Anmerkungen, Kopf- und Fußtext des Bons. Ebenfalls deutsch bleiben das Einrichtungsskript, der
Druck-Agent, die Zentrale und rohe Fehlerdetails von Druckern und Sicherung (Begründung:
`architecture.md`, „Zweisprachigkeit").

### Was es NICHT gibt: den Hybrid-Modus

Bis August 2026 stand in der Verwaltung ein Häkchen „Hybrid-Modus aktiv". Es tat nichts — der Wert
wurde gespeichert, gesichert und angezeigt, aber nirgends ausgewertet.

Gemeint war ein **Cloud-Relay**: ein selbst betriebener Server, zu dem der lokale Server ausgehend
tunnelt, damit Bedienungen außerhalb der WLAN-Reichweite weiterarbeiten können. Die Idee ist
verworfen (2026-08-15), die Spalte mit Migration 0030 entfallen. Begründung in
`architecture.md`, Ebene 10 — kurz: Die Outbox deckt den Verlustfall schon ab, ein Relay macht aus
„nur das Vereins-WLAN kommt dran" ein „jeder im Internet, der die Adresse kennt" (die inzwischen
gebaute Anmeldung, siehe Abschnitt 3, senkt dieses Risiko, hebt es aber nicht auf), es hängt an
Vereinsheim-Internet und Mobilfunk (beides beim Fest am schlechtesten), und ein zweiter Access
Point löst dasselbe Reichweitenproblem billiger.

Ältere Event-Profile tragen das Feld noch; der Import nimmt es entgegen und wirft es weg, statt die
Sicherung abzulehnen.

## 14. Betrieb

Einen echten Festserver einrichten, Kiosk-Geräte ausrollen, aktualisieren: siehe
[Installation und Ausrollen](handbuch-installation.md). Dieser Abschnitt beschreibt den Betrieb
aus Entwicklersicht.

### Voraussetzungen

Node 20+, Postgres 16, ein Netz, in dem sich alle Geräte und Drucker sehen.

### Start

```bash
# Datenbank
docker compose up -d                    # bringt prosit-postgres-1

# Server (Port 3000)
cd apps/server && npm run dev

# Weboberfläche (Entwicklung, Port 5183)
cd apps/web && npm run dev

# Weboberfläche (Produktionsbau, eigener Port)
cd apps/web && npm run build && node tools/start-prod.mts     # PORT=4180
```

Der Service Worker existiert **nur im gebauten Stand**, nicht in `vite dev`. Alles, was mit Offline
zu tun hat, muss gegen den Produktionsbau geprüft werden.

### Ubuntu-Updates auf den Cluster-Knoten

Automatische Updates sind auf den Knoten **aus** (`infra/knoten-setup.sh`): Sie laufen sonst täglich zu
einer zufälligen Zeit und starten danach Dienste neu, auch CUPS und den Druck-Agenten. Sicherheitsupdates
kommen deshalb nur, wenn sie jemand einspielt: etwa einmal im Monat und spätestens eine Woche vor einem Fest,
nie am Festtag. Immer ein Knoten nach dem anderen, die Replikate zuerst:

```bash
sudo apt-get update && sudo apt-get upgrade
sudo systemctl reboot      # wenn /run/reboot-required da ist
sh infra/knoten.sh exec patroni patronictl -c /tmp/patroni.yml list   # erst weiter, wenn alle "streaming" sind
```

Vor dem letzten Knoten die Führung mit `patronictl switchover` abgeben.

### Sicherung

Verwaltung → Sicherung (`routes/backup.ts`) bündelt fünf unabhängige Dinge:

| Was | Endpunkt | Wofür |
|---|---|---|
| Automatische Sicherung | `GET /backup-status`, `POST /backup-now` | `pg_dump` im Intervall aus dem Serverprozess (`backup/scheduledBackup.ts`). Standardmäßig AUS -- schaltet sich erst mit `BACKUP_DIR` ein, dazu `BACKUP_INTERVAL_MINUTES` (60) und `BACKUP_KEEP` (48). Atomar geschrieben (`.part` → `rename`) und erst nach `pg_dump`s Exit-Code gültig, damit nie eine halbe Datei wie eine gültige Sicherung aussieht. Erfolg UND Fehler stehen sichtbar in der Verwaltung: Eine still fehlschlagende Sicherung ist schlimmer als gar keine. Läuft nur auf dem aktiven Knoten (`PROSIT_STANDBY`). |
| Konfigurations-Export/-Import | `GET /export`, `POST /import` | Speisekarte/Räume/Ausgabestellen/Personal/Bon-Layout zwischen Systemen übertragen, per Namen referenziert (portabel). Import lehnt ab, sobald schon Bestellungen existieren. |
| Vollständige DB-Sicherung | `GET /database-backup` | `pg_dump` (`--clean --if-exists`, `--no-owner --no-privileges`) -- 1:1-Schnappschuss inkl. Bestellhistorie, für Disaster Recovery. |
| DB-Wiederherstellung | `POST /database-restore` | Kehrseite dazu -- Upload + `psql -v ON_ERROR_STOP=1` serverseitig, siehe `backup/databaseRestore.ts`. Verlangt ein Verwaltungs-Token (`NUR_VERWALTUNG`, seit der Anmeldung Ebene 11 -- vorher gab es dort keine echte Auth, die Zeile hier stammt aus dieser Zeit). Verweigert zusätzlich jeden Versuch, sobald die Zieldatenbank schon Bestellungen hat (`assertDatabaseEmpty()`), nur für ein frisches System vor dem Fest gedacht -- und auf einer öffentlichen Vorführung (siehe unten) unabhängig vom Token komplett gesperrt, weil `psql` jede Anweisung in der Datei mit vollen Rechten des DB-Nutzers ausführt (RCE-Risiko). |
| Logs | `GET /server-log`, `GET /action-log` | Siehe unten. |

**Die Sicherung gehört von der Maschine herunter** — eine Sicherung auf demselben Rechner überlebt
genau die Ausfälle nicht, für die man sie anlegt. Deshalb zeigt `BACKUP_DIR` auf ein gemountetes
Verzeichnis des Hosts (USB-Stick, Netzlaufwerk), nicht auf ein Docker-Volume; siehe
`infra/docker-compose.ha.yml`.

**Nicht abgedeckt (bewusst):** `.env`, Caddy-Konfiguration, Compose-Dateien -- Bereitstellungs-
Artefakte des jeweiligen Rechners, kein Anwendungszustand. Das Event-Profil steckt in der Datenbank
und ist damit vollständig mitgesichert.

### Öffentliche Vorführung

`PUBLIC_DEMO=true` (Ebene 12, ausführliche Begründung in `architecture.md`, Abschnitt „Öffentliche
Vorführung") ist eine eigene, von `DEMO_MODE` unabhängige Umgebungsvariable für eine Instanz, die
wirklich jeder im Internet erreicht -- nicht nur per VPN. Drei Wirkungen:

1. **Zusätzliche Sperre unabhängig vom Token** (`auth/requireAuth.ts`,
   `GESPERRT_IM_OEFFENTLICHEN_DEMO`): DB-Wiederherstellung/-Backup, Server-/Transaktionslog,
   Personal-Verwaltung, Geräteliste und die komplette Drucker-Schreibfläche (Host/Port frei
   editierbar plus `test-print` -- SSRF-Risiko) liefern 403, **auch mit einem sonst gültigen
   Verwaltungs-Token**. Greift vor jeder anderen Prüfung.
2. **`/demo/reset` bleibt strukturell nicht registriert** -- unabhängig davon, ob `DEMO_MODE`
   ebenfalls gesetzt ist (`app.ts` prüft beide Variablen gemeinsam). Der Reset läuft stattdessen
   automatisch:
3. **Automatischer Reset** (`admin/scheduledDemoReset.ts`, gleiches Muster wie die automatische
   Sicherung oben): alle `PUBLIC_DEMO_RESET_INTERVAL_MINUTES` (Standard 240 = 4 Stunden) wird das
   Demo-Event neu angelegt. Ein fälliger Reset wird übersprungen, solange es im Demo-Event eine
   Bestellung der letzten 10 Minuten gibt -- ein Besucher, der gerade aktiv bestellt, soll nicht
   mitten im Vorgang den Boden unter den Füßen verlieren.

Zusätzlich, **nur unter `PUBLIC_DEMO`** registriert (nicht global -- ein e2e-Testlauf gegen den
Entwicklungsserver überschreitet routinemäßig weit mehr als 240 Anfragen/Minute, ein immer aktives
Limit hätte den eigenen Testbetrieb gebrochen): ein Rate-Limit (`@fastify/rate-limit`,
240 Anfragen/Minute; `POST /login` zusätzlich auf 20/Minute begrenzt, weil die -- absichtlich ohne
PIN erreichbare -- Personenliste sonst durchprobierbar wäre). `CORS_ORIGIN` (kommagetrennt, ebenfalls
unabhängig von `PUBLIC_DEMO` nutzbar) schränkt CORS auf die öffentliche Domain ein, Default bleibt
`origin: true`.

Die Verwaltung blendet Personal/Drucker/Geräte/Sicherung aus Seitenleiste und Kacheln aus, wenn
`GET /event` `publicDemoEnabled: true` meldet -- reine Höflichkeit, der Schutz sitzt serverseitig.

### Übung, Demo, Entwicklung markieren

`PROSIT_INSTANZ` (Feedback Weihnachtsfeier 2026-12-19: eine Bedienung hatte die Übungsinstanz als
App auf dem Handy und bestellte den ganzen Abend dorthin) kennzeichnet eine Instanz, die **nicht**
der Festbetrieb ist: `uebung`, `demo`, `entwicklung` oder `test` (ein unbekannter Wert gilt als
`test`). **Ohne Variable = Festbetrieb, keine Markierung** -- an den Festknoten wird nichts gesetzt.
`PUBLIC_DEMO=true` gilt auch ohne Angabe als `demo`.

Der Server meldet die Art in `GET /health` (`instanz`, `src/instanz.ts`); die Web-App liest sie mit
der ohnehin laufenden HA-Abfrage mit, merkt sie sich im Gerät (auch ein Start ohne Netz zeigt sie)
und markiert dann **jede** Ansicht, ohne dass sich Höhen oder Abstände verschieben: Die Kopfzeile
(`header.topbar`) ist apricot getönt und trägt an ihrer Unterkante die Plakette „Kein
Produktivsystem" (`tokens.css`, `:root[data-instanz]`), derselbe Text steht vor dem Fenstertitel.
Welche Art es ist, zeigt die Oberfläche nicht. Ansichten ohne Kopfzeile (Anmeldung) zeigen die
Plakette unten am Bildschirmrand
(`InstanzMarkierung.svelte`).

Derselbe Wert als Build-Arg des Web-Images (`PROSIT_INSTANZ`, siehe `apps/web/vite.config.ts`)
benennt die installierte App um („PROSIT Übung") und färbt sie anders. Gesetzt in
`docker-compose.cloud-training.yml` (uebung), `docker-compose.demo.yml`, `docker-compose.cloud.yml`,
`docker-compose.cloud-test.yml` (demo) und `docker-compose.cluster-uebung.yml` (uebung). Eine schon
installierte Übungs-App behält ihren alten Namen, bis sie neu hinzugefügt wird; die Markierung
kommt aber sofort.

### Logs

Zwei unabhängige, rotierende Logdateien (`logging/rotatingFile.ts`, größenbasiert, zwei
Generationen à ~5 MB), beide über Verwaltung → Sicherung herunterladbar:

- **Server-Log** (`logging/fileLog.ts`) -- zweiter Pino-Stream neben stdout, deckt jede
  bestehende `request.log.*`-Stelle automatisch mit ab. "Ist das System okay": HTTP-Anfragen,
  Ausnahmen, Fehler.
- **Transaktionsprotokoll** (`logging/actionLog.ts`, ergänzt 2026-08-18) -- "Was ist
  passiert": eine kompakte, für Menschen lesbare Zeile je Aktion (bestellt, storniert,
  bearbeitet, fertig, nachdruck, bezahlt), mit Zeit/Person/Tisch/Artikel/Betrag. Geloggt wird
  ausnahmslos NACH einem erfolgreichen Commit in den jeweiligen Routen-Handlern, nie in den
  reinen DB-Funktionen selbst (sonst stünde eine Aktion drin, deren Transaktion hinterher
  zurückgerollt wurde). Ein Sammel-Abschluss (`print-batch`, z. B. "alle" für hunderte
  Positionen) erzeugt bewusst EINE Zeile, nicht eine je Position.

### Telemetrie aus den Geräten

Schalter „Messung im Betrieb" (Verwaltung → Event, Migration 0059, Default aus). Begründungen und
Grenzwerte stehen in `docs/konzept-telemetrie.md`.

- **Im Gerät** (`lib/telemetrie.ts`, angeschlossen in `lib/telemetrieStart.ts`): Zähler je 5 Minuten
  und die letzten 200 Ereignisse, gepuffert im `localStorage` (`prosit-tm-…`, höchstens 200 KB). Kein
  laufender Timer: Gesendet wird höchstens alle 5 Minuten im Nachgang einer Anfrage der App, nie bei
  verdeckter App oder wartender Bestellung. Ein eigener Fehler schaltet die Messung bis zum nächsten
  Start ab.
- **Am Server** (`telemetrie/annahme.ts`, `telemetrie/schreiben.ts`): `POST /telemetrie` legt nur in
  den Speicher und antwortet sofort, geschrieben wird gebündelt alle 5 Minuten. Das Gerät löscht ein
  Paket erst, wenn der Server es als gespeichert meldet. Nach einem Failover kommt es also noch einmal.
- **Messlauf** (`events.telemetrie_lauf`): „Nächstes Fest vorbereiten" vergibt ihn neu. Pakete mit
  einem fremden Lauf werden verworfen, sonst landeten alte Puffer im neuen Fest.
- **Ablesen:** `telemetrie.json` und `geraeteprotokolle.txt` im Diagnosepaket (Verwaltung → Sicherung).

Neue Stellen dürfen nur Kennungen, Zeiten und Pfadmuster melden, nie Artikel, Beträge oder Eingaben.

### Geräte

Verwaltung → Geräte zeigt, welche Geräte sich gemeldet haben, mit Name, Rolle und letztem Lebenszeichen.
Der Name wird aus dem angemeldeten Personalnamen und den Browser-Angaben abgeleitet
(`deviceId.ts`) — das ist zuverlässiger, als von jedem Helfer eine Eingabe zu erwarten.

**Feste Zuordnung** (`device_roles`, Migration 0039): Ein Gerät lässt sich dauerhaft einer
Ausgabestelle zuweisen (`PUT /devices/:hostname/role`, admin-only) und springt danach beim
**Öffnen der App** direkt dorthin (`afterNavigate`, nur `type === 'enter'` -- eine App-interne
Navigation löst das bewusst nicht aus, sonst käme man über Menü → Ausgabe nie mehr an die Liste).
Voraussetzung: Das Gerät war schon einmal angemeldet, das Token bleibt im `localStorage`.

### Auto-Provisionierung

Geht einen Schritt weiter als die feste Zuordnung: Ein **Geräteprofil** (`device_profiles`,
Migration 0040-0042) beschreibt eine **Maschine am Hostnamen**, bevor sie überhaupt existiert --
Rolle, Ausgabestelle, ob ein Druck-Agent laufen soll und welche Drucker er bedient, optional eine
Person fürs Auto-Login.

Eine frisch aufgesetzte Maschine (Ubuntu 24.04 / Raspberry Pi OS) holt sich ihr Profil über
`GET /provision/:hostname` selbst ab, dann `POST /provision/:hostname/agent` für einen
Agent-Zugang (Ersatz für den Kopplungscode). Beide Routen laufen **ohne Personal-Token**, aber nur
innerhalb eines ausdrücklich geöffneten, **ablaufenden Aufbaufensters**
(`events.provisioning_until`) -- eine frische Maschine hat noch nichts, womit sie sich ausweisen
könnte, und der Vorgang, der ihr einen Zugang verschafft, darf deshalb selbst nicht
zugangspflichtig sein. Ein Dauerschalter wäre eine Dauerlücke.

Ausgeliefert wird alles über ein vom Server selbst gebautes Skript (`GET /setup-station.sh`,
`provisioning/setupScript.ts`) -- die eigene Adresse steckt dadurch automatisch darin:

```bash
curl -fsSL http://<server>:3000/setup-station.sh | sudo bash
```

Richtet Kiosk (`cage` + Chromium als systemd-Dienst), Bildschirm-/Energieeinstellungen,
CUPS-Warteschlangen für Netzwerkdrucker (`lpadmin -m raw`) und den Druck-Agenten komplett selbst
ein. Real durchgestochen (2026-08-28): frisches Ubuntu 24.04 in einer VM, ein Skriptaufruf, danach
kam ein echter Bon im ESC/POS-Emulator an.

Hinter Caddy liegt das Skript unter `https://<domain>/api/setup-station.sh`. Caddy reicht das
abgeschnittene Präfix als `X-Forwarded-Prefix` mit, damit `SERVER` im Skript auf `/api` zeigt und
nicht auf die Weboberfläche. Ganz ohne Tippen geht es per Netzboot: [pxe.md](pxe.md) installiert
Ubuntu und ruft das Skript beim Erststart selbst auf.

Den Agent-Code selbst holt sich das Skript dabei per `GET /print-agent-bundle.tar.gz`
(`provisioning/printAgentBundle.ts`) vom selben Server -- ein schreibgeschützter Bind-Mount von
`apps/print-agent` (`infra/docker-compose.*.yml`, außerhalb des auf `apps/server` begrenzten
Docker-Build-Kontexts) statt eines Kopierschritts, den man vergessen kann. Ursprünglich musste der
Agent-Code von Hand nach `/opt/prosit-print-agent` kopiert werden, sonst blieb der systemd-Dienst
unangelegt -- ein echt gefundener, erst nachträglich geschlossener Rest (2026-09-01).

Der Druck-Agent gleicht seine Druckerzuordnung beim Start selbst mit dem Server ab
(`fetchAgentConfig`/`abgeglicheneKonfiguration()` in `apps/print-agent/src/cli.ts`) -- der lokale
Stand bleibt gültig, wenn der Server gerade nicht erreichbar ist; ein von Hand gekoppelter Agent
ohne hinterlegtes Profil bleibt unangetastet.

Bei jedem Start meldet der Agent außerdem zurück, welche Warteschlangen das Betriebssystem dort
kennt (`POST /print-agents/me/printers`, `print_agents.local_printers`) -- bei einem Netzwerkdrucker
legt das Skript die Warteschlange selbst mit einem gewählten Namen an, bei einem USB-Drucker vergibt
CUPS den Namen erst auf der Maschine selbst. In Verwaltung → Geräte schlägt das Zielfeld einer
Druckerzuordnung die gemeldeten Warteschlangen deshalb vor (`<datalist>`, `GET /device-profiles`
führt Profil und Meldung über den Hostnamen zusammen) -- der Name muss so nicht mehr von der
Maschine abgetippt werden. Vor dem allerersten Agentenstart ist die Liste naturgemäß leer.

### Zentrale und Werkbank

Für mehrere Systeme (Standby-Knoten, wechselnde Feste) gibt es `apps/zentrale` (siehe
[Die Bestandteile](#2-die-bestandteile)), nach dem Muster von `apps/print-agent` (lokale
Oberfläche auf `127.0.0.1:7080`, Konfigdatei mit `mode 0600`). Es hat **keinen Dienst auf dem
Festserver** und läuft nur auf einem Einrichtungs-Notebook, das am Festtag ausgeschaltet sein darf.
Zwei Aufgaben: hinsehen (`/health`, `/print-instances`, `/backup-status`, `/devices` je System) und
Festprofile transportieren (`GET /export` → `POST /import`).

Zusammengestellt wird ein Fest weiterhin in der **echten** Verwaltung -- auf einer eigenen
PROSIT-Instanz auf dem Notebook, der „Werkbank" (`infra/docker-compose.werkbank.yml`, ohne Caddy,
da nur `localhost` genutzt wird). Details: `apps/zentrale/README.md`, `architecture.md` Ebene 11.

### Startbildschirm-Modus: zwei Scroll-Architekturen

Die Bedienansicht verhält sich **absichtlich unterschiedlich**, je nachdem, ob sie vom
Startbildschirm oder in einem Browser-Tab läuft. Das ist keine Nachlässigkeit, sondern ein
erzwungener Kompromiss.

- **Vom Startbildschirm** (`html[data-standalone]`): feste Shell. `body` ist eine Flex-Spalte mit
  `position: fixed`, die Bedienleiste ist ein `static` gesetztes Flex-Kind, gescrollt wird nur die
  `.scroll-region` unterhalb des stehenden Kopfbereichs. Damit bleibt die Leiste immer im Bild und
  die Seite hüpft nicht.
- **Im Browser-Tab**: normaler Dokument-Scroll, wie zuvor. **Ohne** Dokument-Scroll klappt Safari
  seine eigenen Leisten nämlich nie ein — die Adressleiste legt sich dann dauerhaft über die
  Bedienleiste. Ein früherer Versuch, die feste Shell überall zu erzwingen, machte genau deshalb die
  Navigation am iPhone unbenutzbar und wurde komplett zurückgenommen (`10379c7`).

Der Modus wird in `routes/+layout.svelte` erkannt (`navigator.standalone`, `display-mode:
standalone|fullscreen`) und als **Attribut** am `<html>` gesetzt, nicht als Media Query abgefragt.
Grund ist die Testbarkeit: **Playwright kann `display-mode` nicht emulieren** und zeigt auch keine
Browser-Leisten. Über das Attribut lassen sich beide Architekturen im Test ansteuern
(`bedienung-scrollbereich.spec.ts`, 8 Fälle über beide Modi).

> **Die eigentliche Lehre dieser Runde:** Die e2e-Tests waren grün, während die Funktion am Gerät
> kaputt war. Was der Browser an Leisten dazurechnet, sieht der Testlauf nicht. Für iOS-Layoutfragen
> ist ein Messwerkzeug auf dem echten Gerät der schnellere Weg als eine weitere Vermutung.

Drei iOS-Merksätze, die hier je einen halben Tag gekostet haben:

- `min-height: 100vh` schlägt `height: 100%` — und `100vh` ist auf iOS der **große** Viewport,
  größer als der sichtbare Bereich. Die Bedienleiste landete dadurch unter dem Bildschirmrand; der
  Gegenmittel heißt `min-height: 0` am Flex-Kind.
- `overscroll-behavior` allein stoppt das Gummiband nicht. Nur ein `position: fixed` gesetzter `body`
  tut das.
- Ohne ausgeliefertes Manifest **rät iOS den Geltungsbereich** aus dem Pfad der hinzugefügten Seite.
  Wer `/tables` hinzufügt, bekommt beim Wechsel auf `/my-orders` plötzlich Safari. Deshalb liefert
  `vite.config.ts` das Manifest mit ausdrücklichem `scope: '/'` **auch im Dev-Server** aus.

Dazu app-weit `viewport-fit=cover` plus `env(safe-area-inset-*)`, damit an Notch und
Home-Indicator nichts abgeschnitten wird.

### App aktualisieren

Die PWA hält sich **von selbst aktuell** — es gibt keinen Knopf dafür (`appUpdate.ts`).

Nachgefragt wird bei **zurückkehrender Verbindung**, beim **Aufwachen** des Geräts und alle 15
Minuten. Liegt ein neuer Stand bereit, wird er **nicht sofort** übernommen, sondern beim nächsten
Moment, in dem niemand mitten in einer Eingabe ist — erkennbar am gespiegelten Warenkorb
(`prosit-cart-draft-*`). Ein Neustart mitten im Tippen wäre im Zelt schlimmer als ein alter Stand.

Deshalb steht `registerType` auf `'prompt'` statt `'autoUpdate'`: nicht um zu fragen, sondern um den
Zeitpunkt selbst zu bestimmen. `'autoUpdate'` lädt neu, sobald der Stand da ist. Wichtig dabei:
`clientsClaim: true` muss dann **ausdrücklich** in den Workbox-Optionen stehen — `'autoUpdate'`
setzte es still mit, und ohne es ist die App nach dem allerersten Laden noch nicht offlinefähig.

Kommt nach einem Versuch dieselbe **Build-Kennung** zurück, hat der Service Worker den alten Stand
weitergereicht. Dann frischt das Gerät **einmalig** hart auf (Caches leeren, Service Worker
abmelden, neu laden). Einmalig, weil ein Server, der wirklich noch den alten Build ausliefert, sonst
eine Neulade-Schleife auslöst.

Die **Build-Kennung** (Zeitstempel + Kürzel) bleibt im Menü sichtbar — man muss am Gerät ablesen
können, welcher Stand läuft.

### Komplett offline: Zertifikat, Namensauflösung, Uhrzeit

Die PWA braucht HTTPS (Service Worker), und HTTPS hängt an drei Dingen, die im Zelt ohne Internet
nicht von selbst da sind. Fällt eines davon aus, sehen alle Geräte nur „offline" — die Outbox
füllt sich, nichts kommt an, und nichts in der App nennt die eigentliche Ursache.

**1. Das Zertifikat muss am Festtag noch gültig sein.** Let's Encrypt stellt für 90 Tage aus (Tendenz
kürzer, angekündigt sind 45 Tage). Erneuert wird nur, solange der Rechner läuft **und** Internet hat —
ein Festserver, der zwischen zwei Festen im Schrank steht, erneuert nie. Deshalb:

- `GET /health` meldet `zertifikat: { gueltigBis, restTage }` (`apps/server/src/zertifikat.ts`). Der
  Server prüft dafür per TLS-Handshake von außen, genau wie ein Gerät. Prüfadresse:
  `CERT_CHECK_URL` (sonst `WEB_BASE_URL`), optional `CERT_CHECK_CONNECT=host:port`, wenn die Verbindung
  woanders hingehen soll (im HA-Verbund `caddy-a:443` bzw. `caddy-b:443`, schon eingetragen). Ohne
  Prüfadresse gibt es keine Auskunft und keine Warnung.
- Die **Verwaltung** zeigt ab 30 Tagen Restlaufzeit einen Hinweis (`ZertifikatHinweis.svelte`). Bei
  30 Tagen hätte die automatische Erneuerung schon gegriffen; steht der Hinweis da, ist sie
  ausgeblieben.
- **Vor jedem Fest** den Server einige Tage vorher mit Internet laufen lassen oder die Erneuerung von
  Hand anstoßen (`~/.acme.sh/acme.sh --renew -d <domain> --force`), dann in der Verwaltung prüfen,
  dass kein Hinweis mehr steht.
- Erneuert acme.sh, lädt der Hook Caddy mit `caddy reload --force` neu. Ohne `--force` liest Caddy
  die Datei nicht neu ein. Auf Knoten, die vor dieser Änderung eingerichtet wurden,
  `sh infra/ha-cert-setup.sh` einmal erneut ausführen, damit acme.sh den neuen Hook speichert.

**2. Der Name muss im Zelt auflösbar sein.** `prosit.moehome.de` zeigt öffentlich auf eine private
IP. Ohne Internet beantwortet niemand diese Frage, und die Geräte finden den Server nicht. Nötig ist
ein DNS-Eintrag im lokalen Netz, z. B. dnsmasq auf dem Server:

```
# /etc/dnsmasq.d/prosit.conf
address=/prosit.moehome.de/192.168.178.50
```

und im Router dieser Rechner als DNS-Server für das Fest-WLAN (DHCP-Option). Mit Internet schlägt
umgekehrt der **DNS-Rebind-Schutz** mancher Router zu (FritzBox: öffentlicher Name → private IP wird
verworfen): dort unter Heimnetz → Netzwerk → Netzwerkeinstellungen den Namen als Ausnahme eintragen.

**3. Die Uhrzeit muss stimmen.** Ein Gerät mit falscher Uhr hält das Zertifikat für „noch nicht
gültig" oder „abgelaufen". Handys holen sich die Zeit aus dem Mobilfunknetz, ein Raspberry Pi ohne
Pufferbatterie startet aber mit der zuletzt gespeicherten Zeit. Deshalb:

- `setup-station.sh` stellt `systemd-timesyncd` der Kiosk-Geräte auf den Festserver als Zeitquelle um
  (`/etc/systemd/timesyncd.conf.d/prosit.conf`); die Internet-Zeitserver bleiben als Rückfall stehen.
- Auf dem **Server** muss dafür ein Zeitdienst laufen, der auch ohne Internet antwortet — z. B.
  chrony mit

  ```
  # /etc/chrony/conf.d/prosit.conf
  allow 192.168.0.0/16
  local stratum 10
  ```

  und eine Server-Hardware mit echter, gepufferter Uhr (die meisten NUCs; kein Pi ohne RTC-Modul).

**Der Hetzner-Token gehört nicht auf den Festserver.** `ha-cert-setup.sh` legt einen Token mit
Schreibrecht auf die **ganze** Zone ab. Wird der Rechner entwendet, lässt sich damit die ganze Domain
umbiegen. Zwei Auswege:

- `_acme-challenge.<festname>` per CNAME auf eine eigene, kleine Zone delegieren (acme.sh:
  `--challenge-alias`) und nur dafür einen Token ausstellen, oder
- das Zertifikat auf einem Rechner holen, der ohnehin dauerhaft online ist (die Synology pflegt schon
  `*.moehome.de`), und es vor dem Fest nach `HA_CERT_DIR` kopieren. Dann braucht der Festserver gar
  keinen Token und kein Internet für die Erneuerung.

**Für Installationen, die dauerhaft offline bleiben** und nur vereinseigene Geräte nutzen, ist eine
eigene CA die Alternative: `tls internal` mit **derselben** Root auf beiden Knoten (Caddys
`/data/caddy/pki` von A nach B kopieren), die Root auf jedem Kiosk-Gerät installieren. Für private Handys
der Bedienungen taugt das nicht — iOS verlangt dafür ein Profil plus einen Vertrauens-Schalter.

## 15. Wenn etwas ausfällt

| Ausfall | Was passiert | Was zu tun ist |
|---|---|---|
| WLAN weg am Bediengerät | Bestellungen laufen in die Outbox, Zustand „wartend". Speisekarte kommt aus dem Cache, Bestände sind veraltet. | Weiterarbeiten. Der Abgleich läuft von selbst, sobald das Netz wieder da ist. |
| Server weg | Wie oben, für alle Geräte. | Server starten. Nichts geht verloren. |
| Drucker aus | Aufträge bleiben in `print_jobs`, `attempts` steigt, `last_error` steht in der Verwaltung. | Drucker einschalten. Zu alte Aufträge verfallen bewusst. |
| Print-Agent tot | Aufträge bleiben liegen, `last_seen_at` altert sichtbar. | Agent starten. |
| Gerät abgestürzt / App geschlossen | Outbox liegt in IndexedDB und überlebt. „Übertragen" wird zu „Wartend". | App öffnen. |
| Position ausverkauft | Bestellung ist teilweise gebucht, die Position ist „abgelehnt". | In „Meine Bestellungen" stornieren oder Ersatz buchen. |
| Server-**Hardware** ausgefallen (nicht nur der Prozess) | Ohne Redundanz: nichts, bis die Maschine wieder läuft. Mit dem Aktiv/Passiv-Paar (Ebene 10, `infra/docker-compose.ha.yml`): Bestellen läuft über die Outbox durchgehend weiter, Kassieren und frische Zahlen pausieren bis zum Failover. | `sh infra/ha-failover.sh` -- stoppt zuerst nachweislich den alten Knoten, befördert erst danach den Standby. Ausgelöst von Hand, nicht automatisch (zwei Schreiber gleichzeitig wären schlimmer als der Ausfall selbst). |

Die Ausfallliste in `architecture.md` („Ausfallszenarien — Testliste") ist die längere Fassung und
gibt zu jedem Fall an, welcher Test ihn abdeckt.

## 16. Entwicklung und Tests

```bash
# Server
cd apps/server && npx tsc --noEmit
DATABASE_URL=postgres://prosit:prosit@localhost:5432/prosit npx vitest run

# Web
cd apps/web && npm run check && npx vitest run
npx playwright test                    # gegen den Entwicklungsserver
npm run test:e2e:build                 # gegen den Produktionsbau (PWA/Offline)
# Zweiter Stand neben einem laufenden (Server :3001, Web :5184 mit VITE_API_BASE_URL auf :3001):
E2E_API_BASE=http://localhost:3001 E2E_BASE_URL=http://localhost:5184 npx playwright test

# Emulator
cd d:/dev/escpos-emulator && cargo test
```

Fünf Fallstricke, die Zeit kosten, wenn man sie nicht kennt:

1. **Die Server-Tests brauchen die Datenbank für sich.** Läuft der Entwicklungsserver parallel, greifen
   Spooler und Verfallslogik in dieselben Zeilen, und Tests schlagen scheinbar zufällig fehl. Erst den
   API-Server stoppen.

   **Und die Testdateien laufen nacheinander** (`fileParallelism: false`, `apps/server/vitest.config.ts`,
   seit 2026-09-11). Der Server nimmt überall das *jüngste* Event als das aktuelle, und 18 Testdateien
   legen ihr eigenes an — einige verlassen sich darauf, dass es das jüngste ist (Provisionierung,
   Geräte-Zuordnung). Parallel stahl die später gestartete Datei der anderen das „aktuelle Event", und
   wechselnd 1–6 Tests scheiterten mit 403/404, einzeln immer grün. Nacheinander ist der ganze Lauf
   sogar schneller (22 s statt gut 60 s).
2. **Die e2e-Tests teilen sich eine Datenbank.** Wer für einen Versuch Einstellungen ändert (Bon-Layout,
   Tischauswahl-Modus), muss den vorgefundenen Stand wiederherstellen — sonst fallen fremde Tests um.
   Die Bon-Editor-Tests machen das in `beforeEach`/`afterEach` vor.
3. **Testläufe hinterlassen Karteileichen**, und die summieren sich. Specs, die ihre Fixtures nicht
   wieder abräumen, hatten in der Entwicklungsdatenbank bis 2026-08-31 rund 150 `e2e-…`-Produkte,
   über 800 Tische (statt 10) und 4300 Altbestellungen angehäuft. Zwei dauerhaft wackelnde Specs
   (`ausgabe-textbreite`, `nachrueckpause`) liefen genau deshalb unzuverlässig und langsam — die
   Ansichten, die sie prüfen, waren mit Fremdeinträgen überfüllt. Nach dem Neuaufbau laufen beide in
   zusammen 10 Sekunden durch. Vor der Fehlersuche an einem „flackernden" Test lohnt also der Blick,
   wie voll die Tabellen sind. Zurücksetzen mit `npm run seed` in `apps/server` (legt `Dev-Fest` neu
   an) — Achtung, das nimmt auch eingerichtete Drucker und Agent-Kopplungen mit.

   **Für die e2e-Datenbank gibt es seit 2026-12-20 `npm run e2e:frisch`** (`apps/server/db/e2eFrisch.ts`,
   mit `DATABASE_URL` auf `prosit_e2e`, e2e-Server vorher anhalten): Datenbank löschen, neu anlegen,
   migrieren, Seed. Es läuft nur gegen Datenbanken, deren Name auf `_e2e` endet. Anlass: Ein Lasttest vom
   12.12. hatte rund 1.400 offene Bestellungen in `prosit_e2e` hinterlassen, und der Seed war älter als
   die Specs. Acht Ausgabestellen-Specs waren deshalb rot und der ganze Lauf dauerte drei Stunden.
   Seitdem prüft `e2e/globalSetup.ts` vor jedem Lauf, ob Personen „Lasttest NN“ da sind oder Produkte
   des Seeds fehlen, und bricht dann mit diesem Hinweis ab (bewusst übergehen: `PROSIT_E2E_ALTLAST_OK=1`).

   **Offene Positionen räumt die Suite selbst ab, aber nur in einer Datenbank von `e2e:frisch`**
   (Fest „Dev-Fest (e2e)“). Viele Specs lassen Positionen offen, gut 100 je Gesamtlauf, und die
   Ausgabestelle zeigt nur die 200 ältesten (`OPEN_LINES_LIMIT`). Ab dem zweiten Lauf lagen neue
   Testzeilen dahinter und waren unsichtbar; acht Ausgabestellen-Specs fielen um. `globalSetup.ts`
   setzt die übrig gebliebenen deshalb vor jedem Lauf auf „serviert“. Gegen jede andere Datenbank,
   etwa `prosit_dev`, verändert es nichts und bricht ab 100 offenen Positionen nur mit Hinweis ab.

   **Der Müll versteckte dabei einen echten Mangel der Suite.** Mehrere Specs hatten sich bewusst
   Tischnummern außerhalb des Seeds gesucht („um keiner anderen Zahl-Spec ins Gehege zu kommen"),
   diese Tische aber nie angelegt — sie lebten davon, dass ein *anderer* Testlauf sie nebenbei
   erzeugt hatte. Dasselbe bei der Testperson „Heino". Gegen eine frisch aufgebaute Datenbank fielen
   dadurch neun Specs um, und die Meldung lautete „Tisch 7 nicht gefunden" statt „diese Spec baut
   ihren Ausgangszustand nicht selbst auf". **Regel daraus:** Was nur der Test braucht, legt der Test
   an — dafür gibt es `e2e/testDaten.ts` (`stelleTischSicher`, `stellePersonSicher`, idempotent und
   nebenläufig benutzbar). Der Seed bleibt schlank: Demodaten sollen aussehen wie ein Fest, nicht wie
   ein Testaufbau.
4. **Ein frisch geseedetes Event hat andere Schalterstellungen als ein altes.** Seit Migration 0036
   (2026-08-25) stehen Sofortabrechnung, Bestätigen-vor-dem-Kassieren und die Halte-Pause als
   Spalten-Default auf **an**, aber nur für **neu angelegte** Events. Eine lange gewachsene
   Entwicklungsdatenbank von davor hat sie aus — und ein Teil der Suite ist gegen diesen alten Stand
   geschrieben. Nach `npm run seed` scheitert deshalb z. B. `nachrueckpause`: Mit Sofortabrechnung
   geht direkt nach dem Senden der Zahldialog auf und verdeckt die Artikelliste. Der Testlauf meldet
   dann „Klick abgefangen", nicht „Schalter steht anders". **Vor einem Suite-Lauf also die
   Event-Flags auf den erwarteten Stand bringen** — und auf Dauer besser: jede Spec setzt sich die
   Flags, auf die sie sich verlässt, selbst (`beforeEach`/`afterEach`), statt sie vorzufinden.
5. **Playwright sieht die Browser-Leisten nicht.** Alles, was mit dem sichtbaren Bereich am Handy zu
   tun hat (Bedienleiste, feste Kopfzeile, Scrollbereiche), kann im Testlauf grün sein und am Gerät
   trotzdem kaputt. Siehe Abschnitt 14, „Startbildschirm-Modus".

Der Produktionsbau schreibt nach `build/`, der e2e-Bau nach `build-e2e/` — sonst schießt ein Testlauf
den laufenden Server ab.

### Neue Texte

Jeder sichtbare Text der App läuft über das Wörterbuch, nie direkt ins Markup:

1. Den deutschen Text in `apps/web/src/lib/i18n/de.ts` eintragen — flacher Schlüssel nach Bereich
   (`station.…`, `sicherung.…`), ein Text mit Platzhaltern als Funktion.
2. Denselben Schlüssel in `en.ts`. Fehlt er dort, scheitert `npm run check`. Begriffe nach dem Glossar
   oben in der Datei.
3. Im Markup `{t('bereich.name')}` — auch für `title`, `aria-label` und `placeholder`. Beträge über
   `betrag()`/`eingabeBetrag()`, Uhrzeiten über `uhrzeit()`, Tischnamen aus der Datenbank über
   `tischName()`.

Meldungen des Servers, die die App anzeigt, gehören nach `apps/server/src/i18n/meldungen.ts` (dasselbe
Prinzip, `meldung(request, …)` bzw. `UebersetzbarerFehler`), feste Bon-Texte nach
`apps/server/src/printing/bonTexte.ts`.

Unit- und e2e-Tests laufen als **deutsches Gerät** (`src/test-setup.ts`, `locale` in
`playwright.config.ts`) und suchen deshalb deutsche Texte — jsdom und Playwright melden sich von Haus
aus als `en-US`. Englisch prüft `e2e/zweisprachigkeit.spec.ts`.
