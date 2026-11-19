# Lasttest 29.10.2026, 20:29:22

- **Ziel:** https://prosit1.moehome.de/api
- **Dauer:** 60 min
- **Notiz:** Echte Hardware, Lauf 2 mit 176100a (Drosselung, Freigabe-Ereignis, Indizes; virtuelle Station 60 je Takt): Server prosit-a (i5-7300U, 4 Threads, 16 GB, Ubuntu 24.04, Docker HA-Stack ohne Partner B), Generator auf Laptop über WLAN PROSIT; Server hart beendet bei 30 min, Datenbank 20 s weg bei 43 min
- **Hardware, Netz, Softwarestand:** Server prosit-a: Intel i5-7300U (2 Kerne, 4 Threads), 16 GB RAM, Ubuntu 24.04, Docker-HA-Stack (Postgres 17, Caddy, keepalived) ohne Partner B. Generator auf einem Notebook (Intel Wireless-AC 8265) über das WLAN PROSIT, Server per Kabel am Access Point. Softwarestand siehe Notiz. CPU je Container: `apps/server/load/README.md`, Abschnitt „Auf echter Hardware“.
- **Zwischenfall:** Von Minute 10 bis 16 hatte das Notebook mit dem Generator kein WLAN (der Treiber trennte die Verbindung, das Profil verband nicht von selbst neu). Server und Access Point liefen durch. Die Outboxen füllten sich auf gut 500 und liefen danach mit rund 680 Bestellungen pro Minute leer; die hohen p95-Werte „bis Station“ und „Outbox“ stammen daraus.

## Verlauf

- 20:29:23 Ziel https://prosit1.moehome.de/api: 18 Produkte, 10 Tische, 3 Stationen, angemeldet als Christoph
- 20:29:23 Drucker: Lasttest Küche (Agent), Lasttest Pizza-Ofen (Agent), Lasttest Theke (Agent)
- 20:29:23 Fahrplan "Festabend in einer Stunde" mit 14 Schritten
- 20:29:23 Fahrplan: Einlass: wenig Personal, ruhig
- 20:29:23 Einstellungen: 10 Bedienungen, Last normal, WLAN wackelig für 20 %, Stationen stabil
- 20:33:23 Fahrplan: Zelt füllt sich, alle Bedienungen da
- 20:33:24 Einstellungen: 30 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 20:39:23 Fahrplan: Stoßzeit
- 20:39:23 Einstellungen: 30 Bedienungen, Last spitze, WLAN wackelig für 50 %, Stationen stabil
- 20:45:23 Fahrplan: Access Point fällt 30 s aus
- 20:45:23 Funkloch für alle Geräte, 30 s
- 20:49:23 Fahrplan: Überlast: alle bestellen gleichzeitig
- 20:49:23 Einstellungen: 30 Bedienungen, Last ueberlast, WLAN wackelig für 50 %, Stationen stabil
- 20:54:23 Fahrplan: Zelt voll, WLAN schlecht, Stationen wackelig
- 20:54:23 Einstellungen: 30 Bedienungen, Last spitze, WLAN schlecht für 40 %, Stationen wackelig
- 20:57:23 Fahrplan: Strom an der Ausgabe weg: alle Drucker 90 s aus
- 20:57:23 Alle Drucker 90 s aus
- 21:02:23 Fahrplan: Ein Drittel der Bedienungen macht Pause
- 21:02:23 Einstellungen: 20 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 21:07:23 Fahrplan: Aushilfen dazu: 40 Bedienungen in der Stoßzeit
- 21:07:24 Einstellungen: 40 Bedienungen, Last spitze, WLAN wackelig für 30 %, Stationen stabil
- 21:15:23 Fahrplan: Küche steht: 2 Minuten keine neuen Bestellungen
- 21:15:23 Pausiert: keine neuen Bestellungen
- 21:17:23 Fahrplan: Nach der Pause stürmen alle los
- 21:17:23 Einstellungen: 40 Bedienungen, Last spitze (Pause 3 s), WLAN wackelig für 30 %, Stationen stabil
- 21:17:23 Weiter
- 21:20:23 Fahrplan: Beruhigung
- 21:20:23 Einstellungen: 30 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 21:25:23 Fahrplan: Ausklang
- 21:25:23 Einstellungen: 5 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 21:29:23 Fahrplan: Ende
- 21:29:23 Auslauf: keine neuen Aktionen, Störungen aus, Outboxen laufen leer

## Abgleich mit dem Server

15103 Positionen verfolgt: 15101 gebucht, 2 ausverkauft, 0 abgelehnt.

| Prüfung | Anzahl | |
| --- | ---: | --- |
| Tische, die der Abgleich nicht lesen konnte (Server am Ende nicht erreichbar?) | 0 | ok |
| Verloren (bestätigt gebucht, beim Server nicht da) | 0 | ok |
| Am Ende noch in einer Outbox | 0 | ok |
| Gebucht, obwohl die Antwort nie ankam | 0 | ok |
| Gebucht, aber nie an der Station angezeigt | 0 | ok |
| Mehr bezahlt als kassiert (Doppelbuchung) | 0 | ok |
| Kassieren bestätigt, beim Server nicht bezahlt | 0 | ok |
| Bon verloren (abgeschlossen, nie gedruckt, nicht mehr in der Warteschlange) | 0 | ok |
| Bon zu viel oder doppelt gedruckt | 3 | **prüfen** |
| Bon am Ende noch in der Warteschlange | 0 | ok |
| Bon verfallen (älter als 30 min, nicht mehr gedruckt) | 0 | ok |

| Drucker | Weg | erwartet | gedruckt | doppelt | wartend | verfallen |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Lasttest Küche | Agent | 17 | 17 | 0 | 0 | 0 |
| Lasttest Pizza-Ofen | Agent | 11 | 11 | 0 | 0 | 0 |
| Lasttest Theke | Agent | 15051 | 15051 | 3 | 0 | 0 |

## Verlauf je Minute

Werte der jeweils letzten Minute.

| Min | Einstellung | bestätigt/min | in Outboxen | offline | p95 Bestellung | p95 bis Station | p95 bis Bon | p95 Referenz |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 10 × normal, WLAN wackelig 20 % | 6 | 0 | 0 | 236 ms | 772 ms | 0 ms | 63 ms |
| 2 | 10 × normal, WLAN wackelig 20 % | 9 | 0 | 0 | 197 ms | 1.203 ms | 37 ms | 104 ms |
| 3 | 10 × normal, WLAN wackelig 20 % | 10 | 0 | 0 | 342 ms | 1.589 ms | 24.231 ms | 120 ms |
| 4 | 30 × normal, WLAN wackelig 30 % | 7 | 0 | 0 | 138 ms | 963 ms | 18.605 ms | 82 ms |
| 5 | 30 × normal, WLAN wackelig 30 % | 27 | 0 | 0 | 296 ms | 1.181 ms | 12.145 ms | 118 ms |
| 6 | 30 × normal, WLAN wackelig 30 % | 23 | 0 | 1 | 234 ms | 891 ms | 140 ms | 93 ms |
| 7 | 30 × normal, WLAN wackelig 30 % | 26 | 0 | 0 | 294 ms | 1.125 ms | 193 ms | 50 ms |
| 8 | 30 × normal, WLAN wackelig 30 % | 26 | 0 | 0 | 288 ms | 981 ms | 222 ms | 79 ms |
| 9 | 30 × normal, WLAN wackelig 30 % | 24 | 0 | 0 | 326 ms | 1.021 ms | 196 ms | 113 ms |
| 10 | 30 × spitze, WLAN wackelig 50 % | 23 | 1 | 0 | 416 ms | 1.095 ms | 208 ms | 74 ms |
| 11 | 30 × spitze, WLAN wackelig 50 % | 15 | 47 | 0 | 1.516 ms | 919 ms | 200 ms | 484 ms |
| 12 | 30 × spitze, WLAN wackelig 50 % | 0 | 141 | 0 | 0 ms | 0 ms | 42.214 ms | 0 ms |
| 13 | 30 × spitze, WLAN wackelig 50 % | 0 | 254 | 0 | 0 ms | 0 ms | 0 ms | 0 ms |
| 14 | 30 × spitze, WLAN wackelig 50 % | 0 | 379 | 0 | 0 ms | 0 ms | 0 ms | 0 ms |
| 15 | 30 × spitze, WLAN wackelig 50 % | 0 | 482 | 0 | 0 ms | 0 ms | 0 ms | 0 ms |
| 16 | 30 × spitze, WLAN wackelig 50 % | 0 | 599 | 33 | 0 ms | 0 ms | 0 ms | 0 ms |
| 17 | 30 × spitze, WLAN wackelig 50 % | 659 | 48 | 1 | 396 ms | 355.655 ms | 7.370 ms | 608 ms |
| 18 | 30 × spitze, WLAN wackelig 50 % | 168 | 1 | 0 | 545 ms | 328.091 ms | 4.800 ms | 131 ms |
| 19 | 30 × spitze, WLAN wackelig 50 % | 114 | 0 | 0 | 378 ms | 15.727 ms | 6.321 ms | 231 ms |
| 20 | 30 × ueberlast, WLAN wackelig 50 % | 104 | 1 | 0 | 445 ms | 1.301 ms | 878 ms | 267 ms |
| 21 | 30 × ueberlast, WLAN wackelig 50 % | 230 | 1 | 0 | 439 ms | 1.281 ms | 1.222 ms | 90 ms |
| 22 | 30 × ueberlast, WLAN wackelig 50 % | 315 | 4 | 0 | 446 ms | 1.249 ms | 2.046 ms | 417 ms |
| 23 | 30 × ueberlast, WLAN wackelig 50 % | 319 | 7 | 1 | 497 ms | 15.739 ms | 2.229 ms | 214 ms |
| 24 | 30 × ueberlast, WLAN wackelig 50 % | 318 | 9 | 0 | 541 ms | 18.270 ms | 2.408 ms | 324 ms |
| 25 | 30 × spitze, WLAN schlecht 40 % | 316 | 4 | 1 | 477 ms | 15.415 ms | 2.094 ms | 99 ms |
| 26 | 30 × spitze, WLAN schlecht 40 % | 104 | 18 | 2 | 955 ms | 24.144 ms | 2.412 ms | 438 ms |
| 27 | 30 × spitze, WLAN schlecht 40 % | 126 | 8 | 4 | 1.059 ms | 64.549 ms | 2.752 ms | 219 ms |
| 28 | 30 × spitze, WLAN schlecht 40 % | 92 | 14 | 5 | 904 ms | 84.747 ms | 10.994 ms | 299 ms |
| 29 | 30 × spitze, WLAN schlecht 40 % | 120 | 9 | 3 | 1.170 ms | 91.898 ms | 14.369 ms | 321 ms |
| 30 | 30 × spitze, WLAN schlecht 40 % | 112 | 16 | 1 | 1.143 ms | 93.070 ms | 87.870 ms | 412 ms |
| 31 | 30 × spitze, WLAN schlecht 40 % | 131 | 3 | 1 | 918 ms | 25.698 ms | 44.921 ms | 86 ms |
| 32 | 30 × spitze, WLAN schlecht 40 % | 110 | 3 | 1 | 1.081 ms | 39.314 ms | 4.666 ms | 66 ms |
| 33 | 20 × normal, WLAN wackelig 30 % | 102 | 14 | 1 | 1.134 ms | 23.110 ms | 13.003 ms | 260 ms |
| 34 | 20 × normal, WLAN wackelig 30 % | 39 | 3 | 0 | 477 ms | 64.501 ms | 6.800 ms | 215 ms |
| 35 | 20 × normal, WLAN wackelig 30 % | 22 | 0 | 0 | 966 ms | 23.267 ms | 12.550 ms | 392 ms |
| 36 | 20 × normal, WLAN wackelig 30 % | 19 | 0 | 0 | 505 ms | 2.656 ms | 14.608 ms | 410 ms |
| 37 | 20 × normal, WLAN wackelig 30 % | 17 | 0 | 0 | 891 ms | 1.933 ms | 23.011 ms | 337 ms |
| 38 | 40 × spitze, WLAN wackelig 30 % | 5 | 0 | 0 | 270 ms | 814 ms | 31.027 ms | 275 ms |
| 39 | 40 × spitze, WLAN wackelig 30 % | 144 | 2 | 0 | 405 ms | 1.777 ms | 34.894 ms | 133 ms |
| 40 | 40 × spitze, WLAN wackelig 30 % | 168 | 1 | 0 | 448 ms | 7.884 ms | 6.600 ms | 126 ms |
| 41 | 40 × spitze, WLAN wackelig 30 % | 155 | 6 | 1 | 415 ms | 22.834 ms | 3.712 ms | 104 ms |
| 42 | 40 × spitze, WLAN wackelig 30 % | 167 | 2 | 0 | 682 ms | 23.448 ms | 5.640 ms | 366 ms |
| 43 | 40 × spitze, WLAN wackelig 30 % | 131 | 24 | 0 | 387 ms | 11.153 ms | 4.479 ms | 116 ms |
| 44 | 40 × spitze, WLAN wackelig 30 % | 172 | 1 | 0 | 7.606 ms | 27.141 ms | 7.066 ms | 138 ms |
| 45 | 40 × spitze, WLAN wackelig 30 % | 154 | 4 | 0 | 438 ms | 1.473 ms | 4.550 ms | 120 ms |
| 46 | Pause, 40 × spitze, WLAN wackelig 30 % | 162 | 0 | 0 | 452 ms | 1.617 ms | 4.696 ms | 113 ms |
| 47 | Pause, 40 × spitze, WLAN wackelig 30 % | 0 | 0 | 0 | 0 ms | 0 ms | 4.459 ms | 101 ms |
| 48 | 40 × spitze (3 s), WLAN wackelig 30 % | 6 | 0 | 1 | 325 ms | 1.122 ms | 8.819 ms | 98 ms |
| 49 | 40 × spitze (3 s), WLAN wackelig 30 % | 461 | 15 | 0 | 583 ms | 22.603 ms | 51.559 ms | 178 ms |
| 50 | 40 × spitze (3 s), WLAN wackelig 30 % | 563 | 15 | 0 | 845 ms | 19.965 ms | 15.758 ms | 290 ms |
| 51 | 30 × normal, WLAN wackelig 30 % | 550 | 16 | 0 | 1.127 ms | 25.670 ms | 42.662 ms | 148 ms |
| 52 | 30 × normal, WLAN wackelig 30 % | 52 | 0 | 0 | 921 ms | 39.429 ms | 73.967 ms | 278 ms |
| 53 | 30 × normal, WLAN wackelig 30 % | 15 | 0 | 0 | 836 ms | 5.220 ms | 103.489 ms | 239 ms |
| 54 | 30 × normal, WLAN wackelig 30 % | 22 | 1 | 0 | 718 ms | 5.464 ms | 130.534 ms | 124 ms |
| 55 | 30 × normal, WLAN wackelig 30 % | 30 | 1 | 0 | 828 ms | 5.277 ms | 144.160 ms | 205 ms |
| 56 | 5 × normal, WLAN wackelig 30 % | 25 | 0 | 1 | 635 ms | 4.972 ms | 132.822 ms | 170 ms |
| 57 | 5 × normal, WLAN wackelig 30 % | 7 | 0 | 0 | 638 ms | 8.485 ms | 21.165 ms | 82 ms |
| 58 | 5 × normal, WLAN wackelig 30 % | 1 | 0 | 0 | 177 ms | 1.727 ms | 22.929 ms | 98 ms |
| 59 | 5 × normal, WLAN wackelig 30 % | 3 | 0 | 0 | 298 ms | 2.628 ms | 41.180 ms | 109 ms |
| 60 | 5 × normal, WLAN wackelig 30 % | 5 | 0 | 0 | 642 ms | 3.223 ms | 93.705 ms | 38 ms |

## Zähler

| Was | Anzahl |
| --- | ---: |
| Agent: Quittung aufgegeben | 3 |
| Bestellungen angetippt | 6734 |
| Bestellungen bestätigt | 6734 |
| Bestellungen erst nach Wiederholung bestätigt | 167 |
| Bons gedruckt (Agent) | 15079 |
| GET /stations/:id/open-lines → 500 | 3 |
| GET /stations/:id/open-lines → 502 | 2 |
| GET /tables/:id/bill → 502 | 1 |
| GET /tables/overview → 502 | 18 |
| POST /order-lines/print-batch → 409 | 104 |
| POST /order-lines/print-batch → 502 | 3 |
| POST /orders → 500 | 13 |
| POST /orders → 502 | 26 |
| POST /tables/:id/pay → 409 | 84 |
| POST /tables/:id/pay → 500 | 1 |
| Zahlungen abgelehnt | 84 |
| Zahlungen bestätigt | 1364 |
| Zahlungen erst nach Wiederholung bestätigt | 9 |
| Zahlungen ohne Gewissheit aufgegeben | 2 |

## Antwortzeiten der virtuellen Geräte

Gemessen auf dem Gerät, mit der simulierten WLAN-Störung. „Bestellung → Station" reicht vom Antippen bis zur Anzeige an der Station, ohne das gewollte Änderungsfenster der Station, getrennt nach dem WLAN der Bedienung.

| Messgröße | Anzahl | Fehler | p50 | p95 | p99 | max | Ø KB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Agent: Abholen (Long-Poll) | 2043 | 84 (verbindung 84) | 946 ms | 25.098 ms | 25.226 ms | 32.633 ms |  |
| Bestellung → Station (Bedienung schlecht) | 708 | 0 | 1.646 ms | 64.501 ms | 93.070 ms | 104.015 ms |  |
| Bestellung → Station (Bedienung stabil) | 9609 | 0 | 1.120 ms | 161.516 ms | 330.160 ms | 388.236 ms |  |
| Bestellung → Station (Bedienung wackelig) | 4784 | 0 | 1.242 ms | 248.976 ms | 350.840 ms | 415.363 ms |  |
| Fertigmeldung → Bon (Agent) | 15065 | 0 | 2.782 ms | 126.412 ms | 142.359 ms | 145.251 ms |  |
| Fertigmeldung → Bon am Drucker | 15065 | 0 | 2.782 ms | 126.412 ms | 142.359 ms | 145.251 ms |  |
| GET /menu | 304 | 1 (timeout 1) | 141 ms | 333 ms | 396 ms | 482 ms | 7.6 |
| GET /stations/:id/open-lines | 14274 | 124 (verbindung 8, timeout 73, offline 7, antwort_verloren 31, http_502 2, http_500 3) | 396 ms | 3.518 ms | 5.300 ms | 8.006 ms | 1037.8 |
| GET /tables/:id/bill | 1775 | 89 (antwort_verloren 9, verbindung 5, timeout 54, offline 20, http_502 1) | 125 ms | 599 ms | 1.058 ms | 7.401 ms | 1.7 |
| GET /tables/overview | 143462 | 1889 (antwort_verloren 577, timeout 1109, verbindung 79, offline 106, http_502 18) | 131 ms | 581 ms | 1.008 ms | 7.439 ms | 1 |
| Outbox: angetippt → bestätigt | 6734 | 0 | 390 ms | 183.328 ms | 329.482 ms | 414.806 ms |  |
| POST /login | 50 | 0 | 62 ms | 311 ms | 391 ms | 391 ms | 0.6 |
| POST /order-lines/print-batch | 1677 | 75 (verbindung 1, timeout 38, offline 24, antwort_verloren 9, http_502 3) | 187 ms | 624 ms | 1.267 ms | 2.888 ms | 0.4 |
| POST /orders | 6734 | 689 (verbindung 404, offline 177, timeout 34, antwort_verloren 35, http_502 26, http_500 13) | 235 ms | 815 ms | 1.190 ms | 9.135 ms | 0.2 |
| POST /tables/:id/pay | 1448 | 25 (timeout 9, antwort_verloren 9, offline 6, http_500 1) | 228 ms | 770 ms | 1.127 ms | 7.519 ms | 0 |
| Referenz: GET /health ohne Störung | 1559 | 42 (keine_antwort 39, http_502 3) | 23 ms | 198 ms | 435 ms | 7.226 ms | 0 |

## Echte Geräte im Messmodus

Keine. Auf echten Geräten die App einmal mit `?messen=1` öffnen, dann melden sie hierher.
