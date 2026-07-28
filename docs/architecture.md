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

**Bekannte Lücke — Kaltstart offline funktioniert praktisch nicht:** wird die Bedienungs-App neu geöffnet, während gar keine Verbindung besteht, lädt aktuell so gut wie nichts (Sitzplan/Produkte leer, siehe `catalog.svelte.ts`). Hauptursache ist strukturell: Service Worker (und damit App-Shell-Cache) funktionieren über plain-HTTP-auf-LAN gar nicht (Ebene 9, "secure context"-Stolperfalle) — das ist der oben versprochene Offline-Start, der auf der echten Zieldeployment-Art (noch) nicht eingelöst wird. Eine kleinere, schon vor der HTTPS-Lösung machbare Verbesserung wäre, den zuletzt erfolgreich geladenen Katalog (Produkte/Sitzplan/Stationen) client-seitig zwischenzuspeichern (localStorage/IndexedDB) und als veralteten, aber nutzbaren Fallback anzuzeigen, falls der Kaltstart-Fetch fehlschlägt — nicht umgesetzt, nur als machbarer Zwischenschritt notiert.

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

**Backlog, noch nicht entschieden — Teil-Ablehnung ist unschön, besonders offline entstanden:** Ist eine Bestellung mit mehreren Positionen offline entstanden (z. B. ein Gericht ist zwischenzeitlich ausgegangen) und kommt beim Nachsenden mit gemischtem Ergebnis zurück (`gebucht` für einen Teil, `ausverkauft` für den Rest), wirkt die aktuelle UI so, als bliebe nur "alles stornieren" — `outbox.dismiss(orderId)` entfernt die ganze Bestellung, nicht nur die abgelehnte Position. Die erfolgreich gebuchten Positionen sollten erhalten bleiben, nur die ausverkaufte(n) Position(en) müssen vom Kellner bestätigt/entfernt werden. Betrifft `outbox.svelte.ts`/`my-orders`, nicht entschieden wie granular die Outbox-Datenstruktur dafür werden muss.

**Warenkorb bewusst klein halten:** Menge, Name, Preis, Summe — kein Rabatt-/Kombi-/Splitting-Logik. Weniger kann der Kellner unter Zeitdruck falsch bedienen.

**Zahldialog:** "als bezahlt markieren", nicht Kasse. Summe, gerundete Schnellbeträge, ein Bestätigen-Button. Kein Kassenbuch, kein Splitting, keine Zahlungsarten-Matrix.

**Zwei Abrechnungsmodi (Konzept, noch nicht umgesetzt):** Standard ist ein laufender Tab pro Tisch — bezahlt wird am Ende, der Zahldialog wird manuell aus der Bestellstatus-Ansicht heraus geöffnet. Optional lässt sich ein Tisch auf **Sofortabrechnung** stellen (Flag am Tisch, vergleichbar einem Bassist-Muster): Direkt nach dem Absenden einer Bestellung poppt derselbe Zahldialog automatisch auf, bevor die Bedienung zum nächsten Tisch weiterzieht — passend für Stehbereiche/Verkaufsstände ohne feste Tischzuordnung. Beide Modi teilen sich einen Zahldialog, unterscheiden sich nur im *Zeitpunkt*, zu dem er erscheint. Schema-seitig bereits als `tables.billing_mode` vorgesehen (siehe Ebene 5), UI/Flow selbst folgt als eigener Schritt.

**Tischauswahl per Nummer statt Scrollen:** Nummernfeld mit numerischer Tastatur neben der Raum-/Tischliste. Voraussetzung: Tischnummern sind **eventweit eindeutig**, nicht nur pro Raum (Festlegung beim Anlegen des Sitzplans, Ebene 11). Namentliche Tische (z.B. "Stammtisch") bleiben über die normale Liste erreichbar.

**Eigene, tischübergreifende Übersicht für den Kellner:** alle eigenen offenen Positionen über alle Tische hinweg, sortiert nach Wartezeit, Umschalter "nur meine" / "alle". Priorisieren (rückt an der Station vor) und Stornieren möglich — ein Storno verschwindet an der Station nie kommentarlos, sondern bleibt sichtbar mit `storniert`-Markierung.

**Backlog, noch nicht entschieden — zuletzt getätigte Bestellungen in "Meine Bestellungen":** aktuell zeigt dieser Screen ausschließlich die Outbox, und die entfernt eine Bestellung ca. 2 Sekunden nach Bestätigung (die Outbox ist bewusst nur für *ausstehende* Sync-Zustände gedacht, kein Verlauf) — dadurch wirkt der Screen fast immer leer, obwohl die Bedienung durchaus noch mal nachsehen will "was habe ich zuletzt bestellt". Zwei Wege, nicht entschieden: (a) die Outbox selbst länger behalten lassen — bricht mit ihrem bisher bewusst minimalen/transienten Design; oder (b) der Screen fragt zusätzlich den Server nach den letzten eigenen Bestellungen (gefiltert auf den Namen, wie beim "nur meine"-Umschalter oben) — architektonisch sauberer, weil es auch nach App-Neustart oder auf einem zweiten Gerät noch etwas zeigt, während die Outbox rein lokal und flüchtig ist. Tendenz zu (b), aber nicht festgelegt.

Zusätzlich angedacht: den Screen in zwei Bereiche unterteilen — Bestellungen, bei denen der Kellner etwas tun muss (dazu zählen explizit auch noch nicht rausgegangene, also `Wartend`, nicht nur `Abgelehnt`), getrennt von reiner Information. Passt zusammen mit der Teil-Ablehnung oben.

**Bestellstatus pro Tisch einsehbar:** Fragt ein Gast "wo bleibt meine Bestellung?", muss die Bedienung ohne Umweg über die Küche antworten können. Am Tisch selbst gibt es daher neben "Bestellen" einen Umschalter "Status": Liste aller Bestellungen dieses Tisches mit Status je Position (`in der Warteschlange` / `wird zubereitet` / `fertig – bitte abholen` / `serviert`) und laufender Wartezeit, plus Umschalter "nur meine" / "alle" (welche Bedienung was bestellt hat, steht bei jeder Bestellung dabei). Auflösung ist bewusst pro Position, nicht pro Bestellung — Bier steht nach zwei Minuten, das Schnitzel erst nach zwanzig, und genau das will die Bedienung dem Gast sagen können. Sobald eine Position abgeholt ist, markiert die Bedienung sie hier als `serviert`.

**Backlog — drei offene Verbesserungen an dieser Ansicht, nicht umgesetzt:**
- **Intelligente Sortierung:** noch nicht abgeschlossene Positionen sollen oben stehen, für einen schnellen Überblick — aktuell keine Sortierung, Positionen erscheinen in Bestellreihenfolge. Dieselbe Dringlichkeits-Logik, die an der Station schon existiert (`compareByUrgency`), fehlt hier noch.
- **Statustexte überdenken:** `"in der Warteschlange"` ist uneindeutig (Warteschlange wovon/wo?). Noch keine bessere Formulierung festgelegt.
- **Zeiten auf Abruf:** wann eine Position welchen Zustand erreicht hat (bestellt/gestartet/fertig/serviert), einsehbar auf Nachfrage — hilfreich bei "wo bleibt mein Essen, ich warte doch schon ewig". Die Zeitstempel selbst existieren serverseitig bereits vollständig (`order_lines.started_at`/`finished_at`/`served_at`, Ebene 3 Audit-Trail) und werden schon jetzt an den Client ausgeliefert (`ServerLine.startedAt`/`finishedAt`/`servedAt`) — es fehlt nur die Anzeige dafür, keine neuen Daten nötig.

**Änderungsfenster nach dem Absenden — Stornieren statt Live-Bearbeiten:** Eine abgeschickte Bestellung lässt sich nicht nachträglich in-place ändern (falscher Preis, falsche Menge), sondern nur stornieren — dieselbe einfache Aktion deckt sowohl "Kellner korrigiert einen Tippfehler" als auch "Gast hat's sich anders überlegt" ab, keine zwei verschiedenen Mechanismen nötig. Was sich je nach Station unterscheidet, ist nicht *ob* stornierbar ist, sondern *wie sichtbar*:

- **Freigabeverzögerung (`release_delay_seconds`) pro Station** (Ebene 7): Vor Ablauf dieser Frist ist eine Position für die zuständige Station schlicht noch nicht sichtbar — ein Storno in diesem Fenster verschwindet spurlos, die Station hat nie etwas davon mitbekommen. Nach Ablauf ist die Position sichtbar, und ein Storno bleibt dort mit `storniert`-Markierung stehen (nie kommentarlos, siehe oben).
- **`release_delay_seconds = 0`** heißt sofort sichtbar — direkte Entsprechung zu OrderSprinters Arbeitsablauf-Modus "Nur Arbeitsbons" (dort: Bon druckt sofort; ein Entfernen danach löst automatisch einen gedruckten Storno-Bon aus). Typisch für den Ausschank.
- **`release_delay_seconds > 0`** gibt der Bedienung ein echtes Zeitfenster zum Korrigieren, bevor die Küche etwas sieht — das ist neu gegenüber OrderSprinter (dessen "nur digital"-Modus kennt kein Zeitfenster, Positionen bleiben dort einfach unbegrenzt lange frei editierbar/löschbar, solange niemand draufschaut).

Ein Storno gibt serverseitig atomar den Bestand zurück (derselbe Zutaten-Traversal wie beim Buchen, Ebene 3/6), aber nur für Positionen, die tatsächlich `gebucht` waren — eine `ausverkauft`-Position hatte nie etwas dekrementiert.

**Verbindungsstatus & hängende Bestellungen:** Zwei Eskalationsstufen statt einer einzigen Warnung, **tischübergreifend sichtbar** über das (bedienung)-Bottom-Nav-Layout (nicht nur auf dem gerade offenen Tisch, sonst übersieht die Bedienung es beim nächsten Tisch):
- **Sofort, unaufdringlich:** kleiner Hinweis ("! Verbindung instabil"), sobald `navigator.onLine` false ist **oder** eine Outbox-Bestellung einen echten fehlgeschlagenen Versuch hinter sich hat (`attempts > 0`) — deckt beide Fälle ab: "WLAN weg" (von `onLine` erkannt) und "WLAN da, Server nicht erreichbar" (nur über echte fehlgeschlagene Requests erkennbar, `onLine` bleibt dabei true).
- **Nach einer Frist** (Standard 10 Minuten, aktuell eine feste Konstante `STUCK_ORDER_WARNING_MS` — noch nicht per UI konfigurierbar): wenn die älteste noch `Wartend`-Bestellung in der Outbox diese Frist überschreitet, eine deutliche Warnung mit Wartezeit in Minuten.

Umgesetzt in `apps/web/src/lib/connectionStatus.svelte.ts` (Statushaltung) + `components/ConnectionBanner.svelte` (Anzeige), eingehängt im `(bedienung)/+layout.svelte` oberhalb des Seiteninhalts. Verwandt, aber eigenständig von der stationsseitigen Staleness-Warnung (Ebene 7, dort fest "> 1 Minute", stationsbezogen) — hier geht es um konkret hängengebliebene Bestellungen aus Kellnersicht.

Der leere Zustand von "Meine Bestellungen" nutzt denselben Online-Status: **"✓ Alles gesendet"**, wenn online und nichts offen ist, statt einer nichtssagenden Leermeldung — und ein expliziter Hinweis, wenn die Verbindung gerade unterbrochen ist, dass der leere Zustand deshalb nicht sicher aktuell ist.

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

**Backlog, noch nicht entschieden — Bestand beim Bestellen sichtbar machen:** aktuell zeigt der Produktpicker nur `verfügbar`/`ausgegraut` (boolescher Wert aus `GET /menu`), keine Stückzahl. Gewünscht: der Kellner soll schon beim Bestellen sehen, wie oft ein Gericht noch bestellbar ist — zumindest eine Warnung, wenn es knapp wird (z. B. Bestand unter einem Schwellwert). Braucht eine Erweiterung von `GET /menu` um den tatsächlichen `min()`-Bestand statt nur des booleschen Werts, plus eine UI-Entscheidung, ab wann "knapp" ist und wie aufdringlich die Warnung sein soll.

## Ebene 7 · Ausgabestellen

Anzahl der Ausgabestellen (Küche, Bar 1, Bar 2, Grillstand, …) ist Konfiguration, kein Codepfad. Jede Zutat wird einer oder mehreren Stationen zugeordnet; Bestellungen werden automatisch aufgeteilt und nur an zuständige Stationen geroutet.

Jede Station trägt außerdem eine **Freigabeverzögerung** (`release_delay_seconds`, Standard 0) — das Änderungsfenster aus Ebene 1: 0 bei einer Theke mit Sofortdruck (OrderSprinter-Äquivalent "Nur Arbeitsbons"), ein paar Sekunden/Minuten bei einer Küche, die der Bedienung Zeit zum Korrigieren geben soll, bevor überhaupt etwas dort ankommt.

Positionen werden **nach Gericht gruppiert** angezeigt ("2× Schnitzel mit Pommes" statt vier Einzelzeilen).

**Zwei Ansichten, ein Bildschirm oder zwei:**
- **Tischweise, nach Wartezeit sortiert** (am längsten wartende Bestellung oben): Bestellungen gruppiert pro Tisch — für die Essensausgabe, dort zählt, was zusammengehört und rausmuss.
- **Gesamtübersicht pro Produkt**, aggregiert über alle offenen Bestellungen dieser Station ("7× Currywurst mit Pommes"), unabhängig vom Tisch — für alle, die am Herd/Grill stehen und die Gesamtmenge brauchen, nicht die Tischzuordnung.

Beide Teile laufen von derselben Datengrundlage, aber flexibel anzeigbar: nebeneinander im Splitscreen an einem Bildschirm (kleine Station), oder als zwei eigenständige, einzeln aufrufbare Routen für zwei physisch getrennte Bildschirme (Essensausgabe / Kochstationen). Bestätigtes Muster aus dem Bassist-Vergleich (dortiger Vollbild-Umschalter zwischen beiden Teilen) — hier von Anfang an als zwei unabhängig aufrufbare Ansichten gedacht, nicht nur als Anzeige-Toggle.

**Backlog — vier offene Punkte an den Stationsansichten, nicht umgesetzt:**
- **Kellner-Zuordnung auch hier sichtbar:** wer welche Position bestellt hat, soll nicht nur in der Tischansicht (Ebene 1) stehen, sondern auch an Küchen-/Stationsansichten — muss korrekt bleiben, wenn zwei Bedienungen gleichzeitig offene Bestellungen am selben Tisch haben (nicht einfach "der letzte gewinnt"). Die Info soll außerdem auf den gedruckten Bon (Ebene 8).
- **"Tisch fertig" in die rechte Spalte:** aktuell vermutlich im Kopfbereich der linken (tischweisen) Spalte — bei vielen offenen Bestellungen wird diese Spalte lang, der Button scrollt aus dem sichtbaren Bereich. Layout-Fix in `StationOpenOrders.svelte`.
- **Abarbeiten direkt aus "Insgesamt herzustellen":** aktuell rein lesend (`StationSummary.svelte`). Gewünscht: von dort aus Positionen abarbeiten können, wobei immer die älteste zuerst dran ist (FIFO über die aggregierten Positionen), inklusive "alle auf einmal abarbeiten" und Rückgängig — dieselben Fähigkeiten, die die tischweise Ansicht schon hat, nur von der aggregierten Seite aus bedient.
- **Aber:** die Gesamtansicht ist eigentlich als reine **Infoanzeige für einen entfernten Monitor** gedacht (große Schrift, bildschirmfüllend, zum Ablesen aus Distanz, nicht zum Antippen) — steht in Spannung zum vorigen Punkt. Nicht aufgelöst, ob/wie beides zusammenpasst (z. B. zwei Varianten der Gesamtansicht: eine reine Fernanzeige, eine bedienbare) — beim Umsetzen klären, nicht vorher entschieden.

Ein gedruckter Bon sperrt den Druck-Button nicht — sichtbarer Verlauf (`gedruckt 19:42 · erneut gedruckt 19:47`) statt Sperre. Eine abgeschlossene Position lässt sich per **Rückgängig** zurückholen, landet an ihrer ursprünglichen Warteposition.

**Staleness-Warnung:** Keine frischen Daten seit >1 Minute → Hintergrund färbt sich auffällig. Ergänzt die stille Reconnect-Logik um ein lautes Warnsignal genau dort, wo es sonst niemand bemerkt.

**Neue Bestellung fällt sofort auf:** Trifft über SSE (Ebene 4) eine neue Bestellung ein, reicht eine still aktualisierte Liste nicht — an einem lauten Küchen-/Thekenplatz schaut niemand ständig hin. Kurzes, bewusst auffälliges visuelles Signal (z. B. kurzes Aufblitzen/Pulsieren von Rand oder Hintergrund), das von selbst abklingt — in einer **anderen Farbe/Optik als die Staleness-Warnung**, sonst verwechselt das Personal "neue Bestellung" mit "Verbindung weg".

**Backlog, niedrige Priorität, noch nicht entschieden — Einzel-Abarbeitung gleicher Positionen und der "Start"-Schritt:**

- **Mehrere gleiche Positionen einzeln abarbeitbar:** Aktuell ist eine Bestellzeile mengenbasiert (`order_lines.qty`, z. B. "2× Radler" = eine Zeile) und der ganze Status-Übergang gilt für die Zeile als Ganzes. Werden zwei gleiche Positionen nicht gleichzeitig fertig, sollen sie sich getrennt abarbeiten lassen — mit Folgen für den Bondruck (vermutlich ein Bon pro fertiggestellter Einheit statt einem gemeinsamen). Das ist ein Datenmodell-Thema: entweder Bestellzeilen wirklich pro Einheit führen (Gruppierung dann nur noch fürs Anzeigen, ähnlich dem alten OrderSprinter-Modell mit `neworders`/`group()`/`origidxs`) oder eine Teil-Fertig-Markierung pro Zeile einführen. Nicht entschieden.
- **Nutzen des "Start"-Schritts (offen → in_arbeit) infrage gestellt, workflow-abhängig:** Falls der Bon erst bei Fertigstellung gedruckt wird bzw. die Abarbeitung ohnehin erst am Ende passiert, bringt ein separater "gestartet"-Zwischenschritt keinen erkennbaren Vorteil — "fertig" könnte der einzige Schritt sein. Läuft eine Station dagegen rein digital ohne Bon **und** es gibt einen weiteren Screen, der die Auslieferung/Übergabe der fertigen Waren koordiniert, ist die Unterscheidung "in Arbeit" vs. "noch nicht begonnen" für diesen Screen durchaus relevant. Vermutlich sollte die Anzahl/Bedeutung der Status-Stufen pro Station konfigurierbar sein (ähnlich `print_timing`/`release_delay_seconds`), aber wie genau ist noch offen.

## Ebene 8 · Druck lokal an der Station

Kein zentraler Druck-Server. Ein lokaler Helferprozess auf `localhost` nimmt ESC/POS-Befehle vom Stations-Display entgegen und reicht sie an den angeschlossenen Bondrucker weiter — sobald die Bestellung am Gerät ist, hängt der Druck an nichts mehr, was übers Netz laufen müsste.

Druckzeitpunkt ist **pro Station konfigurierbar**: bei Eintreffen (Küche/Ausschank — sofort mit Zubereitung starten) oder bei Fertigstellung (Abholstelle — Übergabebeleg mit der Ware).

**Backlog, niedrige Priorität — Bon-Konfiguration ist noch eine ganze Baustelle für sich:** bislang nur Druckzeitpunkt und Übertragungsweg (ESC/POS, lokal) festgelegt, nichts zum tatsächlichen Bon-*Inhalt*/Layout. Praxisnotiz: meist Epson-POS-Drucker im Einsatz. Angedacht (ausdrücklich noch nicht wichtig): ein grafischer Editor in der Verwaltung, mit dem sich die Textbausteine eines Bons zusammenklicken lassen (Font-Typ, welche Felder wo, feste Texte) statt eines fest einprogrammierten Layouts. Die Kellner-Zuordnung (siehe Ebene 7) muss auf jeden Fall mit auf den Bon, unabhängig davon, wie die Layout-Frage am Ende gelöst wird.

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

**Entschieden:** echte Domain + Let's-Encrypt-Zertifikat per DNS-01-Challenge über Hetzner DNS (vorhandener Account). Ein DNS-`TXT`-Eintrag beweist die Domain-Kontrolle, keine öffentlich erreichbare HTTP-Route am Vereinsheim nötig — passt zur "kein eingehender Zugriff"-Linie aus Ebene 10. Praktisch z. B. `acme.sh --issue --dns dns_hetzner` oder `certbot` mit einem Hetzner-DNS-Plugin, per Cronjob erneuert (Let's-Encrypt-Zertifikate laufen alle ~90 Tage ab). Internet wird nur für die (Re-)Ausstellung gebraucht, nicht für den Betrieb selbst — genau der Fall aus Ebene 9's Grundannahme "kein Internet im kritischen Pfad". Domain zeigt per A-Record auf die lokale Server-IP (bei Redundanz: auf die virtuelle IP aus Ebene 10) — funktioniert nur *innerhalb* des Festzelt-Netzes, ist nach außen nicht erreichbar, das ist so gewollt. Offen: welcher konkrete Subdomain-Name (Teil der Vorab-Einrichtung, Ebene 11) und wo das Zertifikat erneuert wird, wenn der Server selbst offline ist (Erneuerung z. B. auf einer Nebenmaschine mit Internetzugang, Zertifikat vor dem Fest auf den Server kopieren).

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
