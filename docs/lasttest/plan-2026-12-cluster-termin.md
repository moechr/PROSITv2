# Cluster-Termin vor der Weihnachtsfeier: VIP-Wächter mit echten Handys

**Stand:** 2026-12-17. Für den Termin am 17. oder 18.12. mit den Handys am Cluster. Grundlage:
Befund B1 in [plan-2026-12-cluster.md](plan-2026-12-cluster.md), Ablauf zum Einspielen in der
[Einspiel-Merkliste](../einspiel-merkliste.md).

**Ziel:** Zeigen, ob der VIP-Wächter auf echter Hardware mit echten Handys hält, was die Übung
verspricht, und ob er etwas verschlechtert. Dazu jeder Test zuerst mit dem **alten** vip-Image
(Fehler nachstellen), dann mit dem **neuen** (gleiche Übung, gleiche Messung).

**Nicht Ziel:** Einspielen von server/web (eigener Schritt, siehe Merkliste). Beides am selben Tag
ist möglich, aber nacheinander: erst server/web einspielen und prüfen, dann dieser Termin.

## Werkzeuge

| Werkzeug | Wo | Wofür |
| --- | --- | --- |
| `npm run stress:vip` (aus `apps/web`) | Notebook, Handys per USB | je Handy: welcher Knoten antwortet, ARP-Eintrag für die VIP, Sekunden bis zum neuen Leader ab Marke |
| `sh infra/knoten-zustand.sh` | jeder Knoten | Stand, Container, Patroni, VIP, Wächter-Regel, Verbindungen zur VIP, Server |
| `sh infra/knoten-zustand.sh beobachten` | jeder Knoten, eigenes Fenster | eine Zeile je Sekunde: Rolle, VIP hier, Verbindungen zur VIP |
| `infra/lasttest-mitschreiben.sh` | optional auf dem Leader | CPU, Sperren, Replikation, Rollenwechsel |

`knoten-zustand.sh` liest `infra/.env.knoten` neben sich und muss deshalb im Repo des Knotens
liegen. Solange es nicht über ein Bundle kommt, per scp dorthin (a: `/opt/prosit`, b und c:
`~/prosit`):

```powershell
scp infra/knoten-zustand.sh prosit@10.10.10.11:/opt/prosit/infra/
```

Fensteraufteilung am Notebook:

1. `stress:vip` mit beiden Handys (Eingaben `m`, `aus`, `doze`, `an`, `s`, `q`)
2. ssh auf den Leader: `knoten-zustand.sh beobachten`
3. ssh auf den Ziel-Knoten: `knoten-zustand.sh beobachten`
4. ssh für Befehle (Switchover)

## T0 Vorbereitung (15 min)

- [ ] Handys: USB-Debugging, Flugmodus mit WLAN an, Chrome, Akku über 50 %. `adb devices` zeigt beide.
- [ ] Notebook per Kabel am Switch des Festnetzes, nicht im WLAN.
- [ ] Sicherung ziehen (Verwaltung → Sicherung).
- [ ] Auf jedem Knoten `sh infra/knoten-zustand.sh`: alle Container laufen, Patroni zeigt einen
  Leader und zwei Replikate mit Lag 0, Uhr synchronisiert. Ausgabe ins Protokoll.
- [ ] Kein Lastgenerator, keine Sicherung, kein Bericht auf dem Leader während der Tests.
- [ ] `npm run stress:vip -- --notiz "T0"` starten: Zeigt es für jedes Handy „ARP-Tabelle lesbar“?
  Wenn nicht (Android 12 kann es verbieten), bleibt für dieses Handy nur „welcher Knoten antwortet“.
  Die MAC der drei Knoten müssen in der ersten Zeile stehen.

Abbruch: Steht der Cluster schon vor dem Test nicht sauber (Replikat fehlt, Lag, Uhr), nicht
testen, erst das klären.

## T1 Vorher: altes vip-Image (20 min)

Zweck: B1 auf echter Hardware nachstellen. Ohne diesen Nachweis sagt das Nachher wenig.

| Nr | Ablauf | Erwartet (altes Image) |
| --- | --- | --- |
| V1 | Handys wach, App offen. `m V1`, dann Switchover vom Leader auf einen anderen Kandidaten | Galaxy A5 bleibt am alten Knoten, „schreibgeschützt“; OnePlus wechselt nach wenigen Sekunden |
| V2 | Zurückschalten, Galaxy per WLAN aus/an lösen. `aus`, 1 min warten, `m V2`, Switchover, 1 min, `an` | offen: misst, wie lange gesperrte Handys nach dem Entsperren brauchen |

Switchover (Fenster 4, auf irgendeinem Kandidaten):

```sh
sh infra/knoten.sh exec patroni patronictl -c /tmp/patroni.yml switchover --leader <alt> --candidate <neu> --force
```

Während V1 im Fenster des alten Leaders: `Verb.zurVIP` bleibt über 0 stehen (das ist B1).

## T2 Wächter einspielen (15 min)

Nach der Einspiel-Merkliste, Abschnitt 3 „VIP-Wächter: Test und Rückweg“, Schritte 1 bis 3:
altes Image unter `prosit-vip-manager:vor-waechter` sichern, neu bauen, vip-Dienst neu starten,
**beide Nicht-Leader zuerst, Leader zuletzt**:

```sh
sh infra/knoten.sh up -d --no-deps vip
```

- [ ] Je Knoten danach `knoten-zustand.sh`: Wächter-Regel 2 REJECT-Regeln, Sprung 1. Im vip-Log
  „Regel aktiv (iptables-…)“. Steht „WARNUNG: Regel konnte nicht gesetzt werden“: weiter, aber
  notieren (dann wirkt nur der Rundruf).
- [ ] Beim Neustart auf dem Leader bleibt die App auf den Handys benutzbar (in der Übung Z1: offene
  Verbindung ohne Fehler). In `stress:vip` höchstens ein paar Sekunden „keine Antwort“.

## T3 Nachher: gleiche Übung mit Wächter (25 min)

| Nr | Ablauf | Bestanden, wenn |
| --- | --- | --- |
| N1 | wie V1 | beide Handys spätestens 10 s nach der Marke beim neuen Leader, ohne WLAN aus/an; `Verb.zurVIP` auf dem alten Knoten nach 5 s 0 |
| N2 | wie V2 (Bildschirm aus) | nach `an` spätestens 45 s bis zum neuen Leader, ohne WLAN aus/an |
| N3 | wie N2, aber `doze` statt `aus` (wie in der Tasche, ohne Laden) | wie N2 |
| N4 | Zurück auf den Leader von vorher, Handys wach | wie N1 |

Zu jedem Test aus `stress:vip` die Zeile „nach Marke … beim Leader … nach X s“ ins Protokoll, dazu
die ARP-Zeilen. Nach N3 kurz in der App bestellen und kassieren.

## T4 L5: Leader vom Switch, nach 2 min zurück (15 min)

Erst, wenn T3 bestanden ist. Prüft deine Frage „was, wenn der alte Knoten wiederkommt“ auf
echter Hardware.

1. `m L5`, dann am Leader das **Netzkabel** ziehen (nicht Strom). Uhrzeit notieren.
2. Erwartet: Nach höchstens etwa 30 s (Patroni-ttl 20 s plus Wahl) neuer Leader, Handys dort.
   Auf dem getrennten Knoten (Bildschirm oder Konsole, ssh geht nicht): vip-Log „Failed to get value
   from etcd“, VIP entfernt.
3. Nach 2 min Kabel wieder stecken. `m L5 zurück`.
4. Bestanden, wenn: Kein Handy bekommt nach dem Stecken eine Antwort vom alten Knoten
   (`stress:vip` zeigt keinen Wechsel zurück), `knoten-zustand.sh` dort zeigt VIP „nein“ und Rolle
   „Replica“, Patroni-Liste wieder mit zwei Replikaten. Wie lange liest vip-Manager dort etcd
   wieder (vip-Log „Successfully read the value from etcd again“)? Notieren; in der Übung 6 s bis 3 min.
5. Bekannte Unschärfe aus der Übung: vereinzelte 2-s-Aussetzer nach dem Stecken. Kommen sie hier
   auch, mit Uhrzeit und Knotenzustand notieren.

Danach Leader zurück auf den gewünschten Knoten schalten (N4-Ablauf).

## T5 optional, nur wenn alles bestanden ist und Zeit bleibt

- **Kaltstart:** alle drei Knoten und die Kiosk-Geräte aus, nach 1 min alle an. Kiosks landen ohne
  Eingriff in ihrer Ansicht (Fix `69129a3`), Handys arbeiten nach dem Hochfahren weiter. Steht auch
  in der Einspiel-Merkliste, Abschnitt 2.
- **L4, Strom am Leader weg:** nur, wenn der Termin dafür genug Luft hat; Watchdog und Neustart
  des Rechners kosten einige Minuten. Erwartet wie L5, nur ohne Rückkehr-Frage.

## Abbruch und Rückweg

- Hängt ein Handy länger als 60 s am alten Knoten oder sieht die Bedienung Fehler, die die Outbox
  nicht auffängt: Test stoppen, WLAN am Handy aus/an, Zustand aller Knoten notieren.
- Wächter zurück: `docker tag prosit-vip-manager:vor-waechter prosit-vip-manager:5.1.0`, vip-Dienst
  neu starten (Nicht-Leader zuerst). Die Kette `PROSIT-VIP` bleibt bis zum Reboot stehen und stört
  nicht (Merkliste, Abschnitt 3).
- Patroni nie mit `docker kill` anfassen (Watchdog startet sonst den Rechner neu).
- Am Ende: alle drei Knoten mit `knoten-zustand.sh` wie in T0, Sicherung ziehen.

## Entscheidung am Ende des Termins

| Ergebnis | Am Fest |
| --- | --- |
| T3 und T4 bestanden | Wächter bleibt drauf. Geplanter Switchover im Betrieb dann vertretbar. |
| T3 bestanden, T4 mit Aussetzern | Wächter bleibt (der wichtigere Fall ist gelöst), Aussetzer als Befund nach dem Fest |
| T3 nicht bestanden | Rückweg, am Fest kein geplanter Switchover, WLAN aus/an als Abhilfe |

## Protokoll

| Test | Image | Galaxy A5: Sekunden bis Leader | OnePlus 7: Sekunden bis Leader | Verb. zur VIP am alten nach 5 s | Bemerkung |
| --- | --- | --- | --- | --- | --- |
| V1 | alt | | | | |
| V2 | alt | | | | |
| N1 | neu | | | | |
| N2 | neu | | | | |
| N3 | neu | | | | |
| N4 | neu | | | | |
| L5 | neu | | | | |

## Ergebnis 18.12.2026 (v0.1.0, ein Handy: Galaxy A5, Android 7)

**Vorher (vip-Image ohne Wächter):**

- V1 wach, prosit-c → prosit-a: Handy gut 3 s nach dem Auslösen beim neuen Leader. Bestanden.
- V2 gesperrt, prosit-a → prosit-b: **B1 nachgestellt.** Nach dem Wecken holte das Handy
  über 7 Minuten lang weiter Antworten von prosit-a (schreibgeschützt), ARP-Zeile für die
  VIP blieb auf prosit-a „REACHABLE“. prosit-a hatte die VIP nicht mehr; conntrack leitete
  die alte Verbindung weiter in den Container. Ohne Eingriff wäre das so geblieben.

**Wächter eingebaut** (`knoten.sh build vip`, altes Image als `prosit-vip-manager:vor-waechter`,
Neustart vip auf prosit-a, prosit-c, zuletzt Leader prosit-b):

- Auf prosit-a beendete der Wächter beim Start 5 alte Verbindungen; das festhängende Handy
  war 20 s später beim Leader prosit-b.
- Neustart vip auf dem Leader: Handy merkte keine Lücke, Rundruf erreichte 6 Geräte.

**Zufallsserie mit Wächter** (`infra/vip-zufallsserie.sh`, 12 Läufe, Zustand und Zeiten
gewürfelt, Leader reihum über alle drei Knoten): **12 von 12 bestanden.**

| Zustand | Läufe | Handy beim neuen Leader |
|---|---|---|
| wach | 5 | 4,7–9,1 s nach dem Umschalten |
| aus (Bildschirm) | 3 | 22,5–35,5 s nach dem Umschalten, noch im Schlaf; nach dem Wecken keine Lücke |
| doze (Tiefschlaf) | 4 | 15,6–17,1 s nach dem Wecken |

Auf dem jeweils alten Leader blieb nie eine umgeleitete Verbindung zur VIP übrig.
Das Skript wertete 4 Läufe zunächst falsch (alte Marke aus der abgebrochenen ersten Serie;
„aus“-Läufe, in denen das Handy den Leader schon im Schlaf fand). Beides ist im Skript behoben,
die Zahlen oben sind aus dem Handy-Protokoll nachgeprüft.

**T4 als Ausschalten gelaufen** (statt Kabelziehen: prosit-c meldete „Power key pressed short“ und
fuhr sauber herunter). prosit-a hatte die VIP nach 2 s, das Handy eine Lücke von 3,3 s, das Notebook
über die VIP keine. prosit-c kam nach knapp 2 Minuten als Replik zurück, holte die VIP nicht, sein
Wächter beendete 7 alte Verbindungen.

Noch offen: echtes Kabelziehen am Leader (alter Leader lebt weiter, entspricht Z3 der lokalen Übung),
Test mit einem neueren Android-Handy. Christoph am 18.12.: reicht so für das Fest.
