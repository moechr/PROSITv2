# Architektur: Bestell-PWA ohne Datenverlust

> Living-Doc-Version der ursprünglichen Architekturskizze. Grundidee: Jede Bestellung wird lokal auf dem Gerät festgeschrieben, bevor sie das Netz überhaupt sieht. Der Server bestätigt, das Gerät räumt erst danach auf. Dazwischen darf das WLAN tun, was es will.

**Im Scope:** Bestellung, Küchen-/Thekenanzeige, Druck, Robustheit.
**Nicht im Scope:** siehe [Bewusst weggelassen](#bewusst-weggelassen).

## Inhalt

- [Leitprinzip](#leitprinzip)
- [Systemüberblick](#systemüberblick)
- [Ebene 1 · Client](#ebene-1--client-die-outbox)
- [Ebene 2 · Übertragung](#ebene-2--synchronisations-ebene)
- [Ebene 3 · Server](#ebene-3--server-ebene)
- [Ebene 4 · Echtzeit](#ebene-4--echtzeit-ebene-server-sent-events-statt-polling)
- [Ebene 5 · Datenhaltung](#ebene-5--datenhaltung)
- [Ebene 6 · Produktmodell](#ebene-6--produktmodell-komponenten-steuern-verfügbarkeit)
- [Ebene 7 · Ausgabestellen](#ebene-7--ausgabestellen)
- [Ebene 8 · Druck](#ebene-8--druck-lokal-an-der-station)
- [Ebene 9 · Infrastruktur](#ebene-9--infrastruktur--deployment)
- [Ebene 10 · Redundanz](#ebene-10--redundanz)
- [Ebene 11 · Vorab-Einrichtung](#ebene-11--vorab-einrichtung)
- [Ebene 12 · Deployment](#ebene-12--deployment)
- [Abgleich mit Bassist](#abgleich-mit-einem-realen-system-minlux-bassist)
- [Ausfallszenarien](#ausfallszenarien--testliste)
- [Tech-Stack](#tech-stack)
- [Bewusst weggelassen](#bewusst-weggelassen)

---

## Leitprinzip

Das alte System (OrderSprinter) vertraut darauf, dass eine Bestellung *in dem Moment* ankommt, in dem "Senden" gedrückt wird. Genau das ist die Annahme, die auf einem Vereinsfest regelmäßig nicht stimmt — Ursache: `neworders` lebt nur im JS-Speicher (`webapp/waiter.html`), kein `localStorage`/`IndexedDB`, synchroner AJAX ohne Retry (`webapp/utilities.js`), keine Idempotenz beim Anlegen (`webapp/php/queuecontent.php`).

Die neue Architektur kehrt die Reihenfolge um:

1. Bestellung wird **zuerst lokal persistiert** (nicht nur im RAM) — noch bevor ein Netzwerk-Request überhaupt versucht wird.
2. Übertragung bekommt eine **eindeutige, clientseitig erzeugte ID** — Wiederholung ist damit ungefährlich, nie eine Vermutung.
3. Erst eine **Server-Bestätigung mit derselben ID** löscht den lokalen Eintrag.

## Systemüberblick

Ein lokaler Server im Festzelt-Netz, mehrere Kellner-Geräte als installierte PWA, pro Ausgabestelle eine Stations-Anzeige als weiterer Client derselben App. Kein Internet notwendig, kein zentraler Druck-Server.

```mermaid
flowchart LR
  subgraph Zelt["Festzelt-WLAN (lokal, kein Internet nötig)"]
    K1["Kellner-PWA"]
    K2["Kellner-PWA"]
    subgraph Station["Ausgabestelle, z.B. Theke"]
      KU["Stations-Display (PWA)"]
      ESC["Lokaler ESC/POS-Helfer (localhost)"]
      KU --> ESC
      ESC --> BON["Bondrucker"]
    end
  end
  K1 <-->|"HTTPS API + SSE"| SRV
  K2 <-->|"HTTPS API + SSE"| SRV
  KU <-->|"HTTPS API + SSE"| SRV
  SRV["Lokaler Server<br/>API · Realtime · Outbox-Bestätigung"]
  SRV --> DB[("Datenbank")]
```

## Ebene 1 · Client: die Outbox

Service Worker cacht die App-Shell (App startet auch bei totem Netz). **Outbox in IndexedDB**: kleine lokale Tabelle offener Bestellungen mit klarem Zustand pro Eintrag.

**Bekannte Lücke — Kaltstart offline:** Service Worker (und damit App-Shell-Cache) funktionieren über plain-HTTP-auf-LAN gar nicht (Ebene 9, "secure context"-Stolperfalle) — der oben versprochene Offline-Start ist auf der echten Zieldeployment-Art ohne HTTPS also weiterhin nicht voll eingelöst. **Interimslösung umgesetzt:** `catalog.svelte.ts` legt den zuletzt erfolgreich geladenen Katalog (Produkte/Sitzplan/Stationen) in `localStorage` ab und zeigt ihn als veralteten, aber nutzbaren Fallback (`catalog.stale`), sobald ein Kaltstart-Fetch fehlschlägt — Sitzplan/Speisekarte bleiben so nutzbar statt komplett leer, mit sichtbarem Hinweis über `ConnectionBanner.svelte`. Retry läuft im Hintergrund weiter (gleiches Backoff-Muster wie sonst), sobald ein frischer Ladevorgang gelingt, verschwindet der Hinweis wieder. Der volle Offline-Kaltstart (App-Shell selbst, nicht nur die Daten) bleibt an HTTPS hängen.

**Offline-Kaltstart gelöst (2026-07-31).** Der Weg dahin brauchte mehrere Fixes übereinander, nicht nur den Produktionsbuild:
- `vite-plugin-pwa`s Auto-Injection setzt Vites `index.html`-Transform voraus, die SvelteKit nicht benutzt (eigenes SSR-Templating über `app.html`) — ersetzt durch `@vite-pwa/sveltekit` (`SvelteKitPWA` statt `VitePWA` in `vite.config.ts`).
- Diese App rendert bewusst **ohne SSR** (`routes/+layout.ts`: `export const ssr = false`) — `<svelte:head>` landet dadurch nie im ersten Response, egal welches PWA-Paket. Das Manifest-Link-Tag steht deshalb **statisch** in `src/app.html` (stabiler, nicht gehashter Dateiname), nicht dynamisch injiziert. Die Service-Worker-*Registrierung* selbst (`import('virtual:pwa-register')` in `+layout.svelte`s `onMount`) ist reiner Client-Code und war von `ssr=false` nie betroffen.
- `adapter-auto` erkannte keine Zielplattform und lieferte deshalb nur einen reinen Client-Fallback ohne echtes SSR — umgestellt auf `@sveltejs/adapter-node` (ohnehin die längst vorgesehene Ebene-12-Entscheidung, hier vorgezogen): `npm run build` erzeugt jetzt `build/index.js`, gestartet über `npm run start` (`PORT=5183` in `apps/web/.env`), Caddy zeigt unverändert auf denselben Port.
- Workbox setzt standardmäßig einen eigenen `navigateFallback: '/'`, der eine `NavigationRoute` auf einen *precachten* Eintrag für `/` bindet — den es hier nie gibt (kein statisches HTML, s.o.). Diese kaputte Route fing trotzdem jede Navigation zuerst ab (Workbox löst konkurrierende Routen nach Registrierungsreihenfolge auf) und ließ die eigentlich gewünschte `runtimeCaching`-Regel (`NetworkFirst` für `request.mode === 'navigate'`, cacht die Shell beim ersten Online-Besuch) nie zum Zug kommen. Explizit `navigateFallback: undefined` im `workbox`-Objekt gesetzt, um `@vite-pwa/sveltekit`s Default-Injection zu unterdrücken.
- Vollständig verifiziert per Playwright-Skript direkt gegen `https://prosit.moehome.de`: zwei Online-Besuche (erst der zweite lässt den bereits aktiven Service Worker die Navigation tatsächlich abfangen und cachen — der allererste Seitenaufruf ist nie SW-kontrolliert), danach `context.setOffline(true)` + Reload liefert HTTP 200 mit korrekt gerenderter Login-Ansicht. Genau das ursprünglich gemeldete Szenario (App zum Homescreen hinzugefügt, WLAN getrennt, App neu geöffnet) funktioniert jetzt.

```mermaid
stateDiagram-v2
  [*] --> Entwurf
  Entwurf --> Wartend: "Senden" gedrückt, sofort in IndexedDB geschrieben
  Wartend --> Uebertragen: Request raus
  Uebertragen --> Bestaetigt: Server-ACK: Position gebucht
  Uebertragen --> Abgelehnt: Server-ACK: nicht mehr vorrätig
  Uebertragen --> Wartend: Timeout / Netzfehler -> Backoff, dann erneut
  Bestaetigt --> [*]: aus Outbox entfernt
  Abgelehnt --> [*]: Kellner bestätigt, Position entfernt - kein Retry
  Wartend --> Uebertragen: "online"-Event, App-Resume, Timer-Fallback
```

Zwei völlig verschiedene Fehlerarten, zwei verschiedene Zustände: `Wartend` ist ein *Netzproblem* und wird automatisch erneut versucht. `Abgelehnt` ist eine *Entscheidung des Servers* (ausverkauft) und wird nie automatisch wiederholt — sonst würde Retry-Logik genau die Race Condition erzeugen, die sie eigentlich verhindern soll.

**Sichtbar für den Kellner:** Jede Position zeigt ihren Zustand als Chip statt eines blockierenden Alerts (`bestätigt` / `wird gesendet` / `Fehler – erneuter Versuch` / `gerade ausverkauft`).

**Teil-Ablehnung:** Kommt eine Bestellung mit gemischtem Ergebnis zurück (`gebucht` für einen Teil, `ausverkauft` für den Rest — typisch nach einer offline entstandenen Bestellung), muss nur die ausverkaufte Position bestätigt werden, nicht die ganze Bestellung storniert. `outbox.dismissLine(orderId, lineId)` entfernt genau eine Position; bleiben keine ausverkauften Positionen mehr übrig, verschwindet die Bestellung automatisch ganz (die gebuchten Positionen brauchen keine Bestätigung — serverseitig längst gebucht, wie bei jeder vollständig bestätigten Bestellung).

**Warenkorb bewusst klein halten:** Menge, Name, Preis, Summe — kein Rabatt-/Kombi-/Splitting-Logik. Weniger kann der Kellner unter Zeitdruck falsch bedienen.

**Warenkorb-Bearbeitung überarbeitet (2026-08-03).**
- **Bearbeiten-Affordanz verdeutlicht:** vorher ein Stift-Icon versteckt im Fließtext der ganzen (unauffälligen) Zeile als Tap-Ziel. Jetzt: die Zeile selbst zeigt nur noch Information (Name, Menge, Sonderwunsch, Preis), zwei eigene gleich große Buttons (Bearbeiten/Entfernen) sitzen mit klarem Abstand daneben — man kann sich beim Tippen nicht verdrücken.
- **Mengenkorrektur neu gelöst statt nur den Label-Bug gefixt:** ursprünglich zwei gleichwertig aussehende Buttons ("Für 1 übernehmen"/"Für alle n übernehmen"), deren Bedeutung sich je nach Absicht verschob und deren Beschriftung zudem die *ursprüngliche* statt der aktuellen Stepper-Menge zeigte. Jetzt ein einziger Bestätigen-Button, der standardmäßig auf die ganze Zeile wirkt (deckt Mengenkorrektur, den häufigsten Fall, direkt ab). Nur eine explizite Checkbox ("Nur eine Einheit mit diesen Angaben abspalten") aktiviert das Abspalten einer einzelnen Einheit mit abweichendem Sonderwunsch/Preis — die Checkbox erscheint erst ab Stepper-Wert > 1 (nicht ab der *ursprünglichen* Menge > 1), damit sich auch "mit + von 1 auf 2 erhöhen und dabei eine der beiden abweichend belegen" in einem Schritt kombinieren lässt. `cart.ts`s `applyLineChanges` mit scope 'one' interpretiert `qty` seitdem als **gewünschte Gesamtmenge der Zeile** (davon 1 Einheit mit den neuen Angaben, der Rest behält die bisherigen), nicht mehr als "wie viele werden abgespalten" — eine bewusste Contract-Änderung, alle Aufrufer sind dieselbe eine Stelle (`LineEditor.svelte`).
- **Schließen-Button ergänzt:** vorher gab es keinen Weg, den Editor bei versehentlichem Öffnen ohne Nebenwirkung (Entfernen oder Übernehmen) zu verlassen. Kleiner "× Abbrechen"-Button oben rechts im Sheet.
- **Sortierung im Warenkorb:** nach Kategorie gruppiert (dieselbe Reihenfolge wie die Kategorie-Reiter der Essensauswahl, nicht alphabetisch nach Kategorienamen), innerhalb einer Kategorie alphabetisch nach Produktname — reine Anzeigesortierung, ändert nichts an Sende-/Summenlogik.

**Gedächtnis für Sonderwünsche gebaut (2026-08-03), hands-on gemeldet (2026-08-03):** Das Sonderwunsch-Feld (`LineEditor`/`ServerLineEditor`) merkt sich frühere Eingaben und macht sie als Chips unter dem Textfeld schnell wieder auswählbar (Tap füllt das Feld), statt jedes Mal neu tippen zu müssen. Die drei offenen Design-Fragen sind entschieden: **global über alle Produkte** (nicht pro Produkt — viele Sonderwünsche wie "ohne Zwiebeln"/"extra scharf" sind produktübergreifend wiederkehrend, eine pro-Produkt-Liste wäre bei der kleinen Merkliste unnötig komplex), die **letzten 5** (`MAX_ENTRIES` in `noteMemory.svelte.ts`), als **Chips** statt Autovervollständigung (auf einen Blick sichtbar, kein Tippen nötig, passt zum sonstigen Touch-first-Stil der App). Neuester Eintrag zuerst, ein erneut verwendeter Eintrag wandert nach vorn statt zu duplizieren. `localStorage`-Persistenz (`$lib/noteMemory.svelte.ts`, Klasse `NoteMemory`, gleiches Muster wie `theme.svelte.ts`/Warenkorb-Entwurf), 8 Unit-Tests.

**Backlog, hands-on gemeldet (2026-07-30) — Restmengen-Abfrage für die Bedienung:** Der Kellner soll nachschauen können, wie viel von einem Produkt noch auf Lager ist (z. B. bevor er einem Gast eine knappe Portion anbietet). Aktuell zeigt die Produktliste nur `isLowStock` als Warnschwelle, keinen direkten Abruf der exakten Zahl. Noch nicht gebaut, keine Details zur gewünschten Darstellung (eigener Dialog? Zahl direkt in der Produktliste?) geklärt.

**`LineEditor`-Mengenkorrektur neu gelöst (2026-08-03).** Ursprünglich zwei gleichwertig aussehende Buttons ("Für 1 übernehmen" / "Für alle n übernehmen"), deren Bedeutung sich je nach Absicht verschob — die Beschriftung "Für alle {line.qty}" zeigte zudem die *ursprüngliche* Menge statt des aktuellen Stepper-Werts, lief bei einer Mengenkorrektur also sichtbar auseinander. Nutzer bewertete das als grundsätzliche Konzeptfrage, nicht nur als Anzeigefehler. Gelöst durch ein einfacheres Modell statt eines Label-Fixes: ein einziger Bestätigen-Button, der standardmäßig auf die **ganze Zeile** wirkt (deckt den häufigsten Fall — Mengenkorrektur — direkt und eindeutig ab, kein Rätselraten mehr, welcher Button dafür der richtige ist). Nur wer explizit eine Checkbox ("Nur eine Einheit mit diesen Angaben abspalten") ankreuzt, spaltet stattdessen genau eine Einheit ab (z. B. eine Portion ohne Zwiebeln) — der Stepper wird für diesen Fall durch einen erklärenden Hinweistext ersetzt, da die Menge dann irrelevant ist (immer genau 1).

**Bearbeiten-Affordanz im Warenkorb verdeutlicht (2026-08-03, Nutzerfeedback).** Vorher: ein Stift-Icon versteckt im Fließtext der (ansonsten unauffälligen) ganzen Zeile als Tap-Ziel. Jetzt: zwei eigene, gleich große Buttons (Stift/Mülltonne) nebeneinander mit klarem Abstand, damit man sich beim Antippen nicht verdrückt — die Zeile selbst zeigt nur noch reine Information (Name, Menge, Sonderwunsch, Preis), ist nicht mehr selbst ein Tap-Ziel.

**Zahldialog, umgesetzt und nach Bassist-Vorbild überarbeitet (2026-07-30):** "als bezahlt markieren", nicht Kasse — weiterhin kein Kassenbuch, keine Zahlungsarten-Matrix. Der erste Wurf ("Summe, ein Bestätigen-Button, kein Splitting") erwies sich beim Hands-on-Test als zu starr; nach Durchsicht des Bassist-Manuals (Kapitel 3.2, S.20-25) auf **Tempo für die Bedienung** überarbeitet:

- **Teilbeträge möglich:** Positionen einzeln antippen wählt Mengen aus, für getrennt zahlende Gäste am selben Tisch. Standard ist bewusst **nichts vorausgewählt** — ein vorausgefüllter Betrag hätte auch fremde, längst liegengebliebene Positionen mitgezählt und wäre ein unerklärter Eurobetrag über dem Bestätigen-Button gewesen. Ein Tap auf die Summenzeile wählt stattdessen auf einmal alles aus (bzw. wieder ab) — der häufigste Fall (ganze Rechnung) bleibt trotzdem nur zwei Taps.
- **Deutliche Auswahl-Kennzeichnung (2026-08-03, Nutzerfeedback):** eine Position antippen erhöht ihre Menge (kein zyklisches Durchschalten mehr, das erwies sich als unklar), ein eigener "−"-Button daneben verringert sie wieder — zwei getrennte, eindeutige Tap-Ziele statt eines einzigen mehrdeutigen. Ausgewählte Zeilen bekommen einen dicken Akzentrahmen, ein Häkchen-Icon und eine hervorgehobene Preisfarbe; der Preis selbst ist immer sichtbar (auch unausgewählt zeigt die Zeile ihren vollen Wert), nicht erst 0,00 € bis man tippt.
- **Gleiche Artikel zusammengefasst (2026-08-03, Nutzerfeedback: "hat ja nichts mit der Bestellung zu tun"):** zwei getrennte Bestellungen desselben Produkts (zwei echte `order_lines`) erscheinen im Zahldialog als eine Zeile mit addierter Menge. Auswahl bleibt weiterhin pro `lineId` gespeichert (die API braucht das so), eine Gruppe antippen befüllt die zugrunde liegenden Zeilen der Reihe nach (FIFO beim Erhöhen, umgekehrte Reihenfolge beim Verringern).
- **Rückgeld statt automatisch Trinkgeld (2026-08-03, Nutzerkorrektur):** ein "Erhalten"-Feld (Betrag, den der Gast gibt) — die Differenz zum ausgewählten Betrag ist **in erster Linie Rückgeld**, das an den Gast zurückgeht, nicht automatisch gebuchtes Trinkgeld (frühere Version bucht das fälschlich immer als Trinkgeld). Nur wenn die Bedienung explizit ankreuzt ("Gast lässt das Rückgeld als Trinkgeld da"), wird daraus tatsächlich gebuchtes Trinkgeld. Schnellvorschläge zeigen echte Scheinwerte (5/10/20/50/100/200/500 €, klein als farbige Schein-Grafiken dargestellt, nicht nur Zahlen) — eine erste Version rundete rechnerisch auf den nächsten 1/5/10er auf und erzeugte unrealistische Vorschläge wie "195 €", die kein Gast je in der Hand hätte (nach Rückgriff auf das Bassist-Manual, das dafür eine eigene Barzahlungs-Ansicht mit echten Schein-Buttons hat, S.23 — hier bewusst in dasselbe "Erhalten"-Feld integriert statt eines separaten Kassenmodus). Eingabefeld und Scheinauswahl teilen sich eine Zeile (Platzgrund).
- **Layoutstabilität (2026-08-03, Nutzerfeedback):** Summe/Erhalten-Eingabe/Bestätigen-Button bleiben beim Scrollen durch eine lange Positionsliste immer sichtbar (nur die Liste selbst scrollt, in einem eigenen `.scroll-area`-Container). Der Rückgeld-/Trinkgeld-Bereich hat eine feste Mindesthöhe, auch wenn er leer ist — sonst sprang der Bestätigen-Button beim Tippen im Erhalten-Feld ständig auf/ab, sobald der Rückgeldbereich erschien/verschwand.
- **Scroll-Schatten, app-weit (2026-08-03, Nutzerfeedback):** "sollte deutlich gemacht werden, dass gescrollt werden kann, wenn wg. vieler produkte nötig" — bei vielen Positionen im Zahldialog war nicht offensichtlich, dass die Liste überhaupt scrollbar ist. Gelöst mit einem wiederverwendbaren, reinen CSS-Utility (`.scroll-shadows`, `tokens.css`) statt eines Scroll-Event-Listeners: zwei deckende Verlaufsflächen scrollen mit dem Inhalt (`background-attachment: local`) und überdecken zwei ortsfeste Schatten-Verläufe (`background-attachment: scroll`) — der Schatten verschwindet dadurch von selbst genau an dem Rand, an dem tatsächlich Schluss ist, ohne dass eine Scroll-Position berechnet werden muss. Bewusst auf **jede** scrollbare Fläche der App angewendet, nicht nur den Zahldialog ("dies soll für sämtliche scroll aktionen gelten"): `PaymentDialog`s Positionsliste, die Warenkorb-Schublade, sowie `LineEditor`/`ServerLineEditor`/`SettingsSheet`. Eigene `background`-Deklarationen an denselben Elementen mussten entfernt werden (Svelte scoped die Komponenten-CSS implizit spezifischer als die globale Utility-Klasse, hätte den Verlauf sonst überschrieben) — die Utility bringt ihren eigenen Basis-Hintergrund (`--scroll-shadow-bg`, Standard `--color-surface`) gleich mit.
- **Direktzugriff aus dem Sitzplan:** ein Tisch mit offenem Betrag zeigt ein reines Symbol (kein Betragstext mehr, s. u.) direkt in der Tischliste (`(bedienung)/tables/+page.svelte`); ein Tap springt über `?pay=1` direkt in den Zahldialog, ohne den Umweg über Tisch öffnen → Status öffnen → Bezahlen. Der Aufruf-Button aus der Statusansicht heißt "Bezahldialog öffnen" (vorher nur "Bezahlen", auf Nutzerwunsch präzisiert).
- Der Seitenscroll dahinter ist gesperrt, solange der Dialog (oder ein anderes Sheet: `LineEditor`, `ServerLineEditor`, `SettingsSheet`) offen ist (`$lib/scrollLock.ts`, ein wiederverwendbarer Svelte-Action mit Referenzzählung) — vorher ließ sich die Kopfzeile mit dem Status-Umschalter dahinter wegscrollen, obwohl der Dialog "im Vordergrund" sein sollte.

Schema-seitig reicht `order_lines.paid_at` dafür nicht mehr — Migration `0006_payments.sql` ergänzt `order_lines.paid_qty` (eine Zeile kann jetzt in mehreren Vorgängen bezahlt werden, offen ist sie solange `paid_qty < qty`) sowie `payments`/`payment_lines` (ein Kassiervorgang kann mehrere Positionen/Teilmengen abdecken, Trinkgeld hängt am Vorgang, nicht an einer Zeile — Grundlage für einen künftigen CSV-Export, Ebene 3). `apps/server/src/orders/payTable.ts`: `getTableBill` liefert pro Zeile die noch offene Menge (`openQty`), `payTableLines` sperrt jede ausgewählte Zeile einzeln (`for update of ol`) und prüft die angeforderte Menge gegen die tatsächlich offene, bevor irgendetwas geschrieben wird, `getTableOverview` bündelt offenen Betrag **und** Anzahl noch aktiver Positionen je Tisch in einer Abfrage für die Tischlisten-Übersicht (Betrags-Symbol + Bearbeitungs-Badge, siehe unten). Manuell aus der Bestellstatus-Ansicht heraus geöffnet (`PaymentDialog.svelte`, Button in `tables/[id]/+page.svelte`s `status-view`) oder automatisch bei Sofortabrechnung, siehe unten.

**Zwei Abrechnungsmodi, beide umgesetzt (2026-07-30):** Standard ist ein laufender Tab pro Tisch (`billing_mode = 'tab'`) — bezahlt wird am Ende, der Zahldialog wird manuell aus der Bestellstatus-Ansicht heraus geöffnet. Optional lässt sich ein Tisch auf **Sofortabrechnung** stellen (`billing_mode = 'sofort'`, Flag am Tisch, vergleichbar einem Bassist-Muster): Direkt nach dem Absenden einer Bestellung poppt derselbe Zahldialog automatisch auf, bevor die Bedienung zum nächsten Tisch/Stand weiterzieht — passend für Stehbereiche/Verkaufsstände ohne feste Tischzuordnung. Beide Modi teilen sich einen Zahldialog (`PaymentDialog.svelte`), unterscheiden sich nur im *Zeitpunkt*, zu dem er erscheint (`tables/[id]/+page.svelte`s `sendOrder()` prüft `table.billingMode === 'sofort'`). Der Umschalter selbst lebt bewusst direkt in der Tischansicht (Statuspanel) statt in einem separaten Admin-UI — es gibt für Ebene 11 noch keins, und "Tisch/Stand auf Sofortabrechnung umstellen" ist eine Aktion, die die Bedienung selbst vor Ort treffen soll, kein Vorab-Konfigurationsschritt. Route: `PATCH /tables/:tableId/billing-mode`. Da dieser Umschalter im Statuspanel sitzt, musste die bisherige Sichtbarkeitsbedingung des "Status öffnen"-Buttons (nur wenn der Tisch schon Bestellungen hat) fallen — sonst wäre Sofortabrechnung für einen brandneuen Tisch/Stand gar nicht erreichbar gewesen, bevor die erste Bestellung existiert. Der Button ist jetzt immer sichtbar; `TableOrderStatus` zeigt für einen leeren Tisch ohnehin schon seine bestehende Leermeldung.

**Korrektur (2026-08-03), noch nicht umgesetzt:** Der Umschalter direkt in der Tischansicht ist als Übergangslösung gedacht, kein Dauerzustand — perspektivisch soll der Abrechnungsmodus eines Tisches nicht mehr einzeln von der Bedienung vor Ort gesetzt werden, sondern zentral über die Einstellungen im Rahmen der Konfiguration der Abläufe (Ebene 11, Vorab-Einrichtung) festgelegt werden. Solange es diese zentrale Konfiguration noch nicht gibt, bleibt der Tisch-Umschalter als einzig verfügbarer Weg bestehen.

Der Zahldialog selbst muss bei Sofortabrechnung nicht auf die Server-Bestätigung der gerade gesendeten Position warten (Ebene 1: Outbox ist bewusst nicht-blockierend) — er öffnet sofort und abonniert während er offen ist dasselbe `"orders"`-SSE-Event wie der Rest der App, aktualisiert die angezeigte Summe also automatisch, sobald die Position tatsächlich gebucht ist (in der Praxis binnen Sekundenbruchteilen).

**Tischauswahl per Nummer statt Scrollen:** Nummernfeld mit numerischer Tastatur neben der Raum-/Tischliste. Voraussetzung: Tischnummern sind **eventweit eindeutig**, nicht nur pro Raum (Festlegung beim Anlegen des Sitzplans, Ebene 11). Namentliche Tische (z.B. "Stammtisch") bleiben über die normale Liste erreichbar.

**Status-Icons in der Tischübersicht umgesetzt (2026-08-02):** Zwei unabhängige Auf-einen-Blick-Indikatoren pro Tischzeile, ein Server-Call (`GET /tables/overview`, `getTableOverview`) statt zwei — offener Betrag und Bearbeitungsstand hängen nicht zusammen (eine Sofortabrechnung kann z. B. schon bezahlt, aber noch nicht fertig sein):
- **Bearbeitungs-Badge** (Uhr-Symbol + Zahl, Warnfarbe): Anzahl Positionen mit Status `offen`/`in_arbeit`, unabhängig vom Bezahlstatus.
- **Bezahlen-Symbol**: ursprünglich ein breiter grüner Block mit dem vollen Eurobetrag (siehe Direktzugriff oben) — Nutzerfeedback: "die Anordnung der offenen Beträge ist hässlich, hier würde es reichen, ein Symbol anzuzeigen" — auf ein reines Icon reduziert (genauer Betrag steht noch im `title`/`aria-label`, nicht mehr sichtbar in der Liste; die volle Summe zeigt ohnehin erst der Zahldialog selbst nach dem Tap).

Beide Badges leben direkt im `.table-main`-Button (Klartext-Label + Badge als Geschwister-Span, nicht verschachtelt) bzw. als eigener `.pay-chip`-Button daneben (zwei unabhängige Tap-Ziele, kein verschachtelter Button). E2e-Falle dabei gefunden: eine lockere Textsuche nach z. B. "Tisch 2" kann fälschlich auch "Stammtisch" + einer Badge-Zahl "2" treffen, weil der aggregierte Button-Text dann "Stammtisch 2" lautet und die Teilzeichenkette "tisch 2" enthält — Tests müssen deshalb über die `.label`-Span mit ankerndem Regex suchen, nie über den ganzen Zeilentext.

**Eigene, tischübergreifende Übersicht für den Kellner:** alle eigenen offenen Positionen über alle Tische hinweg, sortiert nach Wartezeit, Umschalter "nur meine" / "alle". Priorisieren (rückt an der Station vor) und Stornieren möglich — ein Storno verschwindet an der Station nie kommentarlos, sondern bleibt sichtbar mit `storniert`-Markierung.

**"Meine Bestellungen" nach Handlungsbedarf unterteilt:** zwei Bereiche — "braucht Handlung" (alles außer vollständig `Bestaetigt`: noch nicht raus, oder mit einer ausverkauften Position) oben, "Gerade bestätigt" (rein informativ, verschwindet ohnehin ~2s von selbst) darunter, nur falls gerade etwas dabei ist. Leerer Zustand zeigt **"✓ Alles gesendet"** statt einer nichtssagenden Leermeldung, mit explizitem Hinweis, falls die Verbindung gerade unterbrochen ist (dann ist "leer" nicht sicher aktuell).

**Backlog, noch nicht entschieden — echter Bestellverlauf:** Die Outbox bleibt bewusst nur für *ausstehende* Sync-Zustände zuständig, kein dauerhafter Verlauf (überlebt weder App-Neustart noch ein zweites Gerät). Ob "Meine Bestellungen" zusätzlich beim Server nach den letzten eigenen Bestellungen fragen soll (gefiltert auf den Namen, wie beim "nur meine"-Umschalter der Tischansicht) — architektonisch sauberer für einen echten Verlauf — ist offen, noch nicht gebaut.

**Bestellstatus pro Tisch einsehbar:** Fragt ein Gast "wo bleibt meine Bestellung?", muss die Bedienung ohne Umweg über die Küche antworten können. Am Tisch selbst gibt es daher neben "Bestellen" einen Umschalter "Status": Liste aller Bestellungen dieses Tisches mit Status je Position (`in der Warteschlange` / `wird zubereitet` / `fertig – bitte abholen` / `serviert`) und laufender Wartezeit, plus Umschalter "nur meine" / "alle" (welche Bedienung was bestellt hat, steht bei jeder Bestellung dabei). Auflösung ist bewusst pro Position, nicht pro Bestellung — Bier steht nach zwei Minuten, das Schnitzel erst nach zwanzig, und genau das will die Bedienung dem Gast sagen können.

**Status-Filter in dieser Ansicht, gebaut (2026-08-05):** zusätzlich zum bestehenden "nur meine"/"alle"-Umschalter ein zweiter Filter (Jeder Status / In Arbeit / Fertig) — Entscheidung zwischen Gruppierung und reinem Ausblenden fiel auf **Ausblenden**: filtert Zeilen, nicht ganze Bestellungen (eine Bestellung mit gemischtem Status bleibt mit ihren passenden Zeilen sichtbar), "In Arbeit" bündelt offen+in_arbeit, "Fertig" bündelt fertig+serviert+storniert — dieselbe Zweiteilung, die `editHint()`/`.line.done` an dieser Stelle ohnehin schon für "bearbeitbar vs. abgeschlossen" verwenden.

**Korrektur, hands-on bestätigt (2026-07-30) — kein "serviert"-Quittierschritt durch die Bedienung:** Ursprünglich gab es hier einen "serviert"-Button, den die Bedienung nach Abholung antippen sollte. Beim realen Vereinsfest-Workflow läuft die Auslieferung aber über einen **Zuträger ohne eigenes Gerät** — die Bedienung sieht die fertige Position nie noch einmal, es gibt also niemanden, der diesen Schritt quittieren könnte. Button entfernt (`TableOrderStatus.svelte`); `fertig` gilt seitdem app-seitig als Endzustand — Badges/Zähler ("noch offen") und die Done-Optik zählen `fertig` jetzt mit, statt endlos auf ein nie eintretendes `serviert` zu warten. Der `serviert`-Status selbst (Schema, Typen, Zeitleiste, `AlreadyServedError`-Guard beim Stornieren) bleibt im Code bestehen, nur ungenutzt — **Backlog, niedrige Priorität:** könnte als Vereins-/Stations-Konfiguration wieder aktivierbar gemacht werden, für andere Betriebsmodi, wo die Bedienung tatsächlich selbst serviert.

**Drei Verbesserungen an dieser Ansicht umgesetzt:**
- **Sortierung — jetzt neueste zuerst (2026-08-03), hands-on bestätigt (2026-07-30):** Bestellungen standen ursprünglich nach Dringlichkeit sortiert (unerledigt vor abgeschlossen, `compareOrdersByUrgency`). Nutzer empfand das als "wirr" (Bestellungen sprangen abhängig vom Stationsstatus in der Liste umher). Ersetzt durch `compareOrdersByNewest` in `orderStatus.ts`: **die zuletzt aufgegebene Bestellung steht ganz oben, dann chronologisch absteigend weiter**, kein Umschalter. Positionen *innerhalb* einer Bestellung bleiben weiterhin dringlichkeitssortiert (`compareByUrgency`, unverändert) — das ist eine andere Frage ("was zuerst erledigen") als "wo steht die Bestellung in der Liste".
- **Statustext überarbeitet:** `"in der Warteschlange"` (uneindeutig — wovon/wo?) heißt jetzt `"wartet auf Bearbeitung"`.
- **Zeiten auf Abruf:** Tap auf eine Position zeigt eine Zeitleiste (bestellt/gestartet/fertig/serviert/storniert, jeweils mit Uhrzeit) — für "wo bleibt mein Essen, ich warte doch schon ewig". Die Zeitstempel kamen serverseitig ohnehin schon mit (`order_lines`-Audit-Trail, Ebene 3), es fehlte nur die Anzeige.

**Änderungsfenster nach dem Absenden — Stornieren statt Live-Bearbeiten:** Eine abgeschickte Bestellung lässt sich nicht nachträglich in-place ändern (falscher Preis, falsche Menge), sondern nur stornieren — dieselbe einfache Aktion deckt sowohl "Kellner korrigiert einen Tippfehler" als auch "Gast hat's sich anders überlegt" ab, keine zwei verschiedenen Mechanismen nötig. Was sich je nach Station unterscheidet, ist nicht *ob* stornierbar ist, sondern *wie sichtbar*:

- **Freigabeverzögerung (`release_delay_seconds`) pro Station** (Ebene 7): Vor Ablauf dieser Frist ist eine Position für die zuständige Station schlicht noch nicht sichtbar — ein Storno in diesem Fenster verschwindet spurlos, die Station hat nie etwas davon mitbekommen. Nach Ablauf ist die Position sichtbar, und ein Storno bleibt dort mit `storniert`-Markierung stehen (nie kommentarlos, siehe oben).
- **`release_delay_seconds = 0`** heißt sofort sichtbar — direkte Entsprechung zu OrderSprinters Arbeitsablauf-Modus "Nur Arbeitsbons" (dort: Bon druckt sofort; ein Entfernen danach löst automatisch einen gedruckten Storno-Bon aus). Typisch für den Ausschank.
- **`release_delay_seconds > 0`** gibt der Bedienung ein echtes Zeitfenster zum Korrigieren, bevor die Küche etwas sieht — das ist neu gegenüber OrderSprinter (dessen "nur digital"-Modus kennt kein Zeitfenster, Positionen bleiben dort einfach unbegrenzt lange frei editierbar/löschbar, solange niemand draufschaut).

**Echter Bug gefunden und behoben (2026-08-04) — Client-Uhr statt Server-Uhr fürs Änderungsfenster:** Hands-on gemeldeter Fall: der "bearbeiten"-Button war noch sichtbar, obwohl die Position schon in der Küche aufgepoppt war (also serverseitig längst freigegeben) — der Bearbeiten-Versuch schlug dann korrekt fehl, wirkte für die Bedienung aber wie "die Änderung kam nie an". Ursache: `isBeforeRelease` verglich ausschließlich `Date.now()` des Kellner-Handys gegen den server-berechneten `releasedAt`-Zeitstempel, ganz ohne Abgleich der beiden Uhren — eine nachgehende Geräteuhr zeigte den Button länger als eigentlich korrekt. Behoben mit `$lib/clockSync.svelte.ts`: liest den `Date`-Response-Header jeder API-Antwort (kein eigener Sync-Endpoint nötig) und berechnet daraus einen Client-Server-Zeitversatz, den `TableOrderStatus.svelte` jetzt für alle `isBeforeRelease`-Vergleiche statt der rohen Geräteuhr verwendet.

**Backlog, hands-on gemeldet (2026-08-04) — Änderungsfenster-Dauer konfigurierbar + tickende Restzeit-Anzeige:** Zwei Wünsche zusammen gemeldet: (1) `release_delay_seconds` soll über eine UI einstellbar sein statt nur als DB-Spalte zu existieren (betrifft die noch fehlende Ebene-11-Admin-Oberfläche generell, nicht nur dieses eine Feld). (2) Der Bedienung soll sichtbar sein, wie viel Zeit zum Ändern/Stornieren-ohne-Spuren noch bleibt — z. B. eine tickende Fortschrittsleiste statt nur "noch änderbar" ja/nein. Noch nicht gebaut.

**Erledigt sich anders als ursprünglich gemeldet (2026-08-04):** Der Backlog-Punkt "Menge auf 0 im In-Place-Editor soll wie ein Storno wirken" (hands-on gemeldet 2026-07-31) ist mit der Pro-Einheit-Umstellung (siehe Ebene 7) hinfällig geworden, nicht im ursprünglich gewünschten Sinne gebaut: `editLine.ts` kennt seit der Umstellung gar kein `qty`-Feld mehr — bearbeiten ändert nur noch Sonderwunsch/Preis, "eine Einheit weniger" bedeutet jetzt immer `/cancel` auf einer der (jetzt einzeln vorliegenden) Einheiten-Zeilen, "eine Einheit mehr" bedeutet nachbestellen. Zwei getrennte Mechanismen bleiben also bestehen, aber aus einem anderen Grund als ursprünglich kritisiert: nicht weil es unnötig zwei Wege gäbe, sondern weil "Menge" auf einer einzelnen Zeile schlicht keine sinnvoll änderbare Eigenschaft mehr ist.

Ein Storno gibt serverseitig atomar den Bestand zurück (derselbe Zutaten-Traversal wie beim Buchen, Ebene 3/6), aber nur für Positionen, die tatsächlich `gebucht` waren — eine `ausverkauft`-Position hatte nie etwas dekrementiert.

**Verbindungsstatus & hängende Bestellungen:** Zwei Eskalationsstufen statt einer einzigen Warnung, **tischübergreifend sichtbar** über das (bedienung)-Bottom-Nav-Layout (nicht nur auf dem gerade offenen Tisch, sonst übersieht die Bedienung es beim nächsten Tisch):
- **Sofort, unaufdringlich:** kleiner Hinweis ("! Verbindung instabil"), sobald `navigator.onLine` false ist **oder** eine Outbox-Bestellung einen echten fehlgeschlagenen Versuch hinter sich hat (`attempts > 0`) — deckt beide Fälle ab: "WLAN weg" (von `onLine` erkannt) und "WLAN da, Server nicht erreichbar" (nur über echte fehlgeschlagene Requests erkennbar, `onLine` bleibt dabei true).
- **Nach einer Frist** (Standard 10 Minuten, aktuell eine feste Konstante `STUCK_ORDER_WARNING_MS` — noch nicht per UI konfigurierbar): wenn die älteste noch `Wartend`-Bestellung in der Outbox diese Frist überschreitet, eine deutliche Warnung mit Wartezeit in Minuten.

Umgesetzt in `apps/web/src/lib/connectionStatus.svelte.ts` (Statushaltung) + `components/ConnectionBanner.svelte` (Anzeige). Verwandt, aber eigenständig von der stationsseitigen Staleness-Warnung (Ebene 7, dort fest "> 1 Minute", stationsbezogen) — hier geht es um konkret hängengebliebene Bestellungen aus Kellnersicht.

**Beide gemeldeten Lücken bei "Verbindung instabil" geschlossen (2026-08-03), hands-on gemeldet (2026-07-31):**
- **Kein Hinweis beim Anmelden offline (iOS):** `connectionStatus.init()` + `<ConnectionBanner />` liefen bisher nur im `(bedienung)`-Layout, die Login-Ansicht (`/`, außerhalb dieser Route-Gruppe) hatte gar keinen Banner-Slot. Beides jetzt ins Root-`+layout.svelte` verschoben (statt dupliziert) — deckt damit automatisch auch Login und die `(station)`-Rolle mit ab, nicht nur `(bedienung)`. Live gegen den Dev-Server verifiziert: Banner "! Verbindung instabil" erscheint jetzt auch auf der Login-Seite, sobald die Verbindung abbricht.
- **Status-Ansicht am Tisch unterschied nicht "leer" von "nicht geladen":** `TableOrderStatus.svelte` (gemeinsame Komponente für die Tisch-Statusansicht und den Verlauf in "Meine Bestellungen") zeigt jetzt bei komplett leerem Bestand (`orders.length === 0`) zusätzlich einen Hinweis, wenn `connectionStatus` gerade `!online` oder `!sseConnected` meldet: "Verbindung gerade instabil — dieser leere Stand ist evtl. nicht aktuell." Betrifft bewusst nur den ambigen Fall (gar keine Daten bekannt) — ein durch den "Nur meine"-Filter leer gefiltertes, aber tatsächlich geladenes Ergebnis ist nicht ambig und bleibt unverändert. Selbes Prinzip wie der bereits bestehende Online-Hinweis im leeren Zustand von "Meine Bestellungen" (siehe unten), jetzt aber direkt in der geteilten Komponente statt nur an einer Aufrufstelle.

**Rollen-Navigation und Logout umgesetzt (2026-07-30):** Erster Entwurf war eine dauerhaft sichtbare `SessionBar` (Name + "Abmelden") oben auf jeder Seite — Nutzerfeedback: nimmt zu viel Platz weg, wenn sie ständig da ist. Stattdessen jetzt hinter einem kompakten Einstellungs-Icon: `SettingsSheet.svelte` (Sheet wie `LineEditor`/`ServerLineEditor`, zeigt den aktuellen Namen + "Abmelden", bewusst als "Einstellungen" statt nur "Abmelden" betitelt — vorgesehener Sammelplatz für künftige Pro-Kellner-Einstellungen). Trigger: drittes Icon im Bottom-Nav bei `(bedienung)`, ein kleiner Fixed-Button oben rechts bei `(station)` (dort gab es vorher noch gar kein gemeinsames Layout — `(station)/+layout.svelte` neu angelegt). "Abmelden" setzt `session.currentUser` zurück und springt zu `/` — bewusst kein separater "Rolle wechseln"-Weg daneben, weil `/` selbst schon die Rollenwahl ist.

Der leere Zustand von "Meine Bestellungen" nutzt denselben Online-Status: **"✓ Alles gesendet"**, wenn online und nichts offen ist, statt einer nichtssagenden Leermeldung — und ein expliziter Hinweis, wenn die Verbindung gerade unterbrochen ist, dass der leere Zustand deshalb nicht sicher aktuell ist.

**Display-Standby verhindert (2026-08-03), hands-on gemeldet (2026-08-02):** Das Handy der Bedienung wechselt während der Nutzung nicht mehr in den Standby (Screen Wake Lock API, `$lib/wakeLock.ts`). Der Browser gibt einen Wake Lock automatisch frei, sobald der Tab in den Hintergrund geht (Rollenwechsel, Sperrbildschirm) — `initWakeLock()` fordert ihn beim `visibilitychange` auf sichtbar erneut an, gleiches Muster wie das bestehende Polling-Retry (`poll.ts`). Kein Hard-Fail, wenn die API fehlt (ältere Browser) oder die Anfrage abgelehnt wird (z. B. Akkusparmodus) — reines Nice-to-have. Nur im `(bedienung)`-Layout eingehängt (nicht `(station)`, die Touchpanel-PCs haben ihr eigenes OS-seitiges Kiosk-"nie schlafen"). 5 Unit-Tests (API fehlt, Anfrage abgelehnt, erneute Anfrage bei Sichtbarkeitswechsel, Aufräumen beim Stoppen).

**Pinch-to-Zoom per Touch-Geste unterbunden (2026-08-03), hands-on gemeldet (2026-08-02):** In der Bedienungs-App lässt sich die Seite nicht mehr per Zwei-Finger-Geste zoomen (Kiosk-Charakter, versehentliches Verzoomen mitten im Bestellvorgang). Die `<meta name="viewport">`-Einstellung (`maximum-scale=1.0, user-scalable=0`, `app.html`) allein reicht nicht, da iOS Safari das nur unzuverlässig respektiert — zusätzlich `touch-action: manipulation` auf `html`/`body` (`tokens.css`) sowie ein `gesturestart`/`gesturechange`/`touchmove`-Handler (`+layout.svelte`, `passive: false`, unterdrückt jede Geste mit mehr als einem gleichzeitigen Kontaktpunkt) als Fallback für Browser, die die CSS-Eigenschaft für Pinch ignorieren.

**Wisch-Navigation zwischen Reitern gebaut (2026-08-03), hands-on gemeldet (2026-08-03):** Beim Bestellen lässt sich zwischen den Kategorie-Reitern (Getränke/Gerichte/Pizzen/Beilage etc., `CategoryTabs.svelte`) jetzt auch per Wisch-Geste blättern, nicht nur per Tap — dasselbe für die Raum-Reiter bei der Tischauswahl (`(bedienung)/tables/+page.svelte`, teilt sich dieselbe Komponente). Neue Svelte-Action `$lib/swipeTabs.ts`, auf den Inhaltsbereich unter der jeweiligen `CategoryTabs`-Leiste gelegt (`use:swipeTabs`), nicht auf die Tab-Leiste selbst — misst nur `touchstart`→`touchend`-Distanz (kein `touchmove`-Tracking, kein `preventDefault`), damit normales vertikales Scrollen der Produkt-/Tischliste unangetastet bleibt. Ein Wisch zählt nur bei ausreichender horizontaler Distanz (60px) und deutlich mehr horizontaler als vertikaler Bewegung (verhindert Fehlauslösung beim Scrollen); am ersten/letzten Reiter kein Umlauf. Die Index-Logik ist als reine Funktion `swipeTargetId()` ausgelagert und unit-getestet (7 Fälle: links/rechts, zu kurz, zu vertikal, Rand-Reiter, unbekannte ID) statt über Touch-Event-Simulation, die sich in diesem Projekt schon einmal als unzuverlässig erwiesen hat — die tatsächliche Geste wurde stattdessen einmalig live per Playwright (`Touch`/`TouchEvent`-Konstruktion, `hasTouch: true`-Kontext) gegen beide Ansichten verifiziert.

**Backlog, hands-on gemeldet (2026-08-04) — Wisch-Geste funktioniert nur über Listenelementen:** `use:swipeTabs` hängt aktuell am `.list`-Container, der bei der Essensauswahl von den Produktzeilen ausgefüllt wird — gewischt wird in der Praxis aber eher auch im leeren Bereich (unterhalb der letzten Zeile, in Lücken). Noch nicht gebaut: die Geste müsste auf einen größeren, garantiert leeren Trefferbereich ausgedehnt werden (z. B. den ganzen Ansichtsbereich unterhalb der Reiter, nicht nur den tatsächlich gefüllten Listen-Container).

**Bekannte Bugs, gefunden beim Testen ohne Verbindung — beide behoben:**
- `catalog.init()` hatte keinen Retry — behoben mit demselben Backoff-plus-`online`-Event-Muster wie beim Outbox-Retry.
- Fehlermeldungen zeigten den rohen Browser-Fehlertext (z. B. Safaris `"Load failed"`) — behoben über `apps/web/src/lib/friendlyError.ts`, das `fetch()`-Netzwerkfehler (immer ein `TypeError`) auf eine einheitliche deutsche Meldung normalisiert.

## Ebene 2 · Synchronisations-Ebene

- **Idempotenz-Key:** Beim Anlegen der Bestellung (nicht erst beim Senden) erzeugt der Client eine UUID, geht bei jedem Retry mit.
- **Server prüft auf Duplikat** über `unique`-Constraint auf dieser ID. Gibt bei Wiederholung das *gespeicherte* Ergebnis zurück statt die Buchung erneut auszuführen.
- **Ergebnis pro Position, nicht pro Bestellung:** Antwort ist eine Liste mit Status je Zeile (`gebucht` / `ausverkauft`), kein Alles-oder-nichts.
- **Retry-Auslöser nur für Netzfehler:** `online`-Event, `visibilitychange`, Timer-Fallback. Eine `ausverkauft`-Antwort wird nie automatisch wiederholt.
- **Exponentielles Backoff** gegen Thundering-Herd nach Server-Neustart.

## Ebene 3 · Server-Ebene

Schlanke JSON-API, jede schreibende Operation idempotent. Server bleibt "langweilig": kein eigener Zustand über Verbindungsqualität, merkt sich nur, welche IDs er schon gesehen hat.

**Mengenbegrenzung ist ein Server-Entscheid, keine Client-Vermutung:** Pro Bestellzeile läuft in derselben Transaktion ein atomarer Check-and-Decrement:

```sql
UPDATE zutat SET bestand = bestand - 1 WHERE id = ? AND bestand > 0
```

Betrifft die Anweisung null Zeilen, ist die Position ausverkauft — unabhängig davon, was die Speisekarte gerade lokal anzeigt. Zwei Kellner, die gleichzeitig das letzte Schnitzel bestellen, bekommen garantiert unterschiedliche Antworten: einer `gebucht`, einer `ausverkauft`, nie beide `gebucht`.

**Audit-Trail statt Kassenmodul:** Jede Bestellzeile führt vier Zeitpunkte + Person: `erstellt`, `fertiggestellt`, `storniert`, `bezahlt`. Ermöglicht Wartezeit-Auswertung, Nachvollziehbarkeit, und einen einfachen CSV-Export für Excel/Pivot-Tabellen — bewusst kein eigenes Reporting-UI.

## Ebene 4 · Echtzeit-Ebene: Server-Sent Events statt Polling

SSE-Kanal (`EventSource`) statt Intervall-Polling. Server schickt aktiv: "Position X fertig", "Tisch Y bezahlt", **"Bestand von Zutat Y hat sich geändert"**. Automatisches Reconnect bereits im Browser-Standard.

Stock-Events gehen an **alle** verbundenen Geräte, nicht nur an das auslösende — das ist die Antwort auf "wie synchronisiert sich der Bestand zwischen Geräten". Nur ein UI-Hinweis, keine Garantie — die verbindliche Prüfung bleibt der atomare Check-and-Decrement aus Ebene 3.

Bricht SSE dauerhaft ab: kurzes Polling als Fallback, bei Reconnect einmaliger kompletter Refetch (`GET /products`) statt einzelnen verpassten Events hinterherzulaufen.

## Ebene 5 · Datenhaltung

**Postgres**, wegen der Streaming-Replikation aus Ebene 10 gesetzt, nicht wegen der Last (SQLite wäre für die reine Bestellmenge ausreichend gewesen).

Schema-Entwurf: [`apps/server/db/migrations/`](../apps/server/db/migrations/), angewendet über `npm run migrate` (`apps/server/db/migrate.ts`). Zentrale Entscheidung darin: `orders.id`/`order_lines.id` sind vom Client erzeugte UUIDs statt serverseitiger `gen_random_uuid()` — der Primary Key selbst ist der Idempotenz-Dedupe aus Ebene 2 (`INSERT ... ON CONFLICT (id) DO NOTHING`), keine separate Idempotenz-Tabelle nötig. `tables.billing_mode` ist als Spalte bereits angelegt (Konzept aus Ebene 1), eine `payments`-Tabelle bewusst noch nicht — der Zahldialog-Flow ist noch nicht gebaut. `stations.release_delay_seconds` und `order_lines.status = 'storniert'`/`cancelled_at` setzen das Änderungsfenster aus Ebene 1/7 um.

## Ebene 6 · Produktmodell: Komponenten steuern Verfügbarkeit

Zusammengesetzte Gerichte referenzieren eine Liste von **Zutaten-IDs**, die auf andere Einträge derselben Produkttabelle verweisen — kein eigener Komponenten-Typ. Eine Zutat kann selbst bestellbar sein ("Portion Pommes") oder ein reiner Lagerbestand-Eintrag ("Currywurst" als Basis für mehrere Gerichte). Jede Zutat trägt einen numerischen Lagerbestand; ein Gericht ist bestellbar, solange **jede** Zutat Bestand > 0 hat.

| Produkt | Zutaten (Verweise) | Effekt |
|---|---|---|
| "Currywurst" (Basis) | – | Bestand 0 → betrifft alle Gerichte darunter gleichzeitig |
| Currywurst mit Pommes | `[Currywurst, Portion Pommes]` | ausgegraut, sobald eine Zutat leer ist |
| Currywurst mit Semmel | `[Currywurst, Semmel]` | teilt sich die Currywurst-Zutat |

**Wichtig:** Der Bestand eines Kombiprodukts wird nie eigenständig gesetzt, sondern immer als `min()` über die referenzierten Zutaten berechnet. Ein unabhängiger Zähler pro Kombiprodukt führt garantiert zu falschen Ergebnissen (Über- oder Unterverkauf), sobald sich zwei Gerichte eine Zutat teilen.

**Bestand beim Bestellen sichtbar:** `GET /menu` liefert jetzt den tatsächlichen `min()`-Bestand (`stock: number | null`, `null` = unbegrenzt) statt nur eines booleschen `verfügbar` — berechnet über `computeRemainingStock` (`apps/server/src/menu/availability.ts`, `computeAvailability` ist seither ein abgeleiteter Sonderfall davon). Der Produktpicker zeigt ab einem Schwellwert (`LOW_STOCK_THRESHOLD`, aktuell 3) `"nur noch N×"` statt nur `ausgegraut`. **Stolperfalle beim Umsetzen gefunden:** `remaining.get(id) ?? 0` verwechselte ein echtes `null` (unbegrenzt) mit "kein Eintrag" und zeigte Produkte ohne Bestandsführung fälschlich als ausverkauft — `??` behandelt `null` und `undefined` gleich, `?? null` war der richtige Fallback.

## Ebene 7 · Ausgabestellen

Anzahl der Ausgabestellen (Küche, Bar 1, Bar 2, Grillstand, …) ist Konfiguration, kein Codepfad. Jede Zutat wird einer oder mehreren Stationen zugeordnet; Bestellungen werden automatisch aufgeteilt und nur an zuständige Stationen geroutet.

Jede Station trägt außerdem eine **Freigabeverzögerung** (`release_delay_seconds`, Standard 0) — das Änderungsfenster aus Ebene 1: 0 bei einer Theke mit Sofortdruck (OrderSprinter-Äquivalent "Nur Arbeitsbons"), ein paar Sekunden/Minuten bei einer Küche, die der Bedienung Zeit zum Korrigieren geben soll, bevor überhaupt etwas dort ankommt.

**Zwei Ansichten, ein Bildschirm oder zwei:**
- **Tischweise** (`StationOpenOrders.svelte`): jede Bestellzeile eine eigene Zeile, gruppiert nach Tisch, sortiert nach der am längsten wartenden Position — für die Essensausgabe, dort zählt, was zusammengehört und rausmuss.
- **Gesamtübersicht pro Produkt** (`StationSummary.svelte`, "Insgesamt herzustellen"), aggregiert über alle offenen Bestellungen dieser Station, unabhängig vom Tisch — für alle, die am Herd/Grill stehen und die Gesamtmenge brauchen, nicht die Tischzuordnung.

Beide Teile laufen von derselben Datengrundlage, aber flexibel anzeigbar: nebeneinander im Splitscreen an einem Bildschirm (kleine Station), oder als zwei eigenständige, einzeln aufrufbare Routen für zwei physisch getrennte Bildschirme (Essensausgabe / Kochstationen). Bestätigtes Muster aus dem Bassist-Vergleich (dortiger Vollbild-Umschalter zwischen beiden Teilen) — hier von Anfang an als zwei unabhängig aufrufbare Ansichten gedacht, nicht nur als Anzeige-Toggle.

**Datenmodell auf echte Pro-Einheit-Zeilen umgestellt (2026-08-04), hands-on entschieden:** Löst die lange offene Frage "mehrere gleiche Positionen einzeln abarbeitbar" an der Wurzel, ausgelöst durch einen konkreten Bug (zwei "Pizza Margherita"-Balken am selben Tisch zeigten dieselbe Kurzkennung, weil sie dieselbe zugrunde liegende Zeile waren). `bookOrder.ts` legt seither **jede bestellte Einheit als eigene `order_lines`-Zeile mit `qty = 1`** an, statt einer Zeile mit `qty = N` — "3× Pommes" sind jetzt drei echte Zeilen, nicht eine mit Menge 3. Erste Zeile behält die vom Client erzeugte, idempotenzrelevante `line.id`, alle weiteren Einheiten bekommen eine serverseitig neu erzeugte ID; die Bestell-Antwort berichtet trotzdem weiterhin nur ein Ergebnis pro ursprünglicher Warenkorb-Zeile (keine Änderung am Ebene-2-Vertrag). Folgen an anderer Stelle:
- **Kein Mengenfeld mehr in `editLine.ts`:** Menge einer einzelnen Zeile ist keine sinnvoll editierbare Eigenschaft mehr — "eine Einheit weniger" heißt jetzt immer stornieren, "eine Einheit mehr" heißt nachbestellen. `ServerLineEditor.svelte` verlor damit auch seinen Mengen-Stepper, ändert nur noch Sonderwunsch/Preis.
- **"Start"-Schritt (offen → in_arbeit) faktisch abgelöst, nicht entfernt:** Siehe unten, "Bon drucken" schließt eine Position direkt ab, ein separates "gestartet" bringt in diesem Workflow keinen Mehrwert mehr — der Status/die Zeitstempel existieren im Schema weiterhin, werden im Stations-UI nur nicht mehr als eigener Schritt bedient.
- Rückwärtskompatibel gegenüber vereinzelten, noch nicht migrierten `qty > 1`-Altzeilen (falls beim Umstellungszeitpunkt schon offene Bestellungen existierten) — `printLine.ts` kann eine solche Zeile weiterhin ganz oder in Einzelschritten abschließen, siehe unten.

**Kurzkennung pro Position (`shortLineId`, 2026-08-04):** Die letzten 4 Zeichen der `lineId`, groß geschrieben (z. B. `#A3F2`), klein neben Name/Menge in `StationOpenOrders`, `StationSummary` (Gruppen-Aufschlüsselung + "Zuletzt fertig") und der Kellner-Statusansicht (`TableOrderStatus.svelte`) angezeigt. Zweck: mehrere gleiche Positionen an einem Tisch/in einer Produktgruppe sind sonst nicht unterscheidbar, ein gedruckter Bon ließe sich keiner bestimmten Einheit zuordnen. Bewusst keine neue fortlaufende Nummer (hands-on abgewogen, UUID-Kurzform gewählt) — keine Migration nötig, sofort verfügbar; kein Anspruch auf Kollisionsfreiheit übers ganze Event, nur "auf den ersten Blick unterscheidbar" für den lokalen Kontext (ein Tisch, eine Produktgruppe).

**"Bon drucken" schließt eine Position direkt ab (2026-08-03/04), hands-on entschieden — kein separater "gestartet"-Zwischenschritt mehr:** Antippen eines Haken-Symbols (bewusst nicht das Drucker-Icon — "eher als Abschluss der Bestellung gesehen werden", hands-on-Feedback) druckt/schließt eine Position ab. Nur der Workflow-Effekt ist umgesetzt (Status auf `fertig`, `printed_at`/`printed_count` in der DB hochgezählt), noch kein echter ESC/POS-Druckaufruf — die lokale Druckanbindung bleibt ein separater, bewusst zurückgestellter Schritt (siehe Ebene 8 unten). Details je Ansicht:
- **`StationOpenOrders.svelte`:** ein Haken pro Zeile (jede Zeile ist jetzt ohnehin eine Einheit, siehe oben) plus **"Alle Bons drucken"** pro Tisch (schließt jede Zeile des Tisches in einer Aktion ab).
- **`StationSummary.svelte`:** pro Produktgruppe zwei Aktionen — **"1×"** druckt/schließt eine Einheit ab (FIFO, älteste zuerst über alle Tische hinweg), **"alle"** (nur sichtbar bei Menge > 1) schließt die ganze Gruppe ab. Ab `CONFIRM_PRINT_ALL_THRESHOLD` (10) fragt "alle" sicherheitshalber mit einem Bestätigungsdialog nach, damit ein Fehltipp nicht versehentlich zweistellig viele Positionen auf einmal abschließt.
- **Aufklappbare Tisch-Aufschlüsselung:** Antippen einer Produktgruppe in "Insgesamt herzustellen" zeigt, welche Tische diesen Posten noch bekommen (genau andersherum gruppiert als `StationOpenOrders`: dort Tisch → Produkte, hier Produkt → Tische), inkl. Kurzkennung und Wartezeit je Tisch-Zeile — **eingefärbt nach Dauer** (`waitVariant()` in `orderStatus.ts`, dieselbe Farblogik wie `statusVariant`; Schwellwerte < 5 Min ok / < 15 Min warn / darüber crit sind ein erster plausibler Startwert, laut Nutzer noch nicht final). Nur im interaktiven Splitscreen bedienbar, nicht in der reinen Vollbild-"Gesamt"-Ansicht.
- **Mehrere Zeilen als eine Aktion ("Alle Bons drucken", "alle"):** laufen serverseitig als **eine Transaktion** (`printLines()` statt N einzelnen `printLine()`-Aufrufen) — Postgres' `now()` liefert innerhalb einer Transaktion für jeden Aufruf denselben Wert, alle so abgeschlossenen Zeilen bekommen also exakt denselben `finished_at`-Zeitstempel. Das ist die Grundlage für das **gruppierte Zurückholen**: "Zuletzt fertig" erkennt Zeilen mit identischem `finished_at` als zusammengehöriges Ereignis, stellt sie als Klammer dar und bietet EIN "alle N zurückholen" statt eines Buttons pro Zeile — keine eigene Batch-ID/Spalte nötig.
- **Echter Bug gefunden und behoben (2026-08-04):** Die "Zuletzt fertig"-Liste kappte ursprünglich auf die letzten 8 rohen DB-Zeilen, nicht auf die letzten 8 *Ereignisse*. Ein Batch-Abschluss von mehr als 8 Einheiten (z. B. "alle" auf eine 85er-Gruppe) teilte sich zwar denselben `finished_at`, aber der rohe Zeilen-Cap zeigte (und erlaubte Zurückholen für) davon nur 8 — die übrigen blieben serverseitig `fertig`, unsichtbar für die Bedienung. Behoben, indem die Deckelung von der Elternkomponente (roh, jetzt großzügige Sicherheitsgrenze von 500) in `StationSummary.svelte` verschoben wurde und dort erst *nach* dem Gruppieren greift (`MAX_FINISHED_GROUPS = 8`) — ein ganzer Batch zählt jetzt als ein Ereignis, unabhängig davon, wie viele Zeilen er zusammenfasst. Abgedeckt durch `e2e/station-finished-batch.spec.ts`.
- **Zwei echte Traffic-Bugs gefunden und behoben (2026-08-04), per HAR-Aufnahme, nicht nur vermutet:**
  1. **Doppelter Reload pro Aktion:** `(station)/station/[id]/+page.svelte` rief nach jeder eigenen Aktion (Drucken, Status setzen) sowohl selbst `reload()` auf, ALS AUCH löste die Aktion serverseitig ein SSE-`orders`-Event aus, das über `subscribeToEvents` auf derselben Seite ein zweites `reload()` triggerte — jede einzelne Bestätigung lud den kompletten (unbegrenzt wachsenden) Stations-Snapshot doppelt. Behoben durch Entfernen des expliziten `reload()`-Aufrufs in den Handlern; der SSE-Push allein reicht, der Poll bleibt Fallback.
  2. **`undoGroup()` (StationSummary.svelte) war trotz gegenteiligem Kommentar kein echter Batch:** rief `onSetStatus` einzeln, ungebremst (kein `await` dazwischen) für jede Zeile der Gruppe auf — bei einer großen, über Tage angesammelten Testgruppe (gemeldeter Fall: über 200 offene Zeilen an einem Tisch) löste "alle N zurückholen" dadurch N fast gleichzeitige PATCH-Aufrufe aus, jeder mit eigenem SSE-Event und eigenem vollen Reload. Gemessen (Chrome-HAR): **>200 Ladungen à mehrere hundert KB in ~3 Sekunden**, Median-Abstand 1ms zwischen den Aufrufen — eindeutig kein menschliches Klicktempo. Behoben nach demselben Muster wie beim Batch-Druck (`printLines()`): neuer Endpunkt `PATCH /order-lines/status-batch` (`setLineStatusBatch()` im Client) setzt alle betroffenen Zeilen in **einer Transaktion** mit **einem** abschließenden `eventBus.publish` — ein Klick auf "alle N zurückholen" verursacht jetzt genau einen Reload statt N. Regressionstest in `e2e/station-finished-batch.spec.ts` zählt die `open-lines`-Aufrufe während des Undo-Klicks und erzwingt `< UNITS` (gegen die alte Implementierung gegengeprüft: schlug dort korrekt fehl).

**Button-Sperre während der eigenen Anfrage (2026-08-05, gebaut):** Jeder Server-Touch-Button in beiden Stationsansichten (Drucken 1×/alle, Zurückholen einzeln/Batch) sperrt sich selbst, solange seine eigene Anfrage läuft (`$lib/pendingActions.svelte.ts`, pro Aktion ein eigener Sperr-Schlüssel, 9s-Sicherheitstimeout gegen einen echten Hänger ohne Antwort). Schließt die Lücke aus der Slow-Connection-Diskussion: ein ungeduldiger zweiter Tap während die erste Anfrage noch unterwegs ist feuerte vorher einen zweiten Request auf dieselbe (ggf. inzwischen schon fertige) Position ab, der dann in eine harmlose, aber unnötig beunruhigende "bereits abgeschlossen"-Fehlermeldung lief. Automatisiert verifiziert (zwei schnelle Taps → genau ein Request).

**"Gesamt" zur echten Kiosk-Übersicht umgebaut (2026-08-05), hands-on gemeldet: "ohne Mausinteraktion immer alles möglichst groß angezeigt ... für einen großen Monitor bei Küche/Theke etc.":** `interactive={false}` (nur in dieser Ansicht) existierte bereits als Konzept ("reine Infoanzeige"), brauchte aber mehrere Nachbesserungsrunden, jede direkt an einem Live-Screenshot vom tatsächlichen Gerät des Nutzers festgemacht, nicht nur an eigenen Annahmen:
- **Ausklapper ohne Maus sind eine Sackgasse:** "Zuletzt fertig" deckelte auf die letzten 3 Ereignisse hinter einem "… N weitere anzeigen"-Button, eine einzelne Batch-Klammer auf 5 Zeilen hinter "… N weitere in dieser Gruppe" — beide blieben auf einem unbedienten Wandmonitor für immer zugeklappt. **Am Ende ganz anders gelöst als zunächst gedacht:** "Zuletzt fertig/storniert" wird im Kiosk-Modus gar nicht mehr angezeigt (hands-on gemeldet: "braucht es bei der Ansicht nicht") — für einen Blick von der Seite zählt nur, was noch zu tun ist, "schon erledigt" kostet dort nur Fläche. Bleibt im bedienbaren Splitscreen ("Beides") unverändert bestehen, inkl. der dortigen Deckelung/Ausklapper.
- **Künstliche Breitenbegrenzung:** `.columns.single` (gedacht für die schmale, bedienbare "Nach Tisch"-Liste) kappte JEDE Einzelspalten-Ansicht auf `max-width: 46rem`. Neue eigene `.columns.kiosk`-Klasse (nur `mode === 'gesamt'`) hebt die Begrenzung auf.
- **Eine schmale Spalte statt Raster:** `StationSummary`s Produktliste ("Insgesamt herzustellen") wird ab 1100px Breite im Kiosk-Modus zu einem `auto-fill`-Karten-Raster (`minmax(20rem, 1fr)`).
- **Kopfzeile nutzte nur die linke obere Ecke** (hands-on gemeldet, per Screenshot: der gesamte Rest der Kopfzeilen-Breite blieb komplett leer, während die Uhr darunter gestapelt war) — Titel/Zähler und Uhr laufen im Kiosk-Modus jetzt als eine echte Zeile über die volle Breite (`.kiosk-header-row`, Uhr rechtsbündig).
- **Grid-Zeilen blähten Karten künstlich auf** (hands-on gemeldet: "der Platz wird schlichtweg schlecht genutzt, wenig Text für den vielen Platz") — `align-content: normal` verhielt sich hier wie `stretch` und verteilte übrige Höhe auf alle Grid-Zeilen, jede Karte wurde dadurch bis zum verfügbaren Platz aufgeblasen. Fix: `align-content: start` auf `.rows.kiosk`.
- **Wartezeit überlappte einen mehrzeilig umgebrochenen Produktnamen** (hands-on gemeldet, per Screenshot) — `.wait` saß als eigene Flex-Spalte neben `.name`, vertikal zentriert auf die (durch den Umbruch gewachsene) ganze Zeilenhöhe, landete dadurch mitten im Text statt sauber daneben. Fix: im Kiosk-Modus eine eigene Zeile (`.wait-line`) im normalen Fluss unterhalb von Menge/Name statt einer Flex-Spalte daneben — kann dadurch grundsätzlich nicht mehr überlappen, unabhängig von der Zeilenzahl des Namens.
- **Karten wirkten uneinheitlich groß** (hands-on gemeldet, nach der `align-content: start`-Korrektur: "die Kacheln sind noch ungleichmäßig groß") — eine Karte ohne Anmerkung war spürbar kürzer als eine mit. Bewusster Zielkonflikt zum vorherigen Punkt (kein Zurück zu `stretch`, sonst wieder Leerraum): `.row.big` bekam stattdessen eine knapp am typischen Inhalt bemessene `min-height` (11rem, deckt Name bis zwei Zeilen + Wartezeit) — der Regelfall sieht dadurch einheitlich aus, eine Karte mit echter Anmerkung darf weiterhin (zu Recht) etwas höher sein.
- **Scrollen ist selbst schon Interaktion** (hands-on gemeldet: "vor dem Scrollen würde ich eher ein dynamisches Zoomen bevorzugen", nachdem ein erster Versuch mit automatischem, zeitgesteuertem Weiterscrollen gebaut war) — ersetzt durch echtes Herunterzoomen: passt der natürlich gerenderte Inhalt (`.kiosk-fit`) nicht in die verfügbare Höhe, wird er per CSS `zoom` (kein Standard, aber von jedem Chromium-Kiosk-Browser unterstützt; im Unterschied zu `transform: scale` lässt `zoom` das Layout wirklich neu fließen, inkl. Grid-Spaltenzahl) so weit verkleinert, bis er passt, nach unten begrenzt auf `KIOSK_MIN_ZOOM = 0.5` gegen unlesbar kleinen Text. Mehrere Mess-/Nachjustier-Durchläufe statt eines einzelnen Rechenschritts, weil sich die Grid-Spaltenzahl bei einem neuen Zoom-Faktor sprunghaft ändern kann (ein linearer Schätzwert traf die Zielgröße nur ungefähr).
- Schriftgrößen insgesamt spürbar vergrößert (Uhr 3.5rem→4.5rem, Produktname 2rem→2.4rem, Menge 3rem→3.6rem, Wartezeit ebenfalls angehoben).

Jede dieser Korrekturen wurde direkt anhand eines vom Nutzer vom eigenen Gerät geteilten Screenshots nachvollzogen (nicht nur per Playwright-Check angenommen) und danach live gegen den Dev-Server erneut verifiziert (u. a. eine Bounding-Box-Prüfung, dass `.name` und `.wait-line` sich nicht mehr überschneiden, und Größenmessung aller Karten für die Einheitlichkeit).

**Direkter Wechsel zwischen Ausgabestellen (2026-08-05, gebaut):** Bisher ging ein Stationswechsel nur über den Umweg "zurück zur Stationsliste, dort erneut auswählen" — an einem Gerät, das mehrere Stationen abdeckt, unnötig umständlich. Die Überschrift ist jetzt (sobald mehr als eine Station existiert) ein echtes `<select>` statt reinem Text, behält den gewählten Anzeigemodus (`?ansicht=`) über den Wechsel hinweg bei.

**"Tisch fertig" in eigener rechter Spalte:** `.table-group` ist ein Grid (Positionsliste links, Tischname + Buttons `sticky` rechts) statt einer Kopfzeile über der Positionsliste — bleibt beim Scrollen durch viele Positionen sichtbar.

**Staleness-Warnung:** Keine frischen Daten seit >1 Minute → Hintergrund färbt sich auffällig. Ergänzt die stille Reconnect-Logik um ein lautes Warnsignal genau dort, wo es sonst niemand bemerkt.

**Neue Bestellung fällt sofort auf:** Trifft über SSE (Ebene 4) eine neue Bestellung ein, reicht eine still aktualisierte Liste nicht — an einem lauten Küchen-/Thekenplatz schaut niemand ständig hin. Kurzes, bewusst auffälliges visuelles Signal (z. B. kurzes Aufblitzen/Pulsieren von Rand oder Hintergrund), das von selbst abklingt — in einer **anderen Farbe/Optik als die Staleness-Warnung**, sonst verwechselt das Personal "neue Bestellung" mit "Verbindung weg".

**Backlog, hands-on gemeldet (2026-08-04) — Konfigurierbare Darstellung statt fest "ein Balken pro Einheit":** Die Pro-Einheit-Umstellung oben ist bewusst der neue *Standard*, keine feste Vorgabe für alle Zukunft — manche Stationen könnten lieber gebündelt ("N× Produkt") statt einzeln abarbeiten. Sollte über eine künftige Konfiguration (ähnlich `print_timing`/`release_delay_seconds`) umschaltbar sein. Noch nicht gebaut.

**Hands-on gemeldet (2026-08-04), inzwischen abgearbeitet — fünf der sechs Punkte an den Stationsansichten:**
- **Zähler-Badge bei "Insgesamt herzustellen" zu klein für dreistellige Werte:** `.total` war für ein-/zweistellige Zahlen dimensioniert — bei einem gut besuchten Fest sind dreistellige Gesamtmengen aber real (in der geteilten Dev-DB z. B. "393" durch reinen Testverlauf). **Gebaut:** eigene Größenwerte (`min-width`/`height`/`padding`/`font-size`) statt eines erzwungenen Kreises, 3 Stellen passen jetzt ohne Verzerrung/Umbruch.
- **"Zuletzt fertig/storniert" zeigte die Kurzkennung noch nicht an:** Anders als `StationOpenOrders`/die Gruppen-Aufschlüsselung in `StationSummary` fehlte `shortLineId` ausgerechnet in der "Zuletzt fertig"-Historie. **Gebaut**, für beide Fälle (Einzeleintrag und die gruppierte Batch-Klammer).
- **Zurückholen schien bei einer Menge um 44 zu stocken:** Mit einem größer angelegten E2E-Repro (50 Einheiten direkt über die API gebucht, komplett per "alle" abgeschlossen, dann zurückgeholt) **nicht reproduzierbar** — alle 50 wurden korrekt gruppiert, angezeigt und wiederhergestellt. Bestätigt, dass der 8-Zeilen-Cap-Bug (oben) die eigentliche Ursache war; die "~44"-Beobachtung stammte vermutlich noch aus der kurz davor liegenden Zeit vor diesem Fix. Kein weiterer Bug gefunden, keine Änderung nötig.
- **Wartezeit-Anzeige sollte unabhängig von der Anzahl der Drucken-Buttons auf gleicher Höhe stehen:** Betraf `StationOpenOrders.svelte` (`.wait`) — dasselbe Ausrichtungsproblem, das für `StationSummary.svelte`s `.wait`-Spalte bereits gelöst war (feste Breite statt Mindestbreite). **Gebaut**, derselbe Fix auf `StationOpenOrders.svelte` übertragen.
- **Scroll-Hinweis für die Stationsansichten:** Beim Scrollen durch lange Listen sollte subtil erkennbar bleiben, dass man nicht mehr ganz oben ist — sonst gerät der älteste, oberste Tisch/Artikel aus dem Blick. **Gebaut:** die bestehende `.scroll-shadows`-Utility (`tokens.css`, siehe Ebene 1) ist jetzt auf beide Listen-Container in `(station)/station/[id]/+page.svelte` angewendet; dafür bekommt `.station` ab der Stations-Display-Breite (≥800px, siehe Tech-Stack-Zielgeräte) eine feste Viewport-Höhe mit unabhängig scrollenden Spalten statt Ganzseiten-Scroll (auf schmalen Bildschirmen bleibt bewusst die einfache Ganzseiten-Scroll ohne diesen Effekt, da Stations-Displays nie schmaler laufen).
- **Kurzkennung menschenfreundlicher?** Die aktuelle `shortLineId` (letzte 4 Zeichen der UUID, z. B. `#A3F2`) wurde bewusst gegen eine neue fortlaufende Nummer abgewogen (keine Migration nötig) — im Rückblick aber schwerer zu sagen/merken als eine einfache Zahl. **Weiterhin offene Frage, bewusst nicht angefasst:** keine neue Information seit der ursprünglichen Entscheidung, die einen Wechsel rechtfertigen würde.
- **Sichtbare Wartezeit farblich eingefärbt (2026-08-05, gebaut):** `waitVariant()` (siehe oben) war bisher nur in der aufgeklappten Tisch-Aufschlüsselung angewendet — die eigentlich sichtbare `.wait`-Zeitangabe in `StationOpenOrders` und in den Haupt-Zeilen von `StationSummary` blieb einfarbig. Jetzt überall dieselbe Farblogik.
- **Geschätzte Wartezeit pro Gericht, gebaut (2026-08-05):** Wunsch: Bedienungen sollen Gästen sagen können "das dauert ungefähr X Minuten", nicht raten müssen. Knüpft an eine früher recherchierte, bewusst zurückgestellte Bassist-Idee an (ein sich live kalibrierendes `rate`-Feld, siehe "Abgleich mit Bassist" unten):
  - **Pro Produkt ein exponentiell gleitender Mittelwert (EMA)** der tatsächlichen Zubereitungsdauer (`finished_at - orders.created_at`), bei jedem Abschluss einer Position inkrementell aktualisiert (`menu/avgPrepTime.ts`, `products.avg_prep_seconds`): `neuer_ema = α × letzte_dauer + (1-α) × alter_ema`, α = 0,2 (erster plausibler Wert, nicht empirisch kalibriert). Kein Batch-Job — eine einzelne SQL-`UPDATE`-Anweisung in derselben Transaktion wie der Abschluss selbst (`printLine.ts`).
  - Zeigt sich der Bedienung in der Tischstatus-Ansicht (`TableOrderStatus.svelte`) als "dauert normalerweise ~X Min" neben der laufenden Wartezeit, nur bei noch offenen Positionen.
  - **Bewusst NICHT gebaut, als Verfeinerung offen:** die ursprünglich skizzierte warteschlangen-bewusste Hochrechnung ("Anzahl der davor noch offenen Einheiten × EMA-Wert" statt nur des rohen Mittelwerts) — der aktuelle Wert ist "wie lange dauert das *typischerweise*", nicht "wie lange dauert es *für dich gerade jetzt*". Reicht als erste, ehrliche Annäherung, sollte aber nicht als exakte Prognose verkauft werden.

## Ebene 8 · Druck: serverseitige Warteschlange, lokal abgeholt

**Korrigiert (2026-08-05):** ursprünglich hier festgehalten war "kein zentraler Druck-Server, Station spricht direkt mit dem Drucker" — motiviert durch die Annahme, das sei robuster gegen Server-/Verbindungsausfälle. Auf Nachfrage ("mehrere Stationen bedienen einen Drucker, eine Station bedient mehrere Drucker, ein dedizierter Printserver druckt für andere Stationen") reichte dieses Modell nicht mehr aus, und ein Blick ins reale, bewährte Vorbild (`d:\dev\OrdersprinterRework\printserver\javaprinter`, `webapp/php/printqueue.php`, `webapp/php/admin.php`) zeigte: OrderSprinter macht es anders, und zwar aus gutem Grund.

**Wie OrderSprinter es tatsächlich löst:** `printserver/javaprinter` ist ein **eigenständiger, beliebig platzierbarer Prozess** (`java -jar javaprinter.jar --configfile=...`) — läuft irgendwo im Netz, nicht zwingend auf einem Stationsgerät. Er **pollt** den zentralen Webserver (`baseurl` in seiner `config.json`) über `printqueue.php` nach anstehenden Jobs (`getNextFoodWorkPrintJobs`, `getNextDrinkWorkPrintJobs`, `getNextReceiptPrintJobs`, `getNextClosingPrintJobs`, `getNextPickupPrintJobs`, plus Storno-Varianten — mehrere getrennte Warteschlangen, kein einzelner Jobtyp), druckt lokal, meldet den Job per `deletePrintJob` als erledigt ab. Die Zuordnung "wer druckt was" läuft über eine reine Indirektionsebene: in der Admin-Oberfläche wird jedem Küchen-/Getränke-/Abhol-"Slot" eine **Drucker-Instanznummer** zugewiesen (`setprinterinstances`, gespeichert als `k1prinstance`…`p1prinstance`), der `printcode`/`pass` in `config.json` identifiziert, welche Instanz ein Printserver-Prozess bedient. `useeveryprintdevice: 1` lässt einen Prozess sogar gleich mehrere angeschlossene Drucker gleichzeitig bedienen. Ergebnis: beliebig viele Stationen können auf dieselbe Instanz zeigen (geteilter Drucker), ein Prozess kann mehrere Instanzen/Drucker bedienen (eine Station, mehrere Drucker) — reine Konfiguration, keine feste 1:1-Kopplung im Code.

**Warum das auch mit der Redundanz (Ebene 10) zusammenpasst, sogar besser als die ursprüngliche Idee:** Ein Pull/Poll-Client fragt dieselbe (virtuelle) Server-Adresse ab wie jeder andere Client auch. Ein Failover ist für ihn kein Sonderfall, sondern einfach "die nächste Anfrage klappt wieder" — die Jobs liegen bereits in der (replizierten) Postgres-DB und laufen niemandem weg, ganz ohne eigene Fallback-Logik im Druck-Client. Das ursprüngliche "Station spricht direkt mit dem Drucker, am Server vorbei" wäre bei einem *geteilten Netzwerkdrucker* ohnehin keine echte Absicherung gewesen (die Station bräuchte trotzdem das eigene LAN, das genauso von einem Ausfall betroffen sein kann) — der Pull-Queue-Ansatz bekommt die Ausfallsicherheit quasi geschenkt, weil er auf demselben HA-Server-Zugriff aufsetzt wie alles andere.

**Übertragen auf PROSIT, gebaut (2026-08-05):**
- `print_instances` (Migration `0007_printing_and_estimates.sql`) als eigenständiges, admin-konfigurierbares Konzept — bewusst **entkoppelt** von `stations` (das bleibt die Küchen-Workflow-Zuordnung aus Ebene 6/7, nicht die physische Drucker-Identität). `stations.print_instance_id` (nullable FK, `on delete set null`) ist die Zuordnung; beliebig viele Stationen dürfen auf dieselbe Instanz zeigen (geteilter Drucker über `product_stations`, m:n). Der umgekehrte Fall (eine Station bedient mehrere Drucker gleichzeitig) ist mit dieser einfachen 1:1-Spalte **noch nicht** abgedeckt — bewusste Vereinfachung fürs Erste.
- `print_jobs`-Warteschlange in Postgres: eine Zeile pro zu druckendem Bon, `order_line_id` + `print_instance_id`, `printed_at` als Ack-Marker (kein Hard-Delete, damit die Historie nachvollziehbar bleibt). `apps/server/src/orders/printLine.ts`s `applyPrint()` reiht bei jedem Abschluss automatisch einen Job pro zuständiger Station-mit-Drucker ein (`printing/enqueuePrintJob.ts`) — additiv, eine Station ohne zugewiesenen Drucker bekommt einfach keinen Job, der Workflow-Abschluss selbst funktioniert unverändert.
- `GET /print-instances/:id/next-jobs` (poll, liefert bis zu 20 wartende Jobs) + `DELETE /print-jobs/:id` (Ack) — dasselbe Pull/Ack-Muster wie bei OrderSprinter (`apps/server/src/routes/printing.ts`). Jeder Job kommt sowohl als Klartext-Vorschau (`preview`) als auch als fertige, base64-kodierte ESC/POS-Bytes (`escposBase64`) zurück — ein realer lokaler Client müsste die Bytes nur noch an den Drucker weiterreichen, keine eigene Rendering-Logik.
- **ESC/POS-Renderer** (`printing/escpos.ts`): selbst gebauter, minimaler Befehlsbaukasten (init/align/bold/doppelte Größe/Trennlinie/Vorschub/Schnitt) statt einer externen Abhängigkeit — der benötigte Befehlssatz für einen einfachen Arbeitsbon ist klein genug. Folgt dem ESC/POS-Standard, den Epson-TM-Geräte (Praxisnotiz: "meist Epson-POS-Drucker im Einsatz") eng genug implementieren.
- **Bon-Inhalt** (`printing/renderTicket.ts`): Tisch, Produktname, Anmerkung (falls vorhanden), Preis, Kurzkennung + Bedienung + Uhrzeit, Kopf-/Fußtext — alles aus `bon_settings` (ein Layout pro Event, Singleton via `event_id` als Primary Key) konfigurierbar.
- **Gleitender Mittelwert der Zubereitungsdauer** (`menu/avgPrepTime.ts`, `products.avg_prep_seconds`) wird bei jedem Abschluss in derselben Transaktion mitaktualisiert — Grundlage für die "geschätzte Wartezeit pro Gericht" aus Ebene 7, jetzt tatsächlich gebaut und in `TableOrderStatus.svelte` sichtbar ("dauert normalerweise ~X Min", bewusst nur der rohe Mittelwert, keine warteschlangen-bewusste Hochrechnung -- das bleibt eine spätere Verfeinerung).

Druckzeitpunkt bleibt **pro Station konfigurierbar**: bei Eintreffen (Küche/Ausschank) oder bei Fertigstellung (Abholstelle) — das entscheidet, *wann* ein Job in die Warteschlange eingereiht wird, nicht *wie* er abgeholt wird. (Aktuell wird jede Position beim Abschluss/"Bon drucken" eingereiht; die `print_timing`-Spalte selbst wird von der Queue noch nicht ausgewertet, siehe unten.)

**Noch nicht gebaut / bewusst nicht Teil dieser Runde:**
- **Der reale lokale Druck-Client**, der die Bytes tatsächlich an ein physisches oder Netzwerk-Gerät sendet (USB/Netzwerk-Socket-I/O). Dafür fehlt in dieser Umgebung echter Hardwarezugriff zum Testen — Bauen ohne jede Verifikationsmöglichkeit wäre unehrlich. Der Poll-/Ack-Endpunkt und das fertige Byte-Format stehen bereit, das ist der konkrete nächste Schritt, sobald echte Hardware zum Testen verfügbar ist.
- `print_timing` wird beim Einreihen noch nicht berücksichtigt (Job entsteht immer erst beim Abschluss, nicht schon beim Eintreffen).
- Eine Station mit mehreren gleichzeitig zugewiesenen Druckern (s. o.).
- Der grafische "Bausteine zusammenklicken"-Editor — der Erstwurf (`/verwaltung/bon`) ist ein einfaches Formular (Kopf-/Fußtext, zwei Sichtbarkeits-Schalter) mit Live-Vorschau, kein Drag-and-Drop. Deckt den Kernnutzen ab, ist aber kein "grafischer Editor" im ursprünglich vorgestellten Sinn.
- OrderSprinters Bon-*Inhalt*-Seite selbst (`webapp/php/bill.php`/`closing.php`) wurde noch nicht analysiert — nur die Warteschlange (`printqueue.php`) und die Instanz-Zuordnung (`admin.php`). Für eine reichhaltigere Bon-Gestaltung (mehr Felder, bedingte Blöcke, Logo) wäre das der nächste Recherche-Schritt.

**Software-Simulator für Tests ohne echtes Papier (Ebene 8 "virtuelle Testumgebung"):** `printing/escposPreview.ts` interpretiert dieselbe Befehlsliste, die `buildEscPosBytes()` in echte Bytes übersetzt, stattdessen als Klartext (Fett als `**text**`, Zentrierung/Rechtsbündigkeit als Einrückung, Schnitt als sichtbare Markierung) — exakt das, was gedruckt würde, ohne Hardware. Dient sowohl den eigenen Tests (`printing/*.test.ts`) als auch der Live-Vorschau in `/verwaltung/bon`. Kein Pixel-genaues Rendering, reicht aber für "stimmt Inhalt/Reihenfolge".

**Neue Verwaltungs-Oberfläche (`/verwaltung`, Ebene 11):** bisher komplett fehlend ("Verwaltung" war im Login-Dropdown als deaktivierte Option vorhanden, aber nirgends verdrahtet) — jetzt ein echter Einstieg mit zwei Bereichen: **Drucker** (Instanzen anlegen/löschen, jeder Ausgabestelle einen zuweisen) und **Bon-Layout** (Formular + Live-Vorschau, s. o.). Bewusst nicht an OrderSprinters eigener Admin-UI orientiert (die diente nur als *Konzept*-Vorlage) — eine einfache, moderne Liste/Formular-Oberfläche reicht für den Erstwurf. Weitere Verwaltungsbereiche (Speisekarte, Personal, Räume/Tische, Event-Profil) sind damit noch nicht abgedeckt, bleiben eigene, spätere Schritte.

**Nachgereicht (2026-08-05, hands-on gemeldet):**
- **"Wie sehe ich die Vorschau der Bons?"** — bisher gab es nur die Beispiel-Vorschau auf der Bon-Layout-Seite, keine Sicht auf die *echte* Warteschlange. Jede Drucker-Instanz auf `/verwaltung` lässt sich jetzt aufklappen ("Warteschlange anzeigen") und zeigt die real anstehenden Jobs mit Klartext-Vorschau, pollt alle 4s. Solange kein echter lokaler Druck-Client existiert (s. o.), ist der "als gedruckt bestätigen"-Button dort der einzige Weg, einen Job aus der Warteschlange zu nehmen — bewusst dieselbe `next-jobs`/Ack-Route, die auch ein echter Client benutzen würde, keine separate Lese-API.
- **Fehlende Sichtbarkeit bei einem gescheiterten Druck/Status-Wechsel** (z. B. 409 "bereits abgeschlossen", per HAR belegt): Server-Fehler (`NotPrintableError`, `LineNotFoundError`) tragen jetzt die betroffene `lineId`, die JSON-Fehlerantworten geben sie mit, der Client (`LineActionError`) fängt sie auf und zeigt Rand + Klartext-Meldung direkt an der betroffenen Zeile/Gruppe (`StationOpenOrders.svelte`, `StationSummary.svelte`, auch im "Zuletzt fertig"-Bereich inkl. Batch-Klammer) statt nur im allgemeinen Banner oben.
- **"Zuletzt fertig/storniert" fragte unbegrenzt weit in die Vergangenheit ab** (kein Lazy Load, hands-on gemeldet) — `/stations/:id/open-lines` begrenzt `fertig`/`storniert` jetzt auf ein 3-Stunden-Fenster (`FINISHED_HISTORY_WINDOW` in `orderStatus.ts`); offene/in Arbeit befindliche Positionen bleiben unbegrenzt (die sind durch die tatsächliche Auslastung natürlich klein). Kein echtes "ältere nachladen" — für den eigentlichen Zweck ("was ist gerade fertig geworden") nicht nötig, die sichtbare Liste ist ohnehin auf wenige Einträge gedeckelt.
- **Druckstatus-Icon bei "Zuletzt fertig"**: `print_jobs` wird jetzt per Lateral-Join in dieselbe Zeilen-Antwort eingeblendet (`printStatus: 'queued' | 'printed' | null` — `null` = für diese Position existiert gar kein Druck-Job, z. B. keine zuständige Station mit Drucker, dann bleibt das Icon ganz weg). Ein kleines Drucker-Symbol zeigt gedämpft/grau "wartet noch" bzw. farbig "bestätigt gedruckt". **Wichtiger Nebenfund dabei:** das Bestätigen eines Jobs (`DELETE /print-jobs/:id`, typischerweise von einem *anderen* Gerät aus der Verwaltung ausgelöst) löste bisher kein SSE-Event aus — die Station bekam die Änderung nur beim nächsten Poll/Reload mit, nicht live. Gefixt: derselbe `eventBus.publish({ type: 'orders' })` wie bei jeder anderen Statusänderung.
- **Bestell- und Druckzeitstempel auf dem Bon**: `renderTicket.ts` zeigt jetzt "bestellt DD.MM., HH:MM" und "gedruckt DD.MM., HH:MM" als getrennte Zeilen (vorher nur eine einzelne Uhrzeit ohne Datum, ohne zwischen beiden Zeitpunkten zu unterscheiden) — relevant bei Positionen, die länger in der Küche/Warteschlange lagen, und bei mehrtägigen Vereinsfesten.
- **Ansichts-Umschaltung ("Beides"/"Nach Tisch"/"Gesamt") griff erst nach F5** — zweimal gemeldet, weil der erste Fix-Versuch den falschen Verdächtigen traf: zunächst wurde angenommen, ein `$effect` läse `mode` unbeabsichtigt als eigene Abhängigkeit und setze sich dadurch selbst zurück (behoben mit `untrack`) — das war real, aber nicht die eigentliche Ursache, wie ein zweiter Fehlerbericht mit exakter Reproduktions-URL (`?ansicht=beide` schon in der Start-URL) zeigte. Per Debug-Logging nachverfolgt: `replaceState()` aktualisiert den `$page`-Store aus `$app/stores` nicht rechtzeitig synchron — ein Effekt, der `$page.url` als Abhängigkeit liest, sah beim erneuten Lauf teils noch die alte URL und setzte `mode` sofort zurück. Da `replaceState` (im Gegensatz zu `pushState`) ohnehin keinen Browser-Verlaufseintrag erzeugt, gab es für "Vor/Zurück schaltet den Modus mit um" nie einen echten Anwendungsfall — der ganze fortlaufend synchronisierende Effekt wurde ersatzlos entfernt, `mode` liest die URL jetzt nur noch **einmalig** beim Mount (`get(page)`, kein reaktiver Store-Zugriff). Kein Wettlauf mehr möglich, weil es nichts mehr gibt, das sich selbst zurücksetzen könnte.
- **Stationswechsel-Dropdown zu unauffällig**: sah bisher aus wie reiner Überschriften-Text mit winzigem nativem Pfeil. Jetzt als klar erkennbarer Umschalter gestaltet (Rahmen, hinterlegte Fläche, eigener größerer Pfeil).

## Ebene 9 · Infrastruktur & Deployment

- Eigener lokaler Access Point (ggf. mehrere mit gleicher SSID zum Roaming) — kein Internet im kritischen Pfad.
- Server auf handelsüblicher Mini-Hardware (NUC, Raspberry Pi o.Ä.).
- Geräte installieren die App per "Zum Homescreen hinzufügen".

**Stolperfalle Uhrzeit ohne Internet:** Günstige SBCs (v.a. Raspberry Pi ohne Zusatzmodul) haben oft keine batteriegepufferte Echtzeituhr und stellen sich ohne Internetzugang falsch — untergräbt direkt Idempotenz-/Audit-Trail-Zeitstempel aus Ebene 3. Server-Hardware mit echter RTC wählen (die meisten NUCs haben eine), oder expliziten "Uhrzeit vom ersten verbundenen Client übernehmen"-Fallback einbauen.

**Stolperfalle "secure context" — HTTPS ist im lokalen Netz Pflicht, nicht Kür:** Browser sperren zentrale Web-Funktionen aus, wenn die Seite über nacktes `http://` von einer LAN-Adresse geladen wird (nur HTTPS und `localhost` gelten als sicherer Kontext). Betroffen ist ausgerechnet das Fundament dieser Architektur:

| Funktion | Über `http://192.168.x.y` | Konsequenz |
|---|---|---|
| **Service Worker** | nicht verfügbar | Kein App-Shell-Cache → App startet **nicht** ohne Netz (Ebene 1 hinfällig) |
| `crypto.randomUUID()` | nicht verfügbar | Keine Idempotenz-Keys → siehe `src/lib/id.ts` (Fallback via `getRandomValues`, das auch unsicher verfügbar ist) |
| IndexedDB | verfügbar | Outbox-Persistenz funktioniert auch ohne HTTPS |

Der UUID-Teil ist im Code umschifft. Der Service Worker lässt sich **nicht** umschiffen — hier braucht der lokale Server echtes HTTPS. Selbstsignierte Zertifikate funktionieren technisch, verlangen aber, dass auf **jedem** Gerät die eigene CA installiert wird — für ehrenamtliche Helfer am Veranstaltungstag unrealistisch.

**Entschieden und lokal umgesetzt (2026-07-30):** echte Domain (`prosit.moehome.de`, Zone bei Hetzner registriert/verwaltet) + Let's-Encrypt-Zertifikat per DNS-01-Challenge. Ein DNS-`TXT`-Eintrag beweist die Domain-Kontrolle, keine öffentlich erreichbare HTTP-Route am Vereinsheim nötig — passt zur "kein eingehender Zugriff"-Linie aus Ebene 10. Statt acme.sh/certbot: **Caddy** (`infra/Caddyfile`) als Reverse-Proxy vor `apps/web` und `apps/server`, mit dem `caddy-dns/hetzner`-Plugin (v2, spricht die neue Hetzner Cloud DNS API — die alte `dns.hetzner.com`-API wurde im Mai 2026 abgeschaltet, alte DNS-Console-Tokens funktionieren nicht mehr, es braucht einen neuen Cloud-API-Token aus `console.hetzner.com`). Caddy holt/erneuert das Zertifikat vollautomatisch, kein eigener Cronjob/Kopier-Schritt nötig — löst damit auch gleich den zweiten offenen Punkt (Erneuerung bei offline Server) für den lokalen Fall, bei echtem Produktivbetrieb aber weiterhin zu bedenken, falls der Server am Renewal-Tag kein Internet hat.

Ein Origin für beide Server statt zwei Subdomains: `/api/*` geht an Fastify (inkl. SSE unter `/api/events`, `flush_interval -1` gegen Pufferung), alles andere an SvelteKit — macht Requests same-origin, die bestehende CORS-Konfiguration am Server bleibt für den weiterhin möglichen Direkt-LAN-IP-Modus ohne Caddy bestehen. Domain zeigt per A-Record (über die Hetzner Cloud API gesetzt) auf die lokale LAN-IP — von außen nicht auflösbar erreichbar, das ist gewollt.

Verifiziert: `https://prosit.moehome.de` lädt die App, `/api/health` und `/api/events` (SSE) funktionieren, ein kompletter Bestellvorgang (Login → Tisch → Bestellen → Senden) über die echte Domain wurde per Playwright durchgespielt. **Offener Rest:** Der Service-Worker-Test unter dieser HTTPS-Origin zeigt (erwartungsgemäß) noch 0 Registrierungen — `vite-plugin-pwa` registriert den Service Worker nur im Produktionsbuild, nicht im Dev-Server (`vite dev`). Die secure-context-Blockade selbst ist damit strukturell behoben; den eigentlichen Offline-App-Shell-Nutzen zeigt erst ein `vite build` + Serve dieses Builds hinter Caddy, das ist ein separater, noch nicht gemachter Schritt (Ebene 12).

**Backlog, hands-on gemeldet (2026-08-03) — öffentlich erreichbare Demo-Instanz zum Präsentieren:** Es soll möglich sein, das System auf einem gehosteten Server für Vorführzwecke laufen zu lassen (anderen Vereinen/Interessenten zeigen, ohne die lokale Vereinsheim-Hardware aufzubauen). Noch nicht gebaut, aber **kein neuer Architektur-Baustein nötig** — der bestehende Docker-Compose-/Caddy-/Hetzner-DNS-Stack (siehe oben, Ebene 12) läuft schon produktionsnah; er müsste nur auf einer echten Cloud-VPS statt der lokalen LAN-Hardware laufen, mit eigener Subdomain (z. B. `demo.moehome.de`) statt der LAN-IP im A-Record. Zwei Dinge kämen dafür neu dazu:
1. **Ein planmäßiger Reset auf einen sauberen Demo-Datensatz** (z. B. stündlich/täglich per Cronjob: Event truncaten, `db/seed.ts` neu laufen lassen) — sonst degeneriert die Demo mit der Zeit genau wie die geteilte Dev-Datenbank dieses Projekts selbst (Bestand läuft leer, Test-/Vorführdaten häufen sich an; exakt das Symptom, das heute noch die lokale Dev-DB betraf: "Portion Pommes" bei 0 Bestand aus reinem Testverlauf).
2. **Ein bewusst separates "Demo-Fest"-Event**, nicht dasselbe wie der lokale Dev-/Produktivbetrieb — vermeidet, dass Vorführende versehentlich echte Vereinsfest-Daten sehen oder verändern.

Kein zusätzlicher Multi-Tenancy-Bedarf (eine Demo-Instanz reicht), keine echte Auth vorhanden (siehe offener Design-Fork oben) — die Demo-URL sollte daher eher unauffällig/unverlinkt bleiben statt öffentlich beworben, bis es echtes Login gibt.

**Stolperfalle gefunden (2026-08-04) — `.env` gilt auch für `vite dev`, nicht nur für den Produktions-Build:** `apps/web/.env` trug testweise `VITE_API_BASE_URL=https://prosit.moehome.de/api` für den Demo-Build. Vite lädt die einfache `.env` aber für **jeden** Modus, auch für `npm run dev` — nach einem reinen Dev-Server-Neustart zeigte der lokale Browser plötzlich auf die Live-Domain statt `localhost:3000`, lokale E2E-Läufe scheiterten dadurch still (kein Fehler, nur ein dauerhaft hängendes "Lädt…" + "Verbindung instabil", da die Live-Domain aus der Sandbox nicht erreichbar war). Behoben durch Trennung: `VITE_API_BASE_URL` liegt jetzt in `.env.production` (wird nur von `vite build`, nicht von `vite dev`, gelesen), `.env` selbst enthält nur noch modusunabhängige Werte (`PORT` für `npm run start`). Gilt als generelle Regel für dieses Projekt: alles, was **nur** für den Produktions-Build gilt, gehört in `.env.production`, nie in die einfache `.env`.

**Kompression für die Datenübertragung bei schlechtem Netz (hands-on gemeldet 2026-08-04, gebaut):** Antworten (v. a. `GET /stations/:id/open-lines`, wächst über ein langes Fest hinweg unbegrenzt mit allen historischen `fertig`/`storniert`-Zeilen, siehe die dortige Cap-Diskussion oben) sollen datensparsamer übertragen werden, damit die Stations-/Tischansichten auch bei schwachem WLAN responsiv bleiben. Umgesetzt als reine Reverse-Proxy-Einstellung, keine Server-Code-Änderung nötig: `encode zstd gzip` in Caddy (`infra/Caddyfile`), ausgenommen `/api/events` (SSE ist ein offener Dauerstream einzelner kleiner Events — Encoding würde hier nur puffern/verzögern, widerspricht dem `flush_interval -1` für denselben Pfad, ohne nennenswerte Einsparung).

**Gemessene Einsparung (2026-08-04, echte Dev-Payloads über Node `zlib`, exakt derselben Algorithmen wie Caddys `encode`):**

| Endpunkt | Roh | gzip | zstd |
|---|---|---|---|
| `/api/menu` | 2,6 KB | 767 B (−70 %) | 805 B (−69 %) |
| `/api/sitzplan` | 1,2 KB | 469 B (−60 %) | 470 B (−60 %) |
| `/api/stations/:id/open-lines` (Pizza-Ofen) | 6,9 KB | 1,3 KB (−80 %) | 1,4 KB (−80 %) |
| `/api/stations/:id/open-lines` (Küche) | 18,1 KB | 3,0 KB (−83 %) | 3,0 KB (−83 %) |
| `/api/stations/:id/open-lines` (Theke, über Monate angesammelte Testdaten) | 409 KB | 46,0 KB (−89 %) | 45,6 KB (−89 %) |

Der letzte Fall ist genau das Symptom, das diesen Punkt ausgelöst hat: eine über die Zeit gewachsene Station spart am meisten — bestätigt, dass Kompression allein das unbegrenzte Wachstum von `open-lines` schon deutlich abfedert. Ob zusätzlich noch die eigentliche Antwortgröße (z. B. serverseitiges Zeit-/Mengen-Limit auf die Historie) reduziert werden sollte, bleibt eine offene, niedrig priorisierte Nachfrage — mit der jetzigen Kompression kein akuter Bedarf mehr.

**Backlog, gemeldet (2026-08-03) — einfache Backup-Strategie für das komplette System:** Ein Weg, um im schlimmsten Fall (Server-/Hardware-Totalausfall am Veranstaltungstag) schnell auf einem Ersatzgerät weiterarbeiten zu können — Datenbank **und** alle Konfigurationen (Event-Profil aus Ebene 11, sobald vorhanden; bis dahin zumindest die Postgres-Migrationen/Seed-Daten, `.env`/Caddy-/DNS-Konfiguration) regelmäßig auf einen externen Stick oder in einen Cloud-Speicher sichern. Noch nicht entschieden: Automatisch per Cronjob (z. B. `pg_dump` + Konfig-Ordner packen) oder manueller Schritt in der Vorab-Einrichtung (Ebene 11)? Stick, Cloud, oder beides parallel? Bezieht sich auf **Wiederherstellung nach Datenverlust**, ergänzt aber nicht ersetzt die Redundanz aus Ebene 10 (die deckt einen laufenden Ausfall *während* des Fests ab, kein Backup an sich — ein zerstörter Primärknoten repliziert seinen Datenverlust sonst ungebremst auf den Standby).

## Ebene 10 · Redundanz

Aktiv/Passiv-Paar statt Multi-Node-Cluster (unangemessener Aufwand für ein ehrenamtlich betriebenes Zeltfest). Ein Touchpanel-PC kann der aktive Server sein, ein zweiter (Touchpanel oder dediziert) steht als heißer Standby.

```mermaid
flowchart TB
  C["Kellner-PWAs & Stations-Displays<br/>sprechen nur EINE feste Adresse an"]
  VIP{{"Virtuelle IP"}}
  C --> VIP
  VIP --> AA
  subgraph A["Node A - aktiver Server"]
    AA["API + SSE"]
    PA[("Postgres: primary")]
    AA --- PA
  end
  subgraph B["Node B - Hot Standby"]
    AB["API + SSE (wartet)"]
    PB[("Postgres: Replikat")]
    AB --- PB
  end
  PA -.->|"WAL-Streaming, laufend"| PB
  A -.->|"Herzschlag ~1x/Sek., eigene Verbindung"| B
  B -->|"Ausfall erkannt: VIP übernehmen + Postgres befördern"| VIP
```

Bausteine: `keepalived` (VRRP) für die virtuelle IP, Postgres-Streaming-Replikation, ein kleines Promote-Skript. Failover ist für Clients ununterscheidbar von einem kurzen WLAN-Aussetzer — Outbox und SSE-Reconnect fangen das ohne neue Client-Logik ab.

**Split-Brain (2 Knoten):** Herzschlag über eigene Verbindung (nicht das Gäste-WLAN), Reachability-Check gegen eine dritte bekannte Adresse (z.B. Access Point) vor der Übernahme. Ein dritter Zeugen-Knoten wäre die wasserdichte Variante, kein Muss.

**Netzwerk-Redundanz — Cloud-Relay statt VPN, nur im optionalen Hybrid-Modus:** Für Kellner außerhalb der WLAN-Reichweite: selbst betriebener Relay-Server (z.B. via `frp`), zu dem der lokale Server *ausgehend* tunnelt (kein Port-Forwarding/DynDNS am Vereinsheim-Router nötig) — nur wenn ein Event explizit mit Hybrid-Modus angelegt ist (Standard: aus). Fallback-Geräte versuchen nach lokalem Backoff das Relay als zweiten Kandidaten-Endpunkt; Idempotenz/Outbox sind transportunabhängig. Relay speichert nichts, reine Durchleitung. **Konsequenz:** JWT braucht dann eine echte, kurze Ablaufzeit statt gar keiner.

## Ebene 11 · Vorab-Einrichtung

**Event-Profil**, ein exportierbares/importierbares Profil: Speisekarte inkl. Zutaten + Start-Lagerbestand, Räume & Tische, Ausgabestellen mit geplanter Drucker-Zuordnung, Personalliste, Hybrid-Modus an/aus. Für Folgeveranstaltungen: Profil klonen statt neu aufbauen.

**Geräte-Pairing:** PIN/QR-Code-Kopplungsdialog + Rollenauswahl aus vorher angelegter Liste (Kellner, Ausgabestelle, Server-Standby) — kein IT-Fachwissen vor Ort nötig.

**Drucker-Zuordnung:** Planung vorab in der Verwaltung, physische Kopplung zwangsläufig erst vor Ort — rein lokaler Schritt (Ebene 8).

**Geräte-Übersicht:** aus dem SSE-Signal abgeleitete Live-Liste aller gekoppelten Geräte (Rolle, Online-Status) — ersetzt das alte separate Tool "Spider".

**Unter der GUI:** Event-Profil liegt als schlichter, versionierbarer Dateisatz vor, GUI bleibt Standardweg mit Server-seitiger Validierung beim Import (fängt Duplicate-IDs, Encoding-Fehler etc. ab, die eine von Hand gepflegte Datei nicht selbst merkt).

## Ebene 12 · Deployment

**Endgeräte:** Update passiert von selbst — PWA/Service-Worker aktualisiert sich beim nächsten Laden, kein Gerät einzeln anfassen.

**Server:** Die Redundanz-Ebene ist gleichzeitig der Update-Mechanismus — Standby zuerst aktualisieren, dann Rollentausch (Failover bewusst statt ungeplant ausgelöst). Kein separates Wartungsfenster nötig. Deployment pro Knoten: Docker Compose, Update = `docker compose pull && docker compose up -d`.

**Betriebssystem:** Linux für die Server-Knoten (nativer Fit für `keepalived`/Postgres-Replikation/Docker, keine Windows-Update-Überraschung mitten im Fest). Touchpanel-Endgeräte sind technisch offen (nur Browser im Kioskmodus) — Windows-Touchpanels funktionieren genauso gut, Entscheidung darf sich an vorhandener/günstigster Hardware orientieren; bei freier Wahl spricht dasselbe Argument wie beim Server für Linux im Kioskmodus.

## Abgleich mit einem realen System: minlux Bassist

Screenshots, HAR-Netzwerkmitschnitte und das komplette Benutzerhandbuch eines vergleichbaren, im Einsatz befindlichen Systems (minlux Bassist) wurden ausgewertet.

**Bestätigt:**
- Ausgabestellen als schlichte Konfigurationsliste (`{id, name, printer}`).
- Zutaten-Modell inkl. des im Handbuch explizit vorgeführten Denkfehlers (unabhängiger Bestand pro Kombiprodukt statt Minimum über Zutaten → Über-/Unterverkauf).
- Remote-Support verbindet sich selbst nach außen (Smartphone-Hotspot oder Support-URL) statt eingehenden Zugriff zu erlauben — dieselbe Grundidee wie das Cloud-Relay in Ebene 10.
- Login bewusst simpel (`{userid, password:"", view}` → Token) — "welches Personal bin ich", kein Kassen-Login.

**Bewusst nicht übernommen:**
- Fehlende Idempotenz: Bestell-API nummeriert Positionen nur lokal pro Anfrage durch (`id: 0,1,2…`, reset bei jeder neuen Anfrage). Verlorene Server-Antwort → Retry dupliziert die Bestellung.
- Ein Fehlerdialog für zwei verschiedene Probleme: "wurden nicht übernommen" sowohl bei Netzfehler als auch bei Ausverkauft — genau die Unterscheidung, die `Wartend` vs. `Abgelehnt` (Ebene 1) bewusst trifft.

## Ausfallszenarien — Testliste

| Szenario | Verhalten |
|---|---|
| WLAN bricht mitten beim Senden ab | Bestellung steht in der Outbox, Zustand `Wartend`, automatischer Retry bei `online` |
| App stürzt ab / Gerät geht aus | Outbox liegt in IndexedDB, wird beim nächsten Start weiter abgearbeitet |
| Server-Antwort geht verloren, Bestellung kam an | Retry mit gleicher Client-ID, Server liefert bestehendes ACK — keine Duplizierung |
| Server wird kurz neugestartet | Backoff, automatischer Retry, kein manuelles Eingreifen |
| Bondrucker offline | Bestellung längst bestätigt, Druckauftrag wartet separat |
| Bon an der Station verschlampt | Druck-Button jederzeit aktiv, Nachdruck als Zeitstempel-Verlauf |
| Zwei Kellner bestellen gleichzeitig das letzte Stück | Server entscheidet atomar: einer `gebucht`, einer `ausverkauft` |
| Server-Hardware fällt komplett aus | Standby übernimmt VIP + Postgres-Rolle in Sekunden, für Geräte wie ein WLAN-Aussetzer |
| Kellner außerhalb der WLAN-Reichweite | Bei Hybrid-Modus: Fallback über Cloud-Relay als zweiter Kandidaten-Endpunkt |
| Lokaler Server verliert Internet (Hybrid-Modus aktiv) | Relay-Tunnel bricht ab, lokales WLAN funktioniert unverändert weiter |

## Tech-Stack

Bei ~20-30 Bestellungen/Minute und ~20 gleichzeitig aktiven Kellner-Geräten ist Performance bei keiner ernstzunehmenden Stack-Wahl das Kriterium. Entscheidend: Einfachheit für ein Projekt ohne großes Dauerpflege-Team.

| Rolle | Wahl | Warum |
|---|---|---|
| Frontend | SvelteKit + Vite | Wenig Boilerplate, kleine Bundles, einfaches reaktives Modell für den Outbox-Zustand |
| Offline-Schicht | Workbox + IndexedDB (`idb`) | Etablierte Bausteine statt Eigenbau für Service-Worker-Lifecycle |
| Backend | Node.js + TypeScript + Fastify | Eine Sprache für Front-/Backend, TypeScript erzwingt Vertragsdisziplin für Idempotenz-/Audit-Trail-Schema |
| Datenbank | Postgres | Wegen Streaming-Replikation (Ebene 10) |

**Testen — die Ausfallszenario-Tabelle ist die Testliste:**

1. **Unit-Tests** (Vitest): Idempotenz-Deduplizierung, Zutaten-Minimum-Berechnung, Outbox-Zustandsautomat.
2. **Integrationstests** gegen echte Postgres-Instanz: Race Condition auf letzte verfügbare Einheit gezielt provozieren, exakt eine erfolgreiche Buchung erwarten.
3. **Härtetests** auf echtem Zwei-Knoten-Aufbau, seltener ausgeführt (vor jedem Fest): Primärknoten hart abschalten während laufender Bestellung, SSE-Verbindung kappen.

## Bewusst weggelassen

Kassenfunktionen, TSE-Anbindung und Bonpflicht, NFC-Login. Ebenso draußen: die alten OrderSprinter-Zusatzmodule Reservierung, Feedback/Bewertung, Zeiterfassung und Aufgabenverwaltung.

Diese Architektur deckt ausschließlich ein robustes Bestell-, Küchen- und Thekensystem ab — genau der Teil, der beim Vereinsfest tatsächlich unter Netzwerklast steht.
