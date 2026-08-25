# PROSIT — Benutzerhandbuch

Für alle, die mit PROSIT auf dem Fest arbeiten: Bedienung, Ausgabe, Kasse und Verwaltung.

Dieses Handbuch erklärt die Bedienung. Wie das System innen funktioniert, steht im
[technischen Handbuch](handbuch-technik.md).

> Die Bilder stammen aus dem Testsystem. Namen, Tische und Mengen sind dort Beispiele — auf dem Fest
> steht euer eigenes Fest drin.

## Inhalt

1. [Anmelden](#1-anmelden)
2. [Bestellen](#2-bestellen)
3. [Meine Bestellungen](#3-meine-bestellungen)
4. [Wenn ein Artikel ausverkauft ist](#4-wenn-ein-artikel-ausverkauft-ist)
5. [Arbeiten ohne Netz](#5-arbeiten-ohne-netz)
6. [Bezahlen](#6-bezahlen)
7. [An der Ausgabe](#7-an-der-ausgabe)
8. [Die POS-Kasse](#8-die-pos-kasse)
9. [Verwaltung](#9-verwaltung)
10. [Wenn etwas klemmt](#10-wenn-etwas-klemmt)

---

## 1. Anmelden

![Anmeldung](bilder/01-anmeldung.png)

Zwei Angaben, mehr nicht:

1. **Personal** — dein Name aus der Liste.
2. **Ansicht** — womit du gleich arbeitest: *Bedienung*, *Ausgabestelle* oder *Verwaltung*.

Dann **Einloggen**. Das Gerät merkt sich die Auswahl; beim nächsten Öffnen bist du gleich wieder da.

Die Ansicht lässt sich jederzeit über das **Menü** (☰ rechts unten) wechseln. Dort steht auch die
**Versionsnummer** des Stands, der gerade auf dem Gerät läuft.

Um Updates musst du dich **nicht kümmern**: Die App fragt von selbst nach, sobald sie wieder
Verbindung hat, und lädt einen neuen Stand — aber erst, wenn du gerade keine Bestellung offen hast.
Mitten im Tippen passiert nie etwas.

## 2. Bestellen

### Tisch wählen

![Tischauswahl](bilder/02-tischauswahl.png)

Oben schaltest du zwischen **Tischliste** und **Zahlenfeld** um — beide führen zum selben Ziel:

- **Tischliste**: durchblättern und antippen. Die Reiter darüber (*Festzelt*, *Biergarten*) sind die
  Räume.
- **Zahlenfeld**: Tischnummer direkt eintippen. Schneller, wenn du die Nummer weißt.

Womit die Auswahl **öffnet**, stellt die Verwaltung ein.

In jeder Zeile steht rechts, was an diesem Tisch los ist:

| Anzeige | Bedeutung |
|---|---|
| *„12 in Arbeit"* | So viele Positionen sind bestellt, aber noch nicht ausgegeben. |
| **€** (orangefarbener Kreis) | An diesem Tisch ist noch etwas offen. |
| nichts | Nichts offen, nichts in Arbeit. |

Die **ganze Zeile** ist ein Knopf — du musst nicht den Namen treffen.

### Artikel auswählen

![Speisekarte](bilder/03-speisekarte.png)

Antippen legt in den Warenkorb. Mehrfach antippen erhöht die Menge.

Steht unter einem Artikel **„nur noch 3×"**, wird es knapp — das ist der letzte bekannte Bestand.
Ohne Netz kann diese Angabe veraltet sein.

Ist die Einstellung **Geschätzte Zubereitungsdauer an der Kachel zeigen** eingeschaltet (Verwaltung
→ Event, Default aus), steht bei Artikeln mit ausreichend Erfahrungswert zusätzlich **„dauert
normalerweise ~X Min"** — praktisch, wenn der Gast schon beim Bestellen fragt, statt erst danach in
*Meine Bestellungen* nachzusehen. Die Zahl berücksichtigt, wie viel gerade an der zuständigen
Ausgabestelle wartet — bei Rückstau steigt sie entsprechend.

Zu jeder Position lässt sich eine **Anmerkung** hinterlegen (»ohne Zwiebeln«). Häufig genutzte
Anmerkungen merkt sich das Gerät und schlägt sie beim nächsten Mal vor.

### Absenden

![Warenkorb](bilder/04-warenkorb.png)

Im **Warenkorb** prüfst du die Bestellung und schickst sie mit **Bestellung senden** ab.

**Was dann passiert, ist der wichtigste Punkt dieses Handbuchs:** Die Bestellung wird zuerst **auf
dem Gerät** gespeichert und erst danach zum Server geschickt. Wenn das Netz gerade weg ist, ist die
Bestellung trotzdem sicher — sie geht raus, sobald wieder Verbindung da ist. Du kannst weiterarbeiten.

## 3. Meine Bestellungen

![Meine Bestellungen](bilder/05-meine-bestellungen.png)

Diese Seite hat drei Bereiche, von oben nach unten:

**1. Was noch offen ist.** Ganz oben stehen Bestellungen, die das Gerät noch nicht losgeworden ist,
und alles, was deine Aufmerksamkeit braucht. Steht dort **„✓ Alles gesendet — keine offenen
Bestellungen"**, ist alles beim Server angekommen.

| Zustand | Bedeutung | Was du tun musst |
|---|---|---|
| **Wartend** | Liegt auf dem Gerät, das Netz fehlt gerade. | Nichts. Es geht von allein raus. |
| **Übertragen** | Gerade unterwegs zum Server. | Nichts. |
| **Bestätigt** | Der Server hat sie angenommen, die Ausgabe sieht sie. | Nichts. |
| **Abgelehnt** | Etwas war ausverkauft. | **Handeln** — siehe nächster Abschnitt. |

Direkt nach dem Absenden erscheint die **gerade abgeschickte** Bestellung ganz oben, damit du ohne
Scrollen siehst, dass sie angekommen ist.

**2. Rückerstattung offen.** Ein rot umrandeter Kasten sammelt Positionen, die **storniert wurden,
aber schon bezahlt waren**, mit dem Betrag je Position und der Summe. Hast du das Geld
herausgegeben, quittierst du das mit **zurückgegeben** — dann verschwindet die Zeile. So geht kein
Rückgeld unter, nur weil gerade viel los war.

**3. Verlauf.** Darunter stehen deine Positionen mit ihrem Stand an der Ausgabe:

| Kennzeichnung | Bedeutung |
|---|---|
| **wartet auf Bearbeitung** | Die Ausgabe hat sie, aber noch nicht begonnen. |
| **fertig – bitte abholen** | Fertig zubereitet, kann geholt werden. |
| *wartet 12 Min · dauert normalerweise ~8 Min* | Wartezeit und Erfahrungswert — hilfreich, wenn der Gast fragt. |
| *schon an der Station · nur stornierbar* | Zu weit fortgeschritten zum Ändern; **stornieren** geht noch. |
| **✓ bezahlt** / **✓ 2/4 bezahlt** | Schon (teilweise) kassiert — praktisch, um vor dem nächsten Kassieren nachzusehen. |

Zwei Filter-Knöpfe zeigen den **aktuellen** Zustand, nicht die Wirkung des nächsten Tipps —
*„Fertige ausgeblendet"* heißt: sie sind gerade nicht zu sehen, ein Tipp holt sie zurück
(*„Fertige eingeblendet"*). Genauso für *„Bezahlte aus-/eingeblendet"*. Standardmäßig sind beide
aktiv, weil das für dich die interessanten Fälle übrig lässt: noch in Bearbeitung **und** noch
nicht bezahlt. Eine Position verschwindet dabei erst, wenn **beide** Filter gleichzeitig
zutreffen — eine bereits kassierte, aber noch nicht zubereitete Position (Sofortabrechnung)
bleibt also sichtbar, solange sie noch nicht fertig ist, und umgekehrt. Über die Auswahl rechts
filterst du zusätzlich auf einen einzelnen Tisch.

## 4. Wenn ein Artikel ausverkauft ist

Sobald der Server eine Position ablehnt, poppt ein **Popup „Leider ausverkauft"** auf — direkt im
Moment der Ablehnung, egal wo du gerade bist. Der Gedanke dahinter: In diesem Moment stehst du meist
noch beim Gast und kannst ihn sofort fragen, statt es erst später in „Meine Bestellungen"
nachzuholen.

Je betroffener Position stehen dir drei Wege offen:

- **Ersatz wählen** — direkt aus dem Popup heraus ein anderes Produkt aussuchen. Der Ersatz landet in
  **derselben** Bestellung und läuft mit dem Rest zusammen zur Ausgabe.
- **Ersatzlos, erledigt** — der Gast bekommt die Position nicht, der Fall ist damit abgeschlossen.
- **Später entscheiden** — schiebt die Entscheidung auf. Bewusst **nicht** „OK": Es ist ja nichts in
  Ordnung. Die Bestellung bleibt mit Warnung in **Meine Bestellungen** stehen, bis du dich
  entscheidest.

Der Rest der Bestellung ist von alldem nicht betroffen und läuft ganz normal weiter — es ist nie die
ganze Bestellung verloren, immer nur die eine Position.

**War die Position schon bezahlt**, zeigt PROSIT dir den **Betrag, der zurückzuerstatten ist** —
damit an der Kasse niemand rechnen muss.

## 5. Arbeiten ohne Netz

![Ohne Netz](bilder/15-offline.png)

Fällt das WLAN aus, erscheint oben ein Hinweisstreifen. Über **„Was heißt das gerade?"** bekommst du
an jeder Stelle im Klartext erklärt, was in dieser Ansicht gerade gilt.

**Das geht weiter:**

- Bestellungen aufnehmen und absenden — sie warten auf dem Gerät.
- Die Speisekarte ansehen.
- Deine eigenen Bestellungen ansehen.

**Das geht nicht:**

- Aktuelle Bestände sehen — was angezeigt wird, ist der letzte bekannte Stand. Ein Artikel kann
  inzwischen ausverkauft sein.
- Bezahlen.
- Bestellungen anderer Bedienungen sehen.

**Wichtig:** Nichts geht verloren. Sobald das Netz zurück ist, laufen die wartenden Bestellungen von
allein raus. Du musst nichts erneut eingeben — und solltest es auch nicht.

## 6. Bezahlen

Bezahlt wird über den Tisch: Tisch öffnen, **Bezahlen**.

- Du kannst **einzelne Positionen** oder **Teilmengen** kassieren. Vier Bier, zwei davon zahlen — das
  ist ein gültiger Zwischenstand, der Rest bleibt offen.
- Der **Restbetrag** steht immer sichtbar.
- Je nach Einstellung erscheint die Option **Rückgeld als Trinkgeld** oder eine **Rückfrage vor dem
  Kassieren**.

Ist **Sofortabrechnung** eingeschaltet, wird direkt beim Bestellen kassiert — ein Schritt statt zwei.

## 7. An der Ausgabe

![Ausgabestelle wählen](bilder/06-stationswahl.png)

Nach dem Anmelden als *Ausgabestelle* wählst du deine Station: Theke, Küche, Grill.

![Ausgabe](bilder/07-ausgabe.png)

Die Ansicht hat zwei Listen:

- **Offene Bestellungen** (links) — nach Tisch sortiert. Das ist die Sicht fürs Austragen: Was gehört
  zusammen?
- **Insgesamt herzustellen** (rechts) — alles zusammengezählt. Das ist die Sicht fürs Zubereiten:
  Wie viele Currywürste brauche ich jetzt?

Sortieren lässt sich nach **Wartezeit**, **Anzahl** oder **Name**.

### Abarbeiten

In der rechten Liste („Insgesamt herzustellen") gibt es an jeder Zeile zwei Knöpfe:

- **1×** schließt die älteste Einheit ab.
- **alle** schließt die ganze Menge ab.

Beides druckt zugleich den Bon und räumt die Position aus der Liste.

In der linken Liste („Offene Bestellungen") steht neben jedem Tisch ebenfalls ein **alle** — dort
bedeutet es: alle Positionen **dieses Tisches** auf einmal. Der Knopf heißt in beiden Listen gleich,
weil er beide Male dasselbe tut: alles abschließen, was in dieser Zeile steht. Worauf sich das
bezieht, sagt die Zeile — links ein Tisch, rechts ein Artikel.

Rot markierte Wartezeiten sind Positionen, die zu lange stehen. **Direktverkauf** ist orange
hervorgehoben — dort steht ein Gast davor und wartet, während eine Tischbestellung erst noch
ausgetragen wird.

Ein Hinweisstreifen meldet **Bons, die nie gedruckt wurden**: Sie waren zu lange unterwegs und kommen
nicht mehr von allein. Die Positionen gelten trotzdem als abgearbeitet — es rauscht also nach einer
Störung nicht der Rückstau einer ganzen Stunde auf Papier heraus.

### Auf dem Handy

![Ausgabe auf dem Handy](bilder/08-ausgabe-handy.png)

Auf schmalen Geräten passen nicht beide Listen nebeneinander. Dort schaltest du oben zwischen
**Nach Tisch** und **Insgesamt** um.

## 8. Die POS-Kasse

![POS-Kasse](bilder/09-kasse.png)

Der Verkauf über den Tresen, ohne Tisch: Artikel antippen, kassieren, fertig.

Je nach Einstellung werden dabei **Abholscheine** gedruckt — entweder einer je Ausgabestelle (jede
bekommt nur ihre Positionen) oder ein einzelner Bon über die ganze Bestellung.

## 9. Verwaltung

![Verwaltung](bilder/10-verwaltung.png)

Die Verwaltung ist der Einrichtungsbereich. Ist ein **PIN** gesetzt, fragt sie bei jedem frischen
Seitenaufruf danach.

Auf jeder Seite mit einem Speichern-Knopf erscheint bei jeder Änderung unten eine Leiste
**„Ungespeicherte Änderungen"**, sobald etwas vom gespeicherten Stand abweicht — samt Speichern-Knopf,
egal von welcher Scrollposition aus. Versuchst du wegzunavigieren oder das Fenster zu schließen,
fragt PROSIT extra nach, statt die Änderung stillschweigend zu verwerfen.

### Speisekarte

![Speisekarte in der Verwaltung](bilder/14-speisekarte-verwaltung.png)

Kategorien und Artikel anlegen, Preise pflegen, Reihenfolge festlegen. Unter **Zuordnung** legst du
fest, welche Ausgabestelle welchen Artikel herstellt — daraus ergibt sich, wo eine Bestellung
auftaucht.

Bestände hängen an **Zutaten**, nicht am fertigen Gericht: Eine Bratwurst im Brötchen verbraucht eine
Wurst und ein Brötchen. Wer keinen Bestand führen will (Fassbier), lässt das Feld leer.

### Bon-Layout

![Bon-Editor](bilder/11-bon-editor.png)

Der Bon wird aus **Bausteinen** zusammengeklickt. Links die Liste, rechts die Vorschau — sie zeigt
sofort, wie das Papier aussieht.

Bausteine hinzufügen, mit **↑ ↓** verschieben, mit **✕** entfernen. Zur Auswahl stehen unter anderem
Tisch, Artikel, Anmerkung, Preis, Kennung, Bestell- und Druckzeit, freier Text, Trennlinie,
Leerzeile — sowie **QR-Code** und **Strichcode**.

Je Baustein einstellbar:

| Einstellung | Wirkung auf dem Papier |
|---|---|
| Größe | Normal, Groß, Sehr groß |
| Fett | Kräftigere Schrift |
| Ausrichtung | Links, Mittig, Rechts |
| Unterstrichen | Einfach oder dick |
| Invers | Weiß auf Schwarz — die auffälligste Hervorhebung |
| Doppeldruck | Etwas kräftiger als fett |
| Schriftart | A (breit) oder B (schmal, mehr Zeichen je Zeile) |

![Bon-Vorschau](bilder/12-bon-vorschau.png)

**QR-Code und Strichcode** verschlüsseln ohne weiteres Zutun die Bon-Kennung — der Abholschein lässt
sich damit einscannen statt abtippen. Trägst du einen eigenen Text ein, wird stattdessen der
verschlüsselt (etwa eine Internetadresse). Der Strichcode kann nur Ziffern, Großbuchstaben und
`-.$/+%`; alles andere wird weggelassen.

**Papierbreite** (58 oder 80 mm) und **Schriftart des Geräts** stehen getrennt darüber — sie
beschreiben den Drucker, nicht das Layout, und bestimmen unter anderem die Länge der Trennlinien.

Änderungen wirken erst nach **Speichern**. Die Vorschau zeigt sie schon vorher.

### Event

Hier stehen die Schalter, die vorher in Abschnitt 6/7 nur als „je nach Einstellung" erwähnt wurden —
sie gelten **event-weit**, für alle Tische/Geräte gleichzeitig, nicht mehr pro Gerät oder Tisch:

| Einstellung | Wirkung |
|---|---|
| Sofortabrechnung | Zahldialog poppt nach jeder gesendeten Bestellung automatisch auf. |
| Rückgeld darf als Trinkgeld verbucht werden | Blendet im Zahldialog die Option „Gast lässt das Rückgeld als Trinkgeld da" ein. |
| Bestätigung vor dem Kassieren | Rückfrage mit dem Betrag vor „Als bezahlt markieren" — gegen Fehltipps. |
| Kurze Halte-Pause vor dem Nachrücken | Verzögert, dass eine abgeschlossene Position in „Offene Bestellungen" (Ausgabe) sofort verschwindet. |
| Unbedruckte Positionen bleiben sichtbar | Eine Position bleibt sichtbar, bis ihr Bon bestätigt gedruckt ist — sonst verschwindet sie sofort, egal ob wirklich Papier kam. |
| Direktverkauf (Bon-Verkauf) | Blendet die POS-Kasse in der Bedienung ein. |
| Direktverkäufe zuerst abarbeiten | Direktverkäufe gehen an der Ausgabe vor Tischbestellungen, bei sonst gleichem Eingang. |
| Tischauswahl öffnet mit | Tischliste oder Zahlenfeld als Standard — der jeweils andere Weg bleibt erreichbar. |
| Geschätzte Zubereitungsdauer zeigen | Blendet an der Artikel-Kachel eine grobe Wartezeit ein, wo genug Erfahrungswerte vorliegen. |
| Ausverkauftes trotzdem bestellbar | Bucht trotz zu geringem Bestand — der Bestand läuft dann ins Negative als Hinweis für die Nachzählung. |

Ein neu angelegtes Event startet mit Sofortabrechnung, Bestätigung vor dem Kassieren und der
Halte-Pause **bereits eingeschaltet** — die übrigen Schalter bleiben aus, bis du sie bewusst setzt.

### Drucker

![Drucker](bilder/13b-drucker.png)

Hier steht, **ob die Drucker leben**. Je Drucker:

- **Anbindung** — *Netzwerkdrucker (Server druckt direkt)* mit Adresse und Port, *Lokaler Druck-Agent
  (USB)* für Drucker, die an einem Rechner hängen, oder *manuell* (der Auftrag wartet auf
  Bestätigung).
- **Zuletzt aktiv: vor …** — das Lebenszeichen. Steht dort eine große Zahl, meldet sich das Gerät
  nicht mehr.
- Ein **Fehlertext**, falls der letzte Versuch schiefging.
- **„377 zu alt, nicht gedruckt"** — Aufträge, die so lange lagen, dass sie verfallen sind. Das ist
  Absicht: Nach einer längeren Störung soll nicht der Rückstau einer ganzen Stunde auf Papier
  herausrauschen.

Mit **Testdruck** schickst du einen Beispielbon — der schnellste Weg zu prüfen, ob Papier, Kabel und
Einstellung stimmen. **Warteschlange anzeigen** zeigt, was gerade ansteht.

Ein Drucker kann von **mehreren Ausgabestellen gemeinsam** genutzt werden — weise dazu einfach
mehreren Stationen denselben Drucker zu.

Bleibt ein Auftrag hängen, ist die Reihenfolge fast immer dieselbe: Drucker an? Papier drin? Netz da?
Danach löst sich der Rückstau von selbst.

### Geräte

![Geräte](bilder/13-geraete.png)

Wer gerade mit dem Server verbunden ist — die Bediengeräte im Saal, nicht die Drucker. Je Gerät
stehen Name, Rolle, Browser und das letzte Lebenszeichen; das eigene ist als **dieses Gerät**
markiert.

Die Liste entsteht aus den laufenden Verbindungen. Ein Gerät wechselt von selbst auf **weg**, wenn es
ausgeht oder das WLAN verliert, und bleibt danach noch eine Weile mit Zeitstempel stehen. Praktisch,
um vor Ort die Frage zu beantworten: „Hängt das Tablet an Tisch 12 noch drin?"

### Personal

Wer mitarbeitet und was diese Person darf: die **Rolle** (Bedienung/Ausgabestelle/Verwaltung)
schlägt beim Anmelden nur die Startansicht vor — was jemand tatsächlich öffnen darf, steht in den
**Häkchen** darunter, weil dieselbe Person am Fest oft an mehreren Stellen aushilft.

Bei **POS-Kasse** und **Verwaltung** lässt sich zusätzlich ein **PIN** hinterlegen — er wird nur
abgefragt, wenn diese Person genau diese Ansicht öffnet, und nur einmal pro Sitzung am Gerät (ein
frischer Seitenaufruf fragt wieder). Ohne hinterlegten PIN wird nichts gefragt. Der PIN wird nie
angezeigt, nur ob einer gesetzt ist.

### Auswertung und Sicherung

Unter **Auswertung** stehen Mengen, Erlöse und Kasseneingänge.

Unter **Sicherung** gibt es vier unabhängige Dinge:

- **Konfiguration exportieren/importieren** — Speisekarte, Räume, Stationen, Personal und
  Bon-Layout als Datei, zum Übertragen auf ein anderes System oder als Startpunkt fürs nächste
  Fest. Ohne Bestellhistorie.
- **Vollständige Datenbank-Sicherung** — ein exakter Schnappschuss inklusive Bestellhistorie und
  Zahlungen, für den Fall eines Totalausfalls. **Lade sie herunter und bewahre sie woanders
  auf** — eine Sicherung, die auf demselben Rechner liegt, hilft genau bei den Ausfällen nicht,
  für die man sie anlegt.
- **Datenbank wiederherstellen** — spielt eine solche Sicherungsdatei auf DIESEM System ein.
  Ersetzt wirklich alles, deshalb nur für ein frisches, leeres System gedacht: Gibt es hier schon
  eine Bestellung, wird abgelehnt.
- **Transaktionsprotokoll und Server-Log** — zwei herunterladbare Protokolle für den Debug-Fall.
  Das Transaktionsprotokoll zeigt, wer was getan hat (bestellt, storniert, bezahlt, …) — meist der
  hilfreichere erste Blick bei einer Reklamation. Das Server-Log zeigt technische Ereignisse.

## 10. Wenn etwas klemmt

| Beobachtung | Was los ist | Was zu tun ist |
|---|---|---|
| Oben steht „Verbindung instabil" | Das Gerät hat gerade kein Netz. | Weiterarbeiten. Bestellungen gehen von allein raus. |
| Bestellung steht auf **Wartend** | Sie liegt auf dem Gerät und wartet aufs Netz. | Nichts. **Nicht** erneut eingeben. |
| Bestellung ist **Abgelehnt** | Etwas war ausverkauft. | Stornieren oder Ersatz buchen. |
| Es kommt kein Bon | Drucker aus, kein Papier, oder kein Netz. | Verwaltung → Geräte ansehen: Steht dort ein Fehler? Dann Drucker prüfen. |
| „Bons wurden nie gedruckt" | Aufträge lagen zu lange und sind verfallen. | Nichts weiter — die Positionen gelten als erledigt. Ursache am Drucker beheben. |
| Zahlen sehen veraltet aus | Das Gerät war offline. | Kurz warten, bis die Verbindung wieder steht. |
| Die App zeigt einen alten Stand | Sie holt sich den neuen selbst, sobald Verbindung da ist und keine Bestellung offen ist. | Warenkorb leeren oder absenden, kurz warten. Hilft das nicht: App schließen und neu öffnen. |
| Ausgabeliste zeigt nichts | Falsche Ausgabestelle gewählt, oder es ist wirklich nichts offen. | Oben links die Station prüfen. |
