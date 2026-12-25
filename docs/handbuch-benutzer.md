# PROSIT — Benutzerhandbuch

Für alle, die mit PROSIT auf dem Fest arbeiten.

Das Handbuch ist nach **Rollen** sortiert: Such dir den Teil, der zu deiner Aufgabe gehört, und lies
nur den. Teil A gilt für alle, danach kommt je ein Teil für Bedienung, Ausgabe, Kasse und
Verwaltung.

Wie das System innen funktioniert, steht im [technischen Handbuch](handbuch-technik.md).

> Die Bilder stammen aus dem Testsystem. Namen, Tische und Mengen sind dort Beispiele — auf dem Fest
> steht euer eigenes Fest drin.

## Inhalt

**Teil A — für alle**
1. [Anmelden](#1-anmelden)
2. [Das Menü und der Verbindungspunkt](#2-das-menü-und-der-verbindungspunkt)
3. [Arbeiten ohne Netz](#3-arbeiten-ohne-netz)

**Teil B — Bedienung**
4. [Der Ablauf in Kurzform](#4-der-ablauf-in-kurzform)
5. [Tisch wählen](#5-tisch-wählen)
6. [Artikel auswählen](#6-artikel-auswählen)
7. [Zutaten wählen](#7-zutaten-wählen)
8. [Absenden](#8-absenden)
9. [Meine Bestellungen](#9-meine-bestellungen)
10. [Ändern und stornieren](#10-ändern-und-stornieren)
11. [Wenn ein Artikel ausverkauft ist](#11-wenn-ein-artikel-ausverkauft-ist)
12. [Kassieren](#12-kassieren)

**Teil C — Ausgabe**
13. [An der Ausgabestelle](#13-an-der-ausgabestelle)

**Teil D — Kasse**
14. [Die POS-Kasse](#14-die-pos-kasse)

**Teil E — Verwaltung**
15. [Verwaltung](#15-verwaltung)

**Anhang**
16. [Wenn etwas klemmt](#16-wenn-etwas-klemmt)

---

# Teil A — für alle

## 1. Anmelden

### Vorher einmal: zum Startbildschirm hinzufügen

**Auf dem Handy solltest du PROSIT zum Startbildschirm hinzufügen, bevor du loslegst.** Das ist kein
Schönheitsdetail — es ändert, wie sich die App bedienen lässt:

- Die **Bedienleiste unten bleibt immer sichtbar**. Im normalen Browser-Tab schiebt sich Safaris
  eigene Leiste davor, und der Knopf, den du treffen willst, liegt darunter.
- Der **Kopfbereich bleibt stehen**, gescrollt wird nur die Liste darunter. Kein Verrutschen der
  ganzen Seite mehr beim Wischen.
- Kein Adressfeld, das beim Scrollen auf- und zuklappt und dabei den Platz ändert.

**So geht es (iPhone/iPad):** Adresse in **Safari** öffnen → **Teilen** (Kästchen mit Pfeil nach
oben) → **Zum Home-Bildschirm**. Danach immer über das neue Symbol starten, nicht mehr über Safari.
**Android/Chrome:** Menü (⋮) → **App installieren** bzw. **Zum Startbildschirm hinzufügen**.

> **Wichtig beim iPhone:** Füge die **Startseite** hinzu (die Adresse ohne alles dahinter, also
> `http://…:5183/` und nicht `…/tables`). iOS leitet sonst aus der Unterseite ab, was noch zur App
> gehört — und beim Wechsel auf einen anderen Bereich springt plötzlich Safari auf.

Im Browser-Tab funktioniert alles genauso, nur eben mit den Leisten des Browsers dazwischen.

### Anmelden

![Anmeldung](bilder/01-anmeldung.png)

Zwei Angaben, mehr nicht:

1. **Personal** — dein Name aus der Liste.
2. **Ansicht** — womit du gleich arbeitest: *Bedienung*, *Ausgabestelle*, *POS-Kasse* oder
   *Verwaltung*. Angeboten wird nur, wofür du freigeschaltet bist.

Ist für dich ein **PIN** hinterlegt, kommt er gleich hier dazu — nicht erst später beim Öffnen einer
Ansicht.

Dann **Einloggen**. Das Gerät merkt sich die Anmeldung; beim nächsten Öffnen bist du gleich wieder
da.

**Einmal mit Netz muss sein.** Beim allerersten Anmelden auf einem Gerät braucht PROSIT kurz
Verbindung — danach nicht mehr: Dasselbe Gerät meldet dieselbe Person auch ohne WLAN wieder an, und
Bestellen funktioniert offline weiter wie gewohnt. Melde die Geräte deshalb **beim Aufbau** einmal
an, solange das Netz sicher steht, nicht erst wenn die Tore offen sind.

Darunter lässt sich die **Sprache** umstellen: *Deutsch* oder *English*. Vor dem Anmelden folgt
PROSIT der Sprache des Geräts; die Wahl hier gilt für dieses Gerät, bis sich jemand mit einer eigenen
Spracheinstellung anmeldet (siehe Einstellungen).

Unter dem Titel steht ein **Verbindungspunkt** (grün/orange/rot, siehe Abschnitt 2). Steht er auf
**Offline**, ist die Personalliste womöglich veraltet oder leer — dann liegt es am Netz, nicht an
der App.

## 2. Das Menü und der Verbindungspunkt

Das **Menü (☰)** sitzt in **jeder** Ansicht an derselben Stelle: **oben links** in der Kopfzeile.
Direkt daneben der **Verbindungspunkt**.

| Anzeige | Bedeutung |
|---|---|
| **grüner Punkt** | Verbindung zum Server steht. |
| **oranger Punkt** | Die Verbindung wackelt gerade. Alles funktioniert weiter — im Zelt ist das der Normalfall und meist nach ein paar Sekunden vorbei. |
| **roter Punkt + „Offline"** | Keine Verbindung. Bestellen geht weiter, Zahlen nicht. |

Der orange Punkt ist bewusst nur ein Punkt und kein Hinweisstreifen: Ein kurzer WLAN-Hüpfer soll
dir keine Zeile vom Bildschirm wegnehmen. Bleibt es länger als etwa **15 Sekunden** dabei, kommt
zusätzlich der Streifen aus Abschnitt 3 — dann lohnt sich ein Blick.

Im Menü findest du:

- **Ansicht wechseln** — ohne neues Anmelden. Erscheint nur, wenn du für mehr als eine Ansicht
  freigeschaltet bist; sonst wäre es ein Knopf, der zurück auf dieselbe Seite führt.
- **Nachrichten** — kurze Mitteilungen an alle Geräte. Ungelesene zeigt ein Punkt am Menü-Icon.
- **Restmengen** — wie viel von was noch da ist, wenn du kurz nachsehen willst, bevor du einem Gast
  etwas Knappes anbietest.
- **Rundgang** — die geführte Runde durch eine Bestellung, siehe [Abschnitt 4](#4-der-ablauf-in-kurzform).
  Steht nur in der Bedienung und nur, wenn die Verwaltung sie eingeschaltet hat.
- **Einstellungen** — deine persönlichen Vorlieben, siehe unten.
- **Abmelden**.

Unter **Einstellungen** findest du:

- **Sprache** — Deutsch oder English, **für dich persönlich**: Sie wandert mit deiner Anmeldung auf
  jedes Gerät. So kann eine englischsprachige Aushilfe auf Englisch bedienen, während die Küche
  daneben Deutsch sieht. Artikelnamen bleiben, wie sie in der Speisekarte stehen; übersetzt wird die
  Oberfläche. Was auf die Bons gedruckt wird, regelt die [Bon-Sprache](#bon-layout).
- **Schriftgröße** — Klein, Normal, Groß, Sehr groß. Gilt für die ganze App, nicht nur einzelne Texte.
- **Darstellung** — Hell, Dunkel oder wie das Gerät.
- **Bestätigung vor dem Kassieren** / **Tischauswahl öffnet mit** — hier stellst du **für dich
  persönlich** eine andere Wahl ein als den Standard, den die Verwaltung fürs Event vorgibt (siehe
  [Event](#event)). „Automatisch" heißt: kein eigener Wert, es gilt der Event-Standard.
- **Stand dieser App** — die Kennung des Stands, der gerade läuft, **und der Server**, mit dem
  dieses Gerät spricht. Beides zusammen beantwortet die häufigste Frage vor Ort: „Warum sieht das
  Handy da drüben etwas anderes?"

Alle Einstellungen hier gehören **zu dir als Person**, nicht zu diesem einen Gerät — meldest du dich
an einem anderen Tablet an, sind sie auch dort so, wie du sie zuletzt gewählt hast (sobald das Gerät
dabei einmal online war).

Um Updates musst du dich **nicht kümmern**: Die App holt sich einen neuen Stand von selbst, sobald
sie Verbindung hat — aber erst, wenn du gerade keine Bestellung offen hast. Mitten im Tippen
passiert nie etwas.

## 3. Arbeiten ohne Netz

![Ohne Netz](bilder/15-offline.png)

Fällt das WLAN aus, erscheint oben ein Hinweisstreifen. Über **„Was heißt das gerade?"** bekommst du
an jeder Stelle im Klartext erklärt, was in **dieser** Ansicht gerade gilt.

Der Streifen kommt **gestaffelt**, damit er nicht bei jedem Wackler im Weg ist:

| Lage | Punkt | Streifen |
|---|---|---|
| Netz ist ganz weg | rot | sofort |
| Verbindung wackelt | orange | erst nach etwa 15 Sekunden |
| Alles in Ordnung | grün | nie |

Die Bedienleiste am unteren Rand bleibt dabei immer vollständig sichtbar — der Streifen schiebt sie
nicht mehr aus dem Bild.

**Das geht weiter:**

- Bestellungen aufnehmen und absenden — sie warten auf dem Gerät.
- Die Speisekarte ansehen.
- Deine eigenen Bestellungen ansehen.

**Das geht nicht:**

- Aktuelle Bestände sehen — was angezeigt wird, ist der letzte bekannte Stand. Ein Artikel kann
  inzwischen ausverkauft sein.
- Kassieren.
- Bestellungen anderer Bedienungen sehen.

**Wichtig:** Nichts geht verloren. Sobald das Netz zurück ist, laufen die wartenden Bestellungen von
allein raus. Du musst nichts erneut eingeben — und solltest es auch nicht.

---

# Teil B — Bedienung

## 4. Der Ablauf in Kurzform

1. **Tisch** wählen.
2. **Artikel** antippen — sie landen im Warenkorb.
3. **Bestellung senden**.
4. Bei Sofortabrechnung: gleich **kassieren**.
5. Später: in **Meine Bestellungen** nachsehen, was noch offen ist.

Unten stehen dauerhaft zwei Knöpfe: **Tische** und **Meine Bestellungen**. Am zweiten zeigen kleine
Zeichen, ob dort etwas auf dich wartet — siehe [Abschnitt 9](#9-meine-bestellungen).

### Lieber einmal selbst machen: der Rundgang

Wenn du PROSIT zum ersten Mal in der Hand hast, nimm den **Rundgang**. Er steht beim ersten Öffnen
der Tischliste als Angebot über der Liste („Neu hier?") und danach dauerhaft im **Menü (☰)**.

Er führt dich Schritt für Schritt durch genau den Ablauf, der oben in fünf Zeilen steht: Ein
Scheinwerfer zeigt auf den nächsten Knopf — er **pulsiert**, wenn du dort tippen sollst —, ein kurzer
Text sagt, was dort passiert, und **du tippst selbst**. Weiter geht es, sobald du die Sache gemacht
hast; bei einem reinen Erklärschritt mit **Weiter**.

Zwei Dinge musst du dabei nicht beachten:

- **Der Erklärtext steht dir nicht im Weg.** Sobald du irgendwo in der App tippst, klappt er von
  allein auf eine Zeile zusammen, in der nur noch steht, was zu tun ist. Mit dem **Pfeil** holst du
  ihn wieder hervor.
- **Die Beispiele stehen fest da.** Wo der Rundgang etwas an der Tischliste oder an „Gerade abgeschickt" erklärt, zeigt er ein Beispiel in der Sprechblase selbst -- du musst nicht darauf hoffen, dass an deinem Tisch gerade etwas los ist.
- **Ist die Sofortabrechnung an,** geht der Zahldialog nach dem Absenden von allein auf und füllt den ganzen Bildschirm. Der Rundgang zeigt dann auf das Kreuz oben rechts; kassieren musst du zum Üben nichts.
- **Verdrücken kannst du dich nicht.** Der Rundgang richtet sich danach, was wirklich auf dem
  Bildschirm ist: Machst du den Warenkorb wieder zu oder gehst zurück zur Tischliste, geht er
  einfach mit. Du musst nichts „richtig" treffen, damit es weitergeht.
Abbrechen kannst du jederzeit oben rechts — es kommt noch eine kurze Rückfrage, in der auch steht,
wo du den Rundgang wiederfindest. **Überspringen** gibt es ebenfalls, wenn du eine Aufgabe nicht
selbst machen willst.

> **Das ist echt.** Es gibt keinen Übungsmodus: Was du im Rundgang bestellst, ist eine richtige
> Bestellung — sie erscheint an der Ausgabestelle, geht vom Bestand ab und wird unter Umständen
> gedruckt. Deshalb räumt der vorletzte Schritt sie wieder auf und zeigt dir dabei gleich, wie
> **Stornieren** geht. Sag am besten vorher kurz an der Ausgabe Bescheid.

Ob es den Rundgang gibt, stellt die Verwaltung ein (siehe [Event](#event)) — am laufenden Fest
schaltet man ihn vielleicht lieber ab.

## 5. Tisch wählen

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

## 6. Artikel auswählen

![Speisekarte](bilder/03-speisekarte.png)

Antippen legt in den Warenkorb. Mehrfach antippen erhöht die Menge.

Steht unter einem Artikel **„nur noch 3×"**, wird es knapp — das ist der letzte bekannte Bestand.
Ohne Netz kann diese Angabe veraltet sein.

Ist die Einstellung **Geschätzte Zubereitungsdauer an der Kachel zeigen** eingeschaltet (Verwaltung
→ Event, Default aus), steht bei Artikeln mit ausreichend Erfahrungswert zusätzlich **„dauert
normalerweise ~X Min"** — praktisch, wenn der Gast schon beim Bestellen fragt. Die Zahl
berücksichtigt, wie viel gerade an der zuständigen Ausgabestelle wartet: Bei Rückstau steigt sie.

Zu jeder Position lässt sich eine **Anmerkung** hinterlegen (»ohne Zwiebeln«). Häufig genutzte
Anmerkungen merkt sich das Gerät und schlägt sie beim nächsten Mal vor — **bis zu drei zum
jeweiligen Artikel** und **bis zu drei allgemeine**. Die artikelbezogenen stehen oben: Bei der
Bratwurst willst du »ohne Senf« vorgeschlagen bekommen, nicht »ohne Eis« vom Cocktail. Die Liste
bleibt dadurch kurz genug, um sie mit einem Blick zu erfassen.

**Betrifft die Anmerkung nur eine Einheit?** Hast du eine Position mehrfach im Warenkorb (»3×
Bratwurst«) und trägst eine Anmerkung ein, gilt sie standardmäßig für **eine** davon — die Position
teilt sich dann in »1× Bratwurst ohne Senf« und »2× Bratwurst«, der Knopf heißt entsprechend **„Für
1 übernehmen"**. Das ist der häufigere Fall: Meist will genau ein Gast am Tisch etwas anders.
Schaltest du **„Nur eine Einheit mit diesen Angaben abspalten"** aus, gilt die Anmerkung für alle
drei. Bei einer Position mit Menge 1 taucht der Schalter gar nicht erst auf — dort gäbe es nichts
abzuspalten.

## 7. Zutaten wählen

Manche Artikel haben **Zutaten nach Wahl** — zum Beispiel ein Longdrink, ein Cocktail oder
ein Baukasten-Snack, bei denen erst am Tisch feststeht, was hineinkommt. Sie landen **nicht** direkt
im Warenkorb: Beim Antippen geht ein Fenster auf, in dem du die Zutaten wählst.

- **Zutaten antippen.** Jede Zutat aus der hinterlegten Liste lässt sich wählen. **Mehrfach tippen**
  macht daraus »2×« (doppelter Wodka). Mit **−** nimmst du wieder zurück.
- Eine Zutat, die **aus** ist, lässt sich nicht wählen. Wird sie **knapp**, steht „noch 2" daneben —
  dann weißt du es, bevor du dem Gast etwas zusagst.
- **Zusatz (frei)** ist ein Freitextfeld für alles, was in keiner Liste steht: »wenig Eis«, »extra
  Limette«. Auch hier schlägt das Gerät zuletzt Verwendetes vor.
- Unten steht die Zusammenstellung noch einmal im Klartext, dann **In den Warenkorb**.

Der **Preis ist der des Artikels** und ändert sich durch die Zutaten nicht — was ein »Cocktail«
kostet, legt die Verwaltung fest.

**Mindestens eine Zutat ist Pflicht.** Ein Artikel ohne Angabe wäre für die Ausgabe nur ein Name auf
dem Bon. Wer nur eine Anmerkung braucht, nimmt einen normalen Artikel mit Anmerkung.

Zwei **unterschiedlich** zusammengestellte Artikel bleiben getrennte Zeilen — im Warenkorb, auf dem Bon und
in der Rechnung. Die Zutaten stehen überall dabei, sonst wären zwei »Cocktail« nicht auseinander zu
halten. Zwei **gleich** zusammengestellte werden zusammengezählt.

Die gewählten Zutaten ziehen ganz normal vom **Bestand** ab: 2× Wodka bucht zwei Wodka aus.

## 8. Absenden

![Warenkorb](bilder/04-warenkorb.png)

Im **Warenkorb** prüfst du die Bestellung und schickst sie mit **Bestellung senden** ab.

**Was dann passiert, ist der wichtigste Punkt dieses Handbuchs:** Die Bestellung wird zuerst **auf
dem Gerät** gespeichert und erst danach zum Server geschickt. Wenn das Netz gerade weg ist, ist die
Bestellung trotzdem sicher — sie geht raus, sobald wieder Verbindung da ist. Du kannst weiterarbeiten.

Der Knopf sperrt sich währenddessen selbst und heißt kurz **„Wird gesendet …"**. Ein zweiter Tipp
kann also keine zweite, gleiche Bestellung auslösen.

Danach springt die App **zurück zur Tischauswahl** (Liste oder Zahlenfeld), unten steht kurz
**„Abgeschickt: Tisch …"**. So bestellst du am nächsten Tisch nicht aus Versehen weiter auf den
vorigen. Mit **Sofortabrechnung** geht zuerst der Zahldialog auf; zurück geht es, sobald du kassiert
oder den Dialog geschlossen hast. Ob ein Auftrag wirklich angekommen ist, zeigt weiterhin das Zeichen
an **Meine Bestellungen**.

Ist der Rücksprung in der Verwaltung ausgeschaltet, bleibt die App am Tisch und springt nach oben
zur Bestätigung **„Gerade abgeschickt"**.

**Tisch verlassen, ohne abzuschicken?** Liegt noch etwas im Warenkorb, fragt die App nach:
**Abschicken**, **Verwerfen** oder **Zurück zum Tisch**. Ein angefangener Warenkorb übersteht ein
Neuladen der App (bis etwa 15 Minuten still). Ist er älter, steht oben am Tisch „Angefangener
Warenkorb von 19:42 …" mit **Übernehmen** / **Verwerfen** — er landet nicht mehr unbemerkt in einer
neuen Bestellung. Beim Abmelden, beim Wechsel der Person und bei einem neuen Fest werden
angefangene Warenkörbe gelöscht.

**Apricotfarbene Kopfzeile mit dem Schild „Kein Produktivsystem"?** Dann bist du in
der Übungs- oder Vorführ-App. **Was du dort bestellst, kommt nicht in der Küche an.** Am Fest die
richtige App öffnen.

## 9. Meine Bestellungen

![Meine Bestellungen](bilder/05-meine-bestellungen.png)

Am Knopf **Meine Bestellungen** unten zeigen kleine Zeichen, ob dort etwas auf dich wartet:

| Zeichen | Bedeutung |
|---|---|
| **Zahl** (orange) | So viele Bestellungen sind noch nicht beim Server — oder brauchen eine Entscheidung. |
| **€** (rot) | Unbezahlte Position, obwohl Sofortabrechnung läuft. |
| **↩** (rot) | Offene Rückerstattung: storniert, aber schon bezahlt. |
| **Uhr** (grau) | Positionen sind noch in Zubereitung. Reine Information. |

Die Seite selbst hat drei Bereiche:

**1. Noch offen — direkt abrechnen.** Ganz oben stehen deine Tische mit offenem Betrag, jeder mit
einem **Abrechnen**-Knopf, der direkt in den Zahldialog dieses Tisches führt. Das spart den Umweg
über die Tischliste und das Wiederfinden des richtigen Tisches.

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
| *schon an der Ausgabestelle · nur stornierbar* | Zu weit fortgeschritten zum Ändern; **stornieren** geht noch. |
| **✓ bezahlt** / **✓ 2/4 bezahlt** | Schon (teilweise) kassiert. |

Noch nicht gesendete Bestellungen stehen mit ihrem Zustand dabei:

| Zustand | Bedeutung | Was du tun musst |
|---|---|---|
| **Wartend** | Liegt auf dem Gerät, das Netz fehlt gerade. | Nichts. Es geht von allein raus. |
| **Übertragen** | Gerade unterwegs zum Server. | Nichts. |
| **Bestätigt** | Der Server hat sie angenommen, die Ausgabe sieht sie. | Nichts. |
| **Abgelehnt** | Etwas war ausverkauft. | **Handeln** — siehe [Abschnitt 11](#11-wenn-ein-artikel-ausverkauft-ist). |
| **wartet auf Anmeldung** | Die Anmeldung ist abgelaufen. | Neu anmelden. Danach geht die Bestellung **von selbst** raus — nichts erneut eingeben. |

Zwei Filter-Knöpfe zeigen den **aktuellen** Zustand, nicht die Wirkung des nächsten Tipps —
*„Fertige ausgeblendet"* heißt: sie sind gerade nicht zu sehen, ein Tipp holt sie zurück. Genauso
für *„Bezahlte aus-/eingeblendet"*. Standardmäßig sind beide aktiv, weil das die für dich
interessanten Fälle übrig lässt. Eine Position verschwindet erst, wenn **beide** Filter zutreffen —
eine bereits kassierte, aber noch nicht zubereitete Position bleibt also sichtbar. Über die Auswahl
rechts filterst du zusätzlich auf einen einzelnen Tisch.

## 10. Ändern und stornieren

Solange eine Position **noch nicht an der Ausgabestelle sichtbar** ist, lässt sie sich ändern
(Anmerkung, und — falls freigeschaltet — der Preis) — das Zeitfenster dafür stellt die Verwaltung je
Ausgabestelle ein. Danach steht *„schon an der Ausgabestelle · nur stornierbar"*: Ändern geht nicht mehr,
**stornieren** schon.

Das **Preisfeld** ist standardmäßig **gar nicht da**. Es erscheint erst, wenn in der Verwaltung
*Preis pro Position darf angepasst werden* eingeschaltet ist (Verwaltung → Event). Wo das Feld nicht
gebraucht wird, soll es auch nicht zum Vertippen einladen.

Jede Stornierung fragt vorher nach. War die Position schon bezahlt, steht der **zurückzugebende
Betrag** in der Abfrage — das ist der Moment, in dem jemand ans Portemonnaie denken muss.

**Mehrere gleiche Positionen auf einmal:** Stehen mehrere Einheiten desselben Artikels zusammengefasst
in einer Zeile (»3× Bier«), führt der **stornieren**-Knopf an dieser Zeile zu einer Auswahl: Du
hakst genau die Einheiten an, die zurückgehen sollen, und bestätigst mit **„2 stornieren"**. Je
Einheit siehst du dabei ihre Kennung, ihren Stand und — falls zutreffend — dass sie schon bezahlt
wurde. Der häufige Fall ist ja der Teilrückzug (»zwei davon zurück«), nicht das komplette
Zurücknehmen.

Über **Alle N auswählen** geht es trotzdem in einem Griff, wenn wirklich alles zurück soll.

## 11. Wenn ein Artikel ausverkauft ist

Sobald der Server eine Position ablehnt, poppt ein **Popup „Leider ausverkauft"** auf — direkt im
Moment der Ablehnung, egal wo du gerade bist. Der Gedanke dahinter: In diesem Moment stehst du meist
noch beim Gast und kannst ihn sofort fragen, statt es erst später nachzuholen.

Je betroffener Position stehen dir drei Wege offen:

- **Ersatz wählen** — direkt aus dem Popup heraus einen anderen Artikel aussuchen. Der Ersatz landet in
  **derselben** Bestellung und läuft mit dem Rest zusammen zur Ausgabe.
- **Ersatzlos, erledigt** — der Gast bekommt die Position nicht, der Fall ist abgeschlossen.
- **Später entscheiden** — schiebt die Entscheidung auf. Bewusst **nicht** „OK": Es ist ja nichts in
  Ordnung. Die Bestellung bleibt mit Warnung in **Meine Bestellungen** stehen.

Der Rest der Bestellung läuft ganz normal weiter — es ist nie die ganze Bestellung verloren, immer
nur die eine Position.

**War die Position schon bezahlt**, zeigt PROSIT dir den **Betrag, der zurückzuerstatten ist**.

Bei einem Artikel mit **Zutaten nach Wahl** wird eine Zutat knapp: Ist sie leer, lässt sie sich beim Wählen
gar nicht erst antippen — die Ablehnung nach dem Absenden bleibt damit meist aus.

## 12. Kassieren

Kassiert wird über den Tisch: Tisch öffnen und **Bezahlen** — oder direkt über **Noch offen —
direkt abrechnen** in *Meine Bestellungen*.

- Du kannst **einzelne Positionen** oder **Teilmengen** kassieren. Vier Bier, zwei davon zahlen — das
  ist ein gültiger Zwischenstand, der Rest bleibt offen.
- Ein Tipp auf die **Summenzeile** wählt alles auf einmal aus; ein zweiter Tipp hebt die Auswahl
  wieder auf.
- Der **Restbetrag** steht immer sichtbar. Über **erhalten** rechnet PROSIT das Rückgeld aus.
- Je nach Einstellung erscheint die Option **Rückgeld als Trinkgeld** oder eine **Rückfrage vor dem
  Kassieren**. Die Rückfrage listet klein darunter auf, **welche Artikel** jetzt abgerechnet werden —
  damit du vor dem Bestätigen siehst, worum es geht.

Ist **Sofortabrechnung** eingeschaltet, öffnet sich der Zahldialog automatisch nach jeder gesendeten
Bestellung — ein Schritt statt zwei.

**Ohne Netz kann nicht kassiert werden.** Der Zahldialog sagt das dann deutlich: Der
Verbindungspunkt in seiner Kopfzeile steht auf **Offline**, und statt einer technischen
Fehlermeldung steht dort »Keine Verbindung zum Server — Abrechnen ist pausiert, bis die Rechnung
wieder geladen werden konnte«.

**Gerade abgeschickte Bestellungen**, die noch nicht beim Server sind, erscheinen im Zahldialog in
einem eigenen Kasten mit dem Hinweis, dass sie noch unterwegs sind — je Bestellung mit Uhrzeit,
Positionen und Summe. Abrechnen lassen sie sich erst, wenn sie gebucht sind; aber du siehst, dass
sie nicht verloren sind, statt vor einer scheinbar leeren Rechnung zu stehen.

---

# Teil C — Ausgabe

## 13. An der Ausgabestelle

![Ausgabestelle wählen](bilder/06-stationswahl.png)

Nach dem Anmelden als *Ausgabestelle* wählst du deine Ausgabestelle: Theke, Küche, Grill.

![Ausgabe](bilder/07-ausgabe.png)

Die Ansicht hat zwei Listen:

- **Offene Bestellungen** (links) — nach Tisch sortiert. Das ist die Sicht fürs Austragen: Was gehört
  zusammen?
- **Insgesamt herzustellen** (rechts) — alles zusammengezählt. Das ist die Sicht fürs Zubereiten:
  Wie viele Currywürste brauche ich jetzt?

Sortieren lässt sich nach **Wartezeit**, **Anzahl** oder **Name**.

In der reinen Gesamtansicht (großer Bildschirm) wird die ganze Fläche **grün mit „Alles erledigt"**,
sobald nichts mehr offen ist — erkennbar auch quer durch die Küche. Kommt wieder etwas herein,
erscheint die Liste wie gewohnt. Ohne Verbindung zum Server bleibt es beim schlichten „Nichts offen."
statt grün, damit kein falsches „erledigt" erscheint.

Bei einem Artikel mit **Zutaten nach Wahl** stehen die gewählten **Zutaten** unter dem Namen — das ist deine
Arbeitsanweisung. Eine Anmerkung des Gastes steht kursiv darunter.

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

### Nur mit dem Bon arbeiten

Manche Ausgabestellen schauen gar nicht aufs Display, sondern arbeiten nur den Arbeitsbon ab. Dafür gibt
es in **Verwaltung → Ausgabestellen** beim Modus **Arbeitsbon beim Eintreffen** den Haken **Gedruckter
Bon gilt als erledigt**. Ist er gesetzt:

- Sobald der Bon **bestätigt gedruckt** ist, gilt die Position als erledigt. Niemand muss abhaken.
- Die Bedienung sieht dort **Bon gedruckt** statt „fertig“ — der Bon ist in der Küche, abholbereit
  ist damit noch nichts.
- Kam ein Bon nicht heraus (Drucker aus, kein Papier), bleibt die Position am Display offen. Nach dem
  Nachdruck ist sie erledigt.
- Stornieren geht weiter; dann kommt wie gewohnt ein Storno-Bon.
- Für die geschätzte Wartezeit zählt die Ausgabestelle nicht mit, weil der Druckzeitpunkt nichts über die
  Zubereitung sagt.

Wer den Haken mitten im Betrieb setzt, sieht vor dem Speichern, wie viele schon gedruckte, noch offene
Positionen dabei mit abgeschlossen werden, und bestätigt das.

### Auf dem Handy

![Ausgabe auf dem Handy](bilder/08-ausgabe-handy.png)

Auf schmalen Geräten passen nicht beide Listen nebeneinander. Dort schaltest du oben zwischen
**Nach Tisch** und **Insgesamt** um.

---

# Teil D — Kasse

## 14. Die POS-Kasse

![POS-Kasse](bilder/09-kasse.png)

Der Verkauf über den Tresen, ohne Tisch: Artikel antippen, kassieren, fertig.

Je nach Einstellung werden dabei **Abholscheine** gedruckt — entweder einer je Ausgabestelle (jede
bekommt nur ihre Positionen) oder ein einzelner Bon über die ganze Bestellung. Die Abholnummer
(„DV-9013") steht darauf sehr groß — danach ruft die Ausgabe den Gast auf.

Auch Küche und Theke bekommen für einen Direktverkauf einen **eigenen Zettel**, der sich klar vom
Tischbon unterscheidet: oben ein schwarzer Balken **DIREKTVERKAUF**, darunter dieselbe Abholnummer.
Ob das je Teil ein Zettel ist oder ein **Sammelzettel** mit allem, was die Ausgabestelle für diesen Verkauf
macht, stellst du unter **Verwaltung → Bon-Layout** ein.

Die Kasse erscheint nur, wenn **Direktverkauf** in der Verwaltung eingeschaltet ist.

**Einen angefangenen Verkauf abbrechen.** Sobald du auf **Kassieren** gehst, ist die Bestellung
bereits gebucht — die Ausgabestellen sehen sie, damit schon gearbeitet werden kann, während der Gast
zahlt. Brichst du danach über **Neuer Verkauf** ab, werden die gebuchten Positionen deshalb aktiv
**storniert** und nicht nur vom Bildschirm geräumt. Der Knopf zeigt so lange *„Wird storniert …"*.

Klappt das Stornieren nicht (typisch: Netz gerade weg), **bleibt der Verkauf stehen** und du
bekommst einen roten Hinweis. Das ist Absicht: Ein Abbruch, der nur die Anzeige leert, hinterlässt
sonst einen unbezahlten Direktverkauf in der Datenbank, den vor Ort niemand mehr findet — genau
dieser Fall ist am 30.08.2026 aufgetreten. Warte kurz und versuche es erneut, sobald der
Verbindungspunkt wieder grün ist.

Aus demselben Grund fragt die Kasse nach, wenn du die Ansicht mit einem angefangenen Verkauf
verlassen oder das Fenster schließen willst.

---

# Teil E — Verwaltung

## 15. Verwaltung

![Verwaltung](bilder/10-verwaltung.png)

Die Verwaltung ist der Einrichtungsbereich. Ist ein **PIN** gesetzt, fragt sie bei jedem frischen
Seitenaufruf danach.

Auf jeder Seite mit einem Speichern-Knopf erscheint bei jeder Änderung unten eine Leiste
**„Ungespeicherte Änderungen"** — samt Speichern-Knopf, egal von welcher Scrollposition aus.
Versuchst du wegzunavigieren oder das Fenster zu schließen, fragt PROSIT extra nach, statt die
Änderung stillschweigend zu verwerfen.

**Aufbau.** Am Desktop steht links eine **Seitenleiste**, auf dem Handy zeigt **Verwaltung** zuerst
**Kacheln**; eine Unterseite hat oben „‹ Alle Bereiche". Beide sind in drei Gruppen geordnet:

| Gruppe | Bereiche |
|---|---|
| **Betrieb** | **Speisekarte** (auch Bestand und Ausverkauft), **Auswertung**, **Geräte**, **Drucker** |
| **Einrichtung** | **Zuordnung**, **Ausgabestellen**, **Bon-Layout**, **Räume & Tische**, **Personal**, **Event** |
| **System** | **Sicherung** |

**Listen:** Eine **Zeile antippen** öffnet sie zum Bearbeiten. **Löschen** steht im
Bearbeiten-Formular ganz unten, rot und mit Rückfrage — nicht mehr als ✕ in jeder Zeile, damit man es am
Fest nicht aus Versehen trifft.

**Erklärtexte:** Ab 1280 px Breite stehen sie rechts unter **„So funktioniert's"** bzw. direkt am Feld.
Darunter stecken sie hinter einem **ⓘ** — antippen klappt den Text auf. Warnungen bleiben immer sichtbar.

Überall dort, wo Daten geladen werden, steht ein kleiner **Ladeanzeiger** neben dem Text „Lädt …" —
damit ein hängender Aufruf nicht wie eine leere Seite aussieht.

### Speisekarte

![Speisekarte in der Verwaltung](bilder/14-speisekarte-verwaltung.png)

Kategorien und Artikel anlegen, Preise pflegen, Reihenfolge festlegen (am gepunkteten Griff links ziehen). Unter **Zuordnung** legst du
fest, welche Ausgabestelle welchen Artikel herstellt — daraus ergibt sich, wo eine Bestellung
auftaucht.

**Aufbau.** Am Desktop drei Spalten: links die **Bereiche** (Kategorien, darunter getrennt **Alle
Zutaten**), in der Mitte die Artikel des gewählten Bereichs, rechts der **Editor** für die angetippte
Zeile. Auf dem Handy nacheinander: erst die Bereiche, dann die Liste („‹ Speisekarte" führt zurück), der
Editor als ganzer Bildschirm mit **Speichern** fest unten. Zutaten stehen damit nicht mehr zwischen den
Gerichten.

**Eine Zeile** zeigt oben den Namen, darunter Ausgabestelle und Art („feste Zutaten", „Zutaten nach
Wahl"), rechts Preis und **Bestand**. Den Bestand tippst du direkt an, um ihn am Fest zu ändern
(Zahlenfeld, ohne den Editor zu öffnen). Bei Artikeln mit Zutaten fehlt er — dort zählen die Zutaten.
In **Alle Zutaten** steht unter jeder Zutat, in wie vielen Artikeln sie steckt.

**Reihenfolge:** Am gepunkteten **Griff** links in der Zeile ziehen (Maus oder Finger, mit der Tastatur
per Pfeiltasten). „Reihenfolge" über der Liste schaltet zusätzlich die Pfeile ↑ ↓ und **A→Z sortieren**
ein, „Fertig" wieder aus. Dasselbe für die Kategorien über der Kategorienliste. „Umbenennen"
benennt die Kategorie um oder löscht sie.

**Zuordnung offen** erscheint oben links, sobald ein Artikel keine Kategorie oder keine Ausgabestelle
hat. Jede Karte sagt, was fehlt; Antippen einer Kategorie bzw. Ausgabestelle speichert sofort. Gehen die
übrigen Artikel derselben Kategorie überwiegend an eine Ausgabestelle, bietet PROSIT sie als
**Vorschlag** an. Oben steht, wie viele schon zugeordnet sind; erledigte Karten bleiben sichtbar, bis
du den Bereich verlässt, damit du dich korrigieren kannst.

**Anlegen.** „+ Neuer Artikel" (am Handy unter der Liste) legt ihn in der gerade offenen Kategorie an.
Zuerst fragt PROSIT, **was** entstehen soll:

| Art | Wofür |
|---|---|
| **Einzelartikel** | Normal bestellbar, z. B. ein Getränk, mit eigenem Bestand. |
| **Feste Zutaten** | Bestellbar, besteht immer aus denselben Zutaten (z. B. Currywurst mit Pommes, Radler). |
| **Zutaten nach Wahl** | Bestellbar zum festen Preis; die **Bedienung** wählt die Zutaten beim Bestellen aus einer Liste (z. B. Longdrink, Cocktail, Baukasten-Snack). |
| **Zutat** | Nur Baustein für andere Artikel, selbst nicht bestellbar, ohne eigene Kategorie/Ausgabestelle und ohne Preis. |

Beim Bearbeiten steht die Art oben als Auswahl und lässt sich dort umstellen. Die **Zutaten** eines
Artikels stehen als Kärtchen da: **×** nimmt eine heraus, **„+ Zutat"** öffnet eine Suche (Umlaute
sind egal, „wu" findet „Würstchen"). Zuerst kommen die Zutaten, darunter bestellbare Artikel — ein
Radler darf aus Bier bestehen. Eine Zutat zeigt im Editor, **worin sie steckt**.

Bestände hängen an den **Zutaten**, nicht am fertigen Artikel: Eine Bratwurst im Brötchen verbraucht eine
Wurst und ein Brötchen. Wer keinen Bestand führen will (Fassbier), setzt den Haken „Unbegrenzt".

**Feste Zutaten und Zutaten nach Wahl nutzen dieselbe Zutatenliste, aber unterschiedlich:**

- Bei **festen Zutaten** ist sie das **feste Rezept** — es gilt immer.
- Bei **Zutaten nach Wahl** ist sie die **Auswahl**, aus der die Bedienung wählt. Was tatsächlich
  hineinkommt, entscheidet sich am Tisch, und genau das zieht dann vom Bestand ab.

Lege die Zutaten als Art **Zutat** an (Wodka, Maracuja, Limette) und gib ihnen einen Bestand — dann
sieht die Bedienung beim Wählen, was knapp wird.

### Ausgabestellen

Name, **Bon-Druck** und **Änderungsfenster** je Ausgabestelle. Zeile antippen öffnet das Formular.
Unter der Auswahl des Bon-Drucks steht, was der gewählte Modus bedeutet (Kein Bon, Bon beim
Abschließen, Arbeitsbon beim Eintreffen samt „Bon = erledigt"). Ein Moduswechsel bei offenen
Positionen fragt nach. Die Drucker-Zuordnung selbst passiert auf der Drucker-Seite.

### Bon-Layout

![Bon-Editor](bilder/11-bon-editor.png)

Der Bon wird aus **Bausteinen** zusammengeklickt. Links die Liste, rechts die Vorschau — sie zeigt
sofort, wie das Papier aussieht.

Oben wählst du, **welchen Zettel** du gerade einrichtest — jeder hat sein eigenes Layout:

| Zettel | Wer ihn bekommt |
|---|---|
| **Tischbon** | Die Ausgabestelle, für jede Position einer Tischbestellung |
| **DV-Arbeitsbon** | Küche oder Theke, für einen Verkauf an der Kasse — der Gast wartet dort |
| **DV-Abholschein** | Der Gast, beim Bezahlen an der Kasse; er gibt ihn an der Ausgabe ab |

Beim **DV-Arbeitsbon** stellst du zusätzlich die **Aufteilung** ein:

- **Ein Zettel je Teil** — wie beim Tischbon.
- **Ein Sammelzettel je Bestellung und Ausgabestelle** — alles, was die Ausgabestelle für diesen Verkauf macht,
  auf einem Zettel („2x Bratwurst, 1x Pommes"). Arbeitet die Ausgabestelle mit Arbeitsbon beim Eingang,
  kommt er gleich nach dem Änderungsfenster; druckt sie bei Fertigstellung, kommt er erst, wenn an
  der Ausgabestelle **alles** für diesen Verkauf fertig ist — dann ist die Bestellung abholbereit. Wird ein
  Teil storniert, kommt wie gewohnt ein Storno-Zettel für genau dieses Teil.

Ist Direktverkauf oder sind Abholscheine im Event ausgeschaltet, sagt die Seite das gleich oben —
das Layout greift dann erst, wenn du es unter **Event** einschaltest.

Die beiden DV-Zettel haben ein paar Bausteine mehr: **Abholstelle** („Abholung: Küche"),
**Positionen mit Preis** (Betrag rechtsbündig), **Summe** und **Anzahl Teile**.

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
verschlüsselt. Der Strichcode kann nur Ziffern, Großbuchstaben und `-.$/+%`.

**Papierbreite** (58 oder 80 mm) und **Schriftart des Geräts** stehen getrennt darunter — sie
beschreiben den Drucker, nicht das Layout, und gelten für alle drei Zettel.

Die **Bon-Sprache** (Deutsch oder English) gilt ebenfalls für alle drei Zettel und fürs ganze Event —
unabhängig davon, in welcher Sprache jemand die App bedient, denn den Bon liest die Küche. Übersetzt
werden die festen Teile: Tisch, Anmerkung, Summe, Abholung, STORNO, Datum und der Testdruck.
Artikelnamen und Texte, die du selbst in einen Baustein geschrieben hast, bleiben, wie sie sind.

Die gewählten **Zutaten** eines Artikels mit Zutaten nach Wahl erscheinen automatisch unter dem Artikelnamen — sie hängen am
Baustein *Artikel* und brauchen keinen eigenen Baustein. Bestehende Layouts zeigen sie damit ohne
Zutun.

Änderungen wirken erst nach **Speichern**. Die Vorschau zeigt sie schon vorher.

### Event

Diese Schalter gelten **event-weit**, für alle Tische und Geräte gleichzeitig. Am Desktop steht die
Erklärung in jeder Karte, auf dem Handy hinter dem **ⓘ** rechts oben:

| Einstellung | Wirkung |
|---|---|
| Sofortabrechnung | Zahldialog poppt nach jeder gesendeten Bestellung automatisch auf. |
| Rückgeld darf als Trinkgeld verbucht werden | Blendet im Zahldialog die entsprechende Option ein. |
| Bestätigung vor dem Kassieren | Rückfrage mit Betrag und Artikelliste vor „Als bezahlt markieren". |
| Kurze Halte-Pause vor dem Nachrücken | Verzögert, dass eine abgeschlossene Position an der Ausgabe sofort verschwindet. |
| Unbedruckte Positionen bleiben sichtbar | Eine Position bleibt sichtbar, bis ihr Bon bestätigt gedruckt ist. |
| Direktverkauf (Bon-Verkauf) | Blendet die POS-Kasse ein. |
| Direktverkäufe zuerst abarbeiten | Direktverkäufe gehen an der Ausgabe vor Tischbestellungen. |
| Tischauswahl öffnet mit | Tischliste oder Zahlenfeld als Standard. |
| Nach dem Abschicken zurück zur Tischauswahl | Nach dem Senden (bei Sofortabrechnung nach dem Kassieren) zurück zur Tischliste bzw. zum Zahlenfeld. **Default an.** Gegen das versehentliche Weiterbestellen auf den vorigen Tisch. |
| Geschätzte Zubereitungsdauer zeigen | Blendet an der Artikel-Kachel eine grobe Wartezeit ein. |
| Preis pro Position darf angepasst werden | Blendet beim Bearbeiten einer Position ein Preisfeld ein (z. B. für Kulanz/Sonderpreis). Aus: das Feld fehlt komplett, nicht nur gesperrt. |
| Ausverkauftes trotzdem bestellbar | Bucht trotz zu geringem Bestand — der Bestand läuft ins Negative als Hinweis für die Nachzählung. |
| Geführter Rundgang für die Bedienung | Blendet die geführte Runde durch eine Bestellung ein (siehe [Abschnitt 4](#4-der-ablauf-in-kurzform)) — einmal als Angebot über der Tischliste, dauerhaft im Menü. **Default an.** Er läuft auf der echten Oberfläche: Die Übungsbestellung ist eine echte Bestellung. Am laufenden Fest ggf. abschalten. |
| Messung im Betrieb | Alle Geräte melden von selbst Antwortzeiten, Funklöcher und Fehler, bei einer Störung auch die letzten Ereignisse auf dem Gerät. **Darin steht der Name der angemeldeten Person — sag dem Personal vorher Bescheid.** Artikel, Beträge und Eingaben sind nicht enthalten. Die Bedienung merkt nichts davon. Die Daten stehen im Diagnosepaket (Verwaltung → Sicherung) und verschwinden mit „Nächstes Fest vorbereiten". **Default aus.** |

Ein neu angelegtes Event startet mit Sofortabrechnung, Bestätigung vor dem Kassieren und der
Halte-Pause **bereits eingeschaltet** — die übrigen bleiben aus, bis du sie bewusst setzt.

„Bestätigung vor dem Kassieren" und „Tischauswahl öffnet mit" lassen sich zusätzlich **persönlich**
übersteuern (Menü → Einstellungen, siehe [Abschnitt 2](#2-das-menü-und-der-verbindungspunkt)) — der
Wert hier bleibt der Standard für alle, die keine eigene Wahl getroffen haben.

### Drucker

![Drucker](bilder/13b-drucker.png)

Hier steht, **ob die Drucker leben**. Je Drucker:

- **Anbindung** — *Netzwerkdrucker (Server druckt direkt)* mit Adresse und Port, *Lokaler Druck-Agent
  (USB)* für Drucker an einem Rechner, oder *manuell* (der Auftrag wartet auf Bestätigung).
- **Zuletzt aktiv: vor …** — das Lebenszeichen. Steht dort eine große Zahl, meldet sich das Gerät
  nicht mehr.
- Ein **Fehlertext**, falls der letzte Versuch schiefging.
- **„377 zu alt, nicht gedruckt"** — Aufträge, die so lange lagen, dass sie verfallen sind. Absicht:
  Nach einer Störung soll nicht der Rückstau einer Stunde herausrauschen.

Mit **Testdruck** schickst du einen Beispielbon — der schnellste Weg zu prüfen, ob Papier, Kabel und
Einstellung stimmen. **Warteschlange anzeigen** zeigt, was ansteht.

Hängen Bons fest, die niemand mehr braucht, gibt es zwei Knöpfe. Beide fragen vorher nach und nennen
die Anzahl:

- **Ungedruckte Bons löschen** — wirft weg, was noch nicht an den Drucker ging (wartend und zu alt).
  Die Bestellungen bleiben erhalten.
- **Warteschlange am Rechner leeren** — für Drucker mit Druck-Agent. Dort stecken Bons, die der Rechner
  schon angenommen, aber nicht gedruckt hat („109 im Rechner am Drucker"). Es dauert bis zu 20 Sekunden,
  danach steht das Ergebnis daneben.

Danach kommen diese Bons nicht mehr von selbst heraus. Was die Ausgabestelle noch braucht, druckt sie
dort neu.

Der Testbon trägt ganz oben einen schwarzen Balken **TESTDRUCK** und unten noch einmal den Hinweis,
dazu den Namen und die Adresse des Druckers, von dem er kommt. Dazwischen steht ein Beispielbon im
echten Layout („Currywurst mit Pommes, Tisch 7") — der ist **kein Auftrag** und wird nicht zubereitet
oder ausgegeben. Stehen mehrere Drucker nebeneinander, siehst du am Namen sofort, welcher gedruckt hat.

Ein Drucker kann von **mehreren Ausgabestellen gemeinsam** genutzt werden.

Bleibt ein Auftrag hängen, ist die Reihenfolge fast immer dieselbe: Drucker an? Papier drin? Netz da?

### Geräte

![Geräte](bilder/13-geraete.png)

Wer gerade mit dem Server verbunden ist — die Bediengeräte, nicht die Drucker. Je Gerät stehen Name,
Rolle, Browser und das letzte Lebenszeichen; das eigene ist als **dieses Gerät** markiert.

Ein Gerät wechselt von selbst auf **weg**, wenn es ausgeht oder das WLAN verliert, und bleibt danach
noch eine Weile mit Zeitstempel stehen. Praktisch für die Frage: „Hängt das Tablet an Tisch 12 noch
drin?"

**Feste Ausgabestelle.** Unter jedem Gerät steht eine Auswahl **Feste Ausgabestelle**. Wählst du dort
eine aus, geht dieses Gerät beim nächsten **Einschalten** von selbst dorthin — egal ob der Browser
die Serveradresse oder die Ausgabe-Übersicht öffnet. Beim Aufbau musst du also nicht an jedem
Display durch die Liste tippen.

Zwei Bedingungen: Das Gerät muss **einmal angemeldet** worden sein (die Anmeldung bleibt auf dem
Gerät und übersteht jeden Neustart), und die angemeldete Person muss die Ansicht auch dürfen.

Der Weg zu einer anderen Ausgabestelle bleibt offen: Menü → **Andere Ausgabestelle wählen**. Nur das
Einschalten springt — innerhalb der App kommst du immer an die Liste, etwa wenn ein Gerät
kurzfristig woanders aushilft.

Zugeordnete Geräte, die gerade **nicht** verbunden sind, stehen weiter unten unter **Zugeordnet, aber
nicht da**. Das ist beim Aufbau die eigentliche Checkliste: Was dort steht, fehlt noch.

Die Zuordnungen gehören zum **Festprofil** (Verwaltung → Sicherung) und ziehen mit ans nächste Fest.

#### Auto-Provisionierung: eine Maschine einrichten, bevor sie da ist

Die feste Ausgabestelle oben setzt voraus, dass sich schon **irgendjemand** an dem Gerät angemeldet
hat. Bei einem frisch aufgesetzten Linux-Rechner (Ubuntu, Raspberry Pi) geht es noch einen Schritt
früher los: Ein **Geräteprofil** legt am **Hostnamen** der Maschine fest, was sie werden soll —
noch bevor sie zum ersten Mal eingeschaltet wurde.

Unter **Auto-Provisionierung** (weiter unten auf derselben Seite):

- **+ Neues Geräteprofil** — Hostname (wie die Maschine sich beim Aufsetzen selbst nennt, z. B.
  `kueche-pi`), Ansicht, Ausgabestelle, ob dort ein **Druck-Agent** laufen soll, welche Drucker er
  bedienen soll, und optional eine **Person fürs Auto-Login** — ohne die bleibt die Anmeldemaske
  stehen und du meldest dich einmal von Hand an. Sinnvoll ist meist eine eigene, PIN-lose Person je
  Ausgabestelle ("Küche") statt des Namens einer echten Person.
- **Aufbaufenster öffnen** — ohne dieses Zeitfenster liefert der Server keine Profile aus. Das ist
  Absicht: Eine frisch aufgesetzte Maschine hat noch keine Anmeldung, mit der sie sich ausweisen
  könnte, also muss dieser eine Schritt bewusst freigeschaltet werden. Es schließt sich nach der
  gewählten Zeit von selbst.

Auf der Maschine selbst dann **ein einziger Befehl**, der in der Verwaltung angezeigt wird, sobald
ein Profil existiert:

```
curl -fsSL http://<dieser-server>:3000/setup-station.sh | sudo bash
```

Der Befehl richtet Kiosk-Anzeige, Bildschirm-/Energieeinstellungen, bei Bedarf den Druck-Agenten und
die Drucker-Warteschlangen komplett selbst ein. Danach: einschalten, fertig — die Maschine landet
beim Start direkt in ihrer Ausgabestelle, wie unter „Feste Ausgabestelle" oben beschrieben.

**Welcher USB-Drucker ist welcher?** Hat der Druck-Agent einer Maschine gemeldet, steht unter ihrem
Profil die Liste **Gemeldete Warteschlangen**: Name der Warteschlange, die ganze **Seriennummer** und
der **USB-Anschluss**. Die Seriennummer steht auch auf dem Typenschild am Drucker. **Erkennen** lässt
den Agenten einen kurzen Zettel mit diesen Angaben auf genau diese Warteschlange drucken, auch wenn
sie noch keinem Drucker zugeordnet ist. Nach wenigen Sekunden steht daneben „Zettel gedruckt.“ oder
woran es scheiterte.

### Personal

Wer mitarbeitet und was diese Person darf: die **Rolle** schlägt beim Anmelden nur die Startansicht
vor — was jemand tatsächlich öffnen darf, steht in den **Häkchen** darunter, weil dieselbe Person am
Fest oft an mehreren Stellen aushilft.

Ein hinterlegter **PIN** wird seit der Anmeldung **gleich beim Einloggen** geprüft, nicht erst beim
Öffnen einer Ansicht. Ohne hinterlegten PIN wird nichts gefragt. Der PIN wird nie angezeigt, nur ob
einer gesetzt ist.

Die **Häkchen sind jetzt echte Grenzen**, nicht nur eine Anzeige: Wer keine Verwaltungsfreigabe hat,
kann die Einrichtung auch dann nicht ändern, wenn er die Adresse kennt — der Server lehnt es ab.

Die letzte Person mit Verwaltungsrecht lässt sich nicht aussperren — PROSIT lehnt das ab.

### Auswertung und Sicherung

**Auswertung** hat drei Teile:

- **Zahlen** — Mengen, Erlöse, Kasseneingänge, Restmengen und der Export als CSV.
- **Verlauf** — wann wie viel bestellt wurde, je Viertelstunde, und wo sich Bestellungen gestaut haben.
  Tippe auf ein Diagramm, um die Werte zu diesem Zeitpunkt zu sehen. Ausgabestellen, bei denen schon
  der Bondruck den Artikel abschließt, fehlen beim Stau: Dort gibt es keine echte Wartezeit.
- **Tische** — wann welcher Tisch bestellt hat und für wie viel. Bei mehreren Räumen steht darüber ein
  Vergleich der Räume.

**Bericht als PDF** lädt einen fertigen Festbericht mit allen Kennzahlen herunter. Zum Weitergeben kannst
du die Kasseneingänge je Bedienung (Namen und Trinkgeld) vorher abwählen.

Geht ein Fest über mehrere Tage, wählst du in Verlauf und Tische den Tag. Bestellungen bis 6 Uhr früh
zählen zum Vorabend.

Unter **Sicherung** stehen fünf unabhängige Dinge (auf einer Demo-Instanz kommt ein sechster dazu,
siehe unten):

- **Automatische Sicherung** — ganz oben steht, ob sie läuft und wann zuletzt gesichert wurde, samt
  Zielverzeichnis und Anzahl aufbewahrter Stände. **Ein Fehler steht genauso deutlich dort** — eine
  Sicherung, die still fehlschlägt, ist schlimmer als gar keine. Mit **Jetzt sichern** prüfst du am
  Aufbautag einmal, ob wirklich geschrieben werden kann.
  Eingeschaltet wird sie beim Einrichten des Servers (Zielverzeichnis, Abstand, Anzahl) — siehe
  technisches Handbuch. Ohne Zielverzeichnis passiert nichts.
- **Festprofil exportieren/importieren** — Speisekarte, Räume und Tische, Ausgabestellen, Personal,
  Bon-Layout, Drucker samt Adressen und Zuordnung, gekoppelte Druck-Agenten und Geräte-Zuordnungen
  als eine Datei. Zum Übertragen auf ein anderes System oder als Startpunkt fürs nächste Fest.
  Ohne Bestellhistorie.
  Nach einem Import stehen Netzwerkdrucker als **ungeprüft** da: Die Adresse aus dem Profil ist
  übernommen, aber am neuen Ort noch nicht bestätigt. Ein erfolgreicher **Testdruck** unter
  Verwaltung → Drucker bestätigt sie. Das ist der einzige Handgriff, der sich beim Umzug wirklich
  ändert.
  Ein System, auf dem schon Bestellungen stehen, nimmt kein Profil an — dafür gibt es
  **Nächstes Fest vorbereiten** (sichert zuerst, löscht dann die Historie).
- **Vollständige Datenbank-Sicherung** — ein exakter Schnappschuss inklusive Bestellhistorie und
  Zahlungen. **Lade sie herunter und bewahre sie woanders auf** — eine Sicherung, die auf demselben
  Rechner liegt, hilft genau bei den Ausfällen nicht, für die man sie anlegt.
- **Datenbank wiederherstellen** — spielt eine solche Sicherungsdatei auf DIESEM System ein.
  Ersetzt wirklich alles, deshalb nur für ein frisches, leeres System gedacht: Gibt es hier schon
  eine Bestellung, wird abgelehnt.
- **Transaktionsprotokoll und Server-Log** — zwei herunterladbare Protokolle. Das
  Transaktionsprotokoll zeigt, **wer was getan hat** (bestellt, storniert, bezahlt) — meist der
  hilfreichere erste Blick bei einer Reklamation. Das Server-Log zeigt technische Ereignisse.

**Nur auf einer Demo-Instanz: „Demodaten füllen".** Setzt den Beispiel-Datensatz zurück — zwei
Räume mit zehn Tischen, drei Ausgabestellen, eine Speisekarte samt Cocktail-Karte und drei
Demo-Personen. Praktisch, um vor einer Vorführung wieder bei null anzufangen.

Der Knopf **ersetzt alles** und ist deshalb auf einem echten Festsystem nicht nur gesperrt, sondern
**gar nicht vorhanden** — dort gibt es die Funktion serverseitig überhaupt nicht. Früher lief dieser
Reset nachts automatisch; das wurde abgestellt, nachdem eine zu diesem Zeitpunkt noch auf einem
Handy wartende Bestellung danach auf einen Tisch zeigte, den es nicht mehr gab. Jetzt entscheidet
das, wer vor Ort ist.

### Mehrere Systeme im Blick: die Zentrale

Wer denselben Hardware-Satz über mehrere Feste mitnimmt, richtet nicht jedes Mal alles neu ein.
Dafür gibt es ein eigenes kleines Programm für ein **Notebook**: die *Zentrale*
(`apps/zentrale`, Bedienung siehe die README dort).

Sie tut zwei Dinge: **hinsehen** (läuft der Server? welcher Stand? Drucker in Ordnung? Sicherung
gelaufen? welche zugeordneten Geräte fehlen noch?) und **transportieren** (Festprofil von einem
System ziehen, auf ein anderes ausrollen).

Wichtig zum Verständnis: Das Notebook ist **nicht Teil des Betriebs**. Es wird beim Aufbau und
zum Beobachten gebraucht und darf am Festtag ausgeschaltet sein. Auf dem Festserver läuft dafür
nichts Zusätzliches.

Zusammengestellt wird ein Fest weiterhin in dieser Verwaltung hier — entweder direkt auf dem
Zielsystem oder in Ruhe vorab auf einer PROSIT-Instanz auf dem Notebook. Die Zentrale hat
bewusst **keine eigene Einrichtungsoberfläche**: Es gibt nur eine, und das ist diese.

---

# Anhang

## 16. Wenn etwas klemmt

| Beobachtung | Was los ist | Was zu tun ist |
|---|---|---|
| Der Punkt oben ist **orange** | Die Verbindung wackelt. Meist nach Sekunden vorbei. | Nichts. Erst wenn zusätzlich der Streifen kommt, lohnt ein Blick aufs WLAN. |
| Oben steht „Verbindung instabil" | Das Gerät hat gerade kein Netz — oder seit mindestens 15 Sekunden keine stabile Verbindung. | Weiterarbeiten. Bestellungen gehen von allein raus. |
| Bestellung steht auf **Wartend** | Sie liegt auf dem Gerät und wartet aufs Netz. | Nichts. **Nicht** erneut eingeben. |
| Bestellung ist **Abgelehnt** | Etwas war ausverkauft. | Stornieren oder Ersatz buchen. |
| Im Zahldialog steht „Keine Verbindung zum Server" | Ohne Netz kann nicht kassiert werden. | Warten, bis der Punkt oben wieder grün ist. |
| Zahldialog zeigt „ist noch nicht angekommen" | Die Bestellung liegt noch auf dem Gerät. | Kurz warten — sobald sie gebucht ist, lässt sie sich abrechnen. |
| Es kommt kein Bon | Drucker aus, kein Papier, oder kein Netz. | Verwaltung → Drucker: Steht dort ein Fehler? |
| „Bons wurden nie gedruckt" | Aufträge lagen zu lange und sind verfallen. | Nichts weiter — die Positionen gelten als erledigt. Ursache am Drucker beheben. |
| Zahlen sehen veraltet aus | Das Gerät war offline. | Kurz warten, bis die Verbindung wieder steht. |
| Die App zeigt einen alten Stand | Sie holt sich den neuen selbst, sobald Verbindung da ist und keine Bestellung offen ist. | Warenkorb leeren oder absenden, kurz warten. Hilft das nicht: App schließen und neu öffnen. |
| Eine ganze Fehlerseite „Etwas ist schiefgelaufen" | Meist ein Aussetzer beim Laden. | **Erneut versuchen** antippen. Hilft das nicht: **Zurück zur Anmeldung**. |
| Bestellung steht auf **wartet auf Anmeldung** | Die Anmeldung ist abgelaufen oder wurde zurückgezogen. | Neu anmelden — die Bestellung geht danach von selbst raus. |
| „Dafür fehlt dir die Freigabe für die Verwaltung" | Du bist angemeldet, darfst aber die Einrichtung nicht ändern. | Jemanden mit Verwaltungsfreigabe fragen. |
| Anmelden geht nicht, „braucht einmalig Netz" | Dieses Gerät hat sich hier noch nie angemeldet. | Kurz ins WLAN bringen und einmal anmelden. Danach geht es auch offline. |
| Ausgabeliste zeigt nichts | Falsche Ausgabestelle gewählt, oder es ist wirklich nichts offen. | Oben die Ausgabestelle prüfen. |
| Zwei Geräte zeigen Verschiedenes | Womöglich hängen sie an verschiedenen Servern oder Ständen. | Menü → Einstellungen → **Stand dieser App**: Kennung und Server vergleichen. |
| Beim Umschalten (z. B. auf **Bestellungen**) springt am iPhone plötzlich Safari auf | Beim Hinzufügen zum Startbildschirm war eine Unterseite geöffnet; iOS hält nur diese für „die App". | Symbol löschen und neu anlegen — dabei die **Startseite** öffnen (Adresse ohne alles dahinter), siehe Abschnitt 1. |
| Die Knöpfe unten sind halb abgeschnitten oder von einer Browserleiste verdeckt | Die App läuft im normalen Safari-Tab statt vom Startbildschirm. | Zum Startbildschirm hinzufügen und von dort starten (Abschnitt 1). |
| Ein Direktverkauf steht als **unbezahlt** in der Liste und lässt sich nicht antippen | Ein angefangener Verkauf wurde abgebrochen, während das Netz weg war. | Sollte seit 30.08.2026 nicht mehr vorkommen — die Kasse bricht jetzt nur noch ab, wenn das Stornieren wirklich durchging. Altfälle bereinigt die Verwaltung. |
