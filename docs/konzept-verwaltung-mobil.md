# Verwaltung auf Handy und Desktop – Befund und Lösungsansätze

Stand 2026-12-16. Umsetzung erst nach der Weihnachtsfeier (19.12.2026),
zusammen mit dem Umbau der Speisekarten-Einstellung (siehe
[merkliste.md](merkliste.md), Mockup vom 14.12.).

## Befund

Durchgesehen in der Entwicklungsversion bei 375 px Breite (iPhone-Größe) und
bei 1280 px, alle elf Verwaltungsseiten, mit Demodaten.

| Seite | Problem auf dem Handy |
|---|---|
| **Speisekarte** | **Artikelnamen verschwinden ganz.** Jede Zeile hat Preis, Bestand und vier Knöpfe zu je 48 px (↑ ↓ ✎ ✕). Das sind über 300 px fester Breite, der Name (`flex: 1; min-width: 0`) schrumpft auf null. Bei Artikeln „aus Zutaten“ ragt der Löschknopf rechts aus dem Bild (Seite 433 statt 375 px breit). Zutatennamen werden abgeschnitten („Bitter Lem…“, „Schnitzel (…“). |
| **Personal** | Namen abgeschnitten („Christo…“), weil Bearbeiten, PIN, PIN-Löschen und Löschen in derselben Zeile stehen. |
| **Räume & Tische** | „Tisch anlegen“ quetscht Raum, Nummer und Alias nebeneinander, Platzhalter abgeschnitten („Tischnumme“, „…Stammtisc“). |
| **Reiterleiste** | Elf Reiter in einer waagrecht scrollenden Leiste, sichtbar sind 2½. Der aktive Reiter liegt meist außerhalb. Man sieht nicht, wo man ist und was es noch gibt. |
| **Ausgabestellen, Event, Geräte, Auswertung** | Lange Erklärtexte vor dem eigentlichen Inhalt. Bei „Ausgabestellen“ ist der erste Bildschirm nur Text, „Event“ ist 3½ Bildschirme lang. In „Auswertung“ steht ein Entwicklervermerk im Text („hands-on gewünscht, 2026-08-18“). |
| **Bon-Layout** | Bedienbar, aber Bausteine und Vorschau stehen untereinander. Die Wirkung einer Änderung sieht man erst nach weitem Scrollen. |
| Zuordnung, Drucker, Sicherung | In Ordnung. |

Auf dem Desktop funktioniert alles, nutzt die Breite aber kaum: Die
Speisekarte ist eine einzige Spalte über 76 rem, Name links und Knöpfe ganz
rechts weit auseinander.

Messung: Überstand über den rechten Rand nur bei der Speisekarte. Die übrigen
Probleme sind Quetschen und Länge, nicht Überlauf.

## Grundsatzfrage: nur Desktop oder auch Handy?

Empfehlung: **nicht auf Desktop beschränken, sondern nach Aufgabe trennen.**

- **Vorbereitung** (Speisekarte aufbauen, Bon-Layout, Räume und Tische
  anlegen, Personal, Festprofil, Sicherung): macht man in Ruhe am Rechner.
  Auf dem Desktop optimieren, auf dem Handy nur lesbar und für kleine
  Korrekturen bedienbar.
- **Betrieb** (Bestand ändern, Artikel ausverkauft setzen, Preis korrigieren,
  Drucker oder Gerät neu zuordnen, Auswertung ansehen): passiert vor Ort mit
  dem Handy in der Hand. Das muss auf dem Handy erstklassig gehen.

Eine reine Desktop-Verwaltung hieße, dass am Fest jemand zum Notebook laufen
muss, um „Schnitzel aus“ einzutragen. Genau das soll die Verwaltung auf dem
Handy abdecken.

## Lösungsansätze

### 1. Navigation

- **Handy:** Statt der Reiterleiste eine Startseite „Verwaltung“ mit Kacheln
  in drei Gruppen: *Betrieb* (Bestand & Ausverkauft, Auswertung, Geräte,
  Drucker), *Einrichtung* (Speisekarte, Zuordnung, Ausgabestellen,
  Bon-Layout, Räume & Tische, Personal, Event), *System* (Sicherung). Auf den
  Unterseiten oben ein Zurück-Pfeil mit dem Seitennamen.
- **Desktop:** Seitenleiste links mit denselben drei Gruppen, Inhalt rechts.
- Die Gruppen ersetzen die bisherigen Pill-Gruppen in der Reiterleiste.

### 2. Listenzeilen (Speisekarte, Zutaten, Personal, Räume)

- **Zeile antippen = bearbeiten.** Der Bearbeiten-Knopf entfällt, die ganze
  Zeile ist das Ziel.
- **Löschen in den Bearbeiten-Dialog** (unten, rot, mit Rückfrage). Spart den
  zweiten Knopf und verhindert versehentliches Löschen am Fest.
- **Sortieren als eigener Modus:** Knopf „Reihenfolge ändern“ je Kategorie,
  erst dann erscheinen Ziehgriffe oder ↑↓. Im Normalbetrieb braucht niemand
  die Pfeile, sie kosten aber auf jeder Zeile 96 px.
  *Geändert 2026-12-22:* Der Ziehgriff steht jetzt immer links an Artikeln
  und Kategorien, hinter dem Knopf fand ihn niemand. Im Modus bleiben die
  Pfeile und „A→Z“.
- **Zweizeilig auf dem Handy:** oben der Name in voller Breite (umbrechen
  statt abschneiden), darunter Preis, Bestand und Hinweise wie „keine
  Ausgabestelle“.
- Übrig bleibt rechts höchstens **ein** Schnellknopf: der Bestand. Den tippt
  man am Fest am häufigsten an.

Allein Punkt 2 behebt den gravierendsten Fehler (unsichtbare Namen) und macht
die Speisekarte zum Werkzeug fürs Fest.

### 3. Erklärtexte

- Je Abschnitt ein Satz sichtbar, der Rest hinter „Mehr dazu“ (aufklappbar)
  oder einem ⓘ.
- Die Erklärung der Bon-Arten auf „Ausgabestellen“ direkt an die Auswahl
  hängen (Text erscheint beim gewählten Modus), nicht als Block davor.
- Entwicklervermerke aus den Oberflächentexten entfernen.

### 4. Formulare und Dialoge

- Auf dem Handy jedes Feld in voller Breite untereinander (Räume: Raum,
  Nummer, Alias, dann Knopf).
- Bearbeiten-Dialoge auf dem Handy als Vollbild-Blatt von unten, mit festem
  Speichern-Knopf unten in Daumenreichweite.

### 5. Desktop besser nutzen

- **Speisekarte:** drei Spalten wie im Mockup vom 14.12. (Kategorien |
  Artikel | Bearbeiten), statt Dialog ein festes Bearbeitungsfeld rechts.
- **Bon-Layout:** Bausteine und Vorschau nebeneinander (gibt es ab 700 px
  schon), auf dem Handy umschaltbar „Bausteine / Vorschau“.
- Lange Einstellungsseiten (Event) zweispaltig ab etwa 900 px.

### 6. Technik

- Gemeinsame Bausteine statt Einzellösungen je Seite: Listenzeile,
  Ausklapp-Hilfe, Vollbild-Blatt.
- Zwei Breitenstufen festlegen: unter 640 px Handy, ab 1024 px Desktop,
  dazwischen Tablet wie Handy mit mehr Luft.
- Automatische Prüfung in der E2E-Suite: jede Verwaltungsseite bei 375 px
  öffnen und melden, wenn etwas über den Rand ragt oder ein Name auf null
  Breite schrumpft. Diese Fehler sind sonst nur auf dem Handy zu sehen.

## Vorschlag zur Reihenfolge

1. Listenzeilen (Punkt 2) für Speisekarte, Zutaten, Personal, Räume. Das
   behebt die unsichtbaren Namen.
2. Navigation (Punkt 1).
3. Speisekarten-Umbau nach Mockup, dabei Desktop-Ansicht (Punkt 5).
4. Erklärtexte, Formulare, Bon-Layout-Umschalter (Punkte 3 und 4).
5. Automatische Breitenprüfung (Punkt 6) von Anfang an mitziehen.

Falls die Speisekarte schon zur Weihnachtsfeier am Handy gebraucht wird
(Bestand oder Preise vor Ort ändern): Eine kleine Übergangslösung wäre, die
Zeile auf schmalen Bildschirmen umbrechen zu lassen (Name oben, Knöpfe
darunter). Das ist eine reine CSS-Änderung in
`speisekarte/+page.svelte`, ohne Migration und ohne Serveränderung.

## Stand der Umsetzung (2026-12-16)

Auf Branch `feature/verwaltung-mobil` umgesetzt: Punkte 1 bis 6. Abweichend
vom Vorschlag oben stehen Erklärtexte ab 1280 px in einer rechten Spalte
„So funktioniert's“ (Mockup „Verwaltung – Hilfetexte“), darunter hinter
einem ⓘ. Feldhinweise im Bon-Layout, in der Auswertung, bei Drucker und
Sicherung genauso per ⓘ; Warnungen bleiben immer sichtbar.
