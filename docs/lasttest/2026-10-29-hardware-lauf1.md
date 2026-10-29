# Lasttest 29.10.2026, 19:12:14

- **Ziel:** https://prosit1.moehome.de/api
- **Dauer:** 62 min
- **Notiz:** Lauf 1 mit 0afcde7. Echte Hardware: Server prosit-a (i5-7300U, 4 Threads, 16 GB, Ubuntu 24.04, Docker HA-Stack ohne Partner B), Generator auf Laptop über WLAN PROSIT; Server hart beendet bei 30 min, Datenbank 20 s weg bei 43 min
- **Hardware, Netz, Softwarestand:** Server prosit-a: Intel i5-7300U (2 Kerne, 4 Threads), 16 GB RAM, Ubuntu 24.04, Docker-HA-Stack (Postgres 17, Caddy, keepalived) ohne Partner B. Generator auf einem Notebook (Intel Wireless-AC 8265) über das WLAN PROSIT, Server per Kabel am Access Point. Softwarestand siehe Notiz. CPU je Container: `apps/server/load/README.md`, Abschnitt „Auf echter Hardware“.

## Verlauf

- 19:12:14 Ziel https://prosit1.moehome.de/api: 18 Produkte, 10 Tische, 3 Stationen, angemeldet als Christoph
- 19:12:15 Drucker: Lasttest Küche (Agent), Lasttest Pizza-Ofen (Agent), Lasttest Theke (Agent)
- 19:12:16 Fahrplan "Festabend in einer Stunde" mit 14 Schritten
- 19:12:16 Fahrplan: Einlass: wenig Personal, ruhig
- 19:12:16 Einstellungen: 10 Bedienungen, Last normal, WLAN wackelig für 20 %, Stationen stabil
- 19:16:16 Fahrplan: Zelt füllt sich, alle Bedienungen da
- 19:16:16 Einstellungen: 30 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 19:22:16 Fahrplan: Stoßzeit
- 19:22:16 Einstellungen: 30 Bedienungen, Last spitze, WLAN wackelig für 50 %, Stationen stabil
- 19:28:16 Fahrplan: Access Point fällt 30 s aus
- 19:28:16 Funkloch für alle Geräte, 30 s
- 19:32:16 Fahrplan: Überlast: alle bestellen gleichzeitig
- 19:32:16 Einstellungen: 30 Bedienungen, Last ueberlast, WLAN wackelig für 50 %, Stationen stabil
- 19:37:16 Fahrplan: Zelt voll, WLAN schlecht, Stationen wackelig
- 19:37:16 Einstellungen: 30 Bedienungen, Last spitze, WLAN schlecht für 40 %, Stationen wackelig
- 19:40:16 Fahrplan: Strom an der Ausgabe weg: alle Drucker 90 s aus
- 19:40:16 Alle Drucker 90 s aus
- 19:45:16 Fahrplan: Ein Drittel der Bedienungen macht Pause
- 19:45:16 Einstellungen: 20 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 19:50:16 Fahrplan: Aushilfen dazu: 40 Bedienungen in der Stoßzeit
- 19:50:16 Einstellungen: 40 Bedienungen, Last spitze, WLAN wackelig für 30 %, Stationen stabil
- 19:58:16 Fahrplan: Küche steht: 2 Minuten keine neuen Bestellungen
- 19:58:16 Pausiert: keine neuen Bestellungen
- 20:00:16 Fahrplan: Nach der Pause stürmen alle los
- 20:00:16 Einstellungen: 40 Bedienungen, Last spitze (Pause 3 s), WLAN wackelig für 30 %, Stationen stabil
- 20:00:16 Weiter
- 20:03:16 Fahrplan: Beruhigung
- 20:03:16 Einstellungen: 30 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 20:08:16 Fahrplan: Ausklang
- 20:08:16 Einstellungen: 5 Bedienungen, Last normal, WLAN wackelig für 30 %, Stationen stabil
- 20:12:16 Fahrplan: Ende
- 20:12:16 Auslauf: keine neuen Aktionen, Störungen aus, Outboxen laufen leer

## Abgleich mit dem Server

13606 Positionen verfolgt: 13602 gebucht, 4 ausverkauft, 0 abgelehnt.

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
| Bon zu viel oder doppelt gedruckt | 1 | **prüfen** |
| Bon am Ende noch in der Warteschlange | 4531 | **prüfen** |
| Bon verfallen (älter als 30 min, nicht mehr gedruckt) | 0 | ok |

| Drucker | Weg | erwartet | gedruckt | doppelt | wartend | verfallen |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Lasttest Küche | Agent | 13 | 13 | 0 | 0 | 0 |
| Lasttest Pizza-Ofen | Agent | 11 | 11 | 0 | 0 | 0 |
| Lasttest Theke | Agent | 13156 | 8626 | 1 | 4531 | 0 |

## Verlauf je Minute

Werte der jeweils letzten Minute.

| Min | Einstellung | bestätigt/min | in Outboxen | offline | p95 Bestellung | p95 bis Station | p95 bis Bon | p95 Referenz |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 10 × normal, WLAN wackelig 20 % | 8 | 0 | 0 | 228 ms | 10.960 ms | 105 ms | 117 ms |
| 2 | 10 × normal, WLAN wackelig 20 % | 11 | 0 | 0 | 281 ms | 3.634 ms | 42 ms | 40 ms |
| 3 | 10 × normal, WLAN wackelig 20 % | 5 | 1 | 1 | 188 ms | 5.339 ms | 191 ms | 54 ms |
| 4 | 30 × normal, WLAN wackelig 30 % | 11 | 1 | 0 | 235 ms | 970 ms | 59 ms | 40 ms |
| 5 | 30 × normal, WLAN wackelig 30 % | 26 | 0 | 0 | 374 ms | 22.033 ms | 6.120 ms | 31 ms |
| 6 | 30 × normal, WLAN wackelig 30 % | 22 | 0 | 1 | 276 ms | 1.179 ms | 215 ms | 47 ms |
| 7 | 30 × normal, WLAN wackelig 30 % | 25 | 0 | 0 | 304 ms | 467 ms | 252 ms | 38 ms |
| 8 | 30 × normal, WLAN wackelig 30 % | 17 | 0 | 1 | 310 ms | 378 ms | 176 ms | 39 ms |
| 9 | 30 × normal, WLAN wackelig 30 % | 24 | 0 | 0 | 327 ms | 479 ms | 176 ms | 51 ms |
| 10 | 30 × spitze, WLAN wackelig 50 % | 18 | 0 | 0 | 265 ms | 495 ms | 184 ms | 33 ms |
| 11 | 30 × spitze, WLAN wackelig 50 % | 56 | 0 | 0 | 384 ms | 673 ms | 244 ms | 58 ms |
| 12 | 30 × spitze, WLAN wackelig 50 % | 85 | 2 | 0 | 362 ms | 972 ms | 436 ms | 47 ms |
| 13 | 30 × spitze, WLAN wackelig 50 % | 106 | 3 | 0 | 465 ms | 792 ms | 910 ms | 141 ms |
| 14 | 30 × spitze, WLAN wackelig 50 % | 111 | 1 | 0 | 546 ms | 1.002 ms | 853 ms | 188 ms |
| 15 | 30 × spitze, WLAN wackelig 50 % | 132 | 0 | 0 | 686 ms | 23.887 ms | 1.012 ms | 69 ms |
| 16 | 30 × spitze, WLAN wackelig 50 % | 116 | 2 | 33 | 725 ms | 5.579 ms | 2.209 ms | 63 ms |
| 17 | 30 × spitze, WLAN wackelig 50 % | 123 | 1 | 0 | 932 ms | 43.760 ms | 2.932 ms | 68 ms |
| 18 | 30 × spitze, WLAN wackelig 50 % | 111 | 0 | 1 | 721 ms | 5.350 ms | 2.232 ms | 97 ms |
| 19 | 30 × spitze, WLAN wackelig 50 % | 97 | 0 | 0 | 813 ms | 1.496 ms | 2.310 ms | 286 ms |
| 20 | 30 × ueberlast, WLAN wackelig 50 % | 109 | 3 | 0 | 851 ms | 1.396 ms | 2.291 ms | 162 ms |
| 21 | 30 × ueberlast, WLAN wackelig 50 % | 320 | 12 | 0 | 1.296 ms | 14.741 ms | 19.910 ms | 1.049 ms |
| 22 | 30 × ueberlast, WLAN wackelig 50 % | 284 | 6 | 0 | 1.954 ms | 22.196 ms | 48.233 ms | 1.096 ms |
| 23 | 30 × ueberlast, WLAN wackelig 50 % | 293 | 21 | 0 | 2.662 ms | 42.170 ms | 87.153 ms | 1.380 ms |
| 24 | 30 × ueberlast, WLAN wackelig 50 % | 291 | 9 | 0 | 4.256 ms | 28.649 ms | 138.122 ms | 2.113 ms |
| 25 | 30 × spitze, WLAN schlecht 40 % | 266 | 17 | 1 | 2.944 ms | 23.852 ms | 184.307 ms | 1.620 ms |
| 26 | 30 × spitze, WLAN schlecht 40 % | 113 | 10 | 2 | 2.614 ms | 25.609 ms | 204.468 ms | 680 ms |
| 27 | 30 × spitze, WLAN schlecht 40 % | 112 | 14 | 2 | 2.233 ms | 65.806 ms | 205.961 ms | 246 ms |
| 28 | 30 × spitze, WLAN schlecht 40 % | 110 | 14 | 5 | 1.874 ms | 127.074 ms | 202.030 ms | 467 ms |
| 29 | 30 × spitze, WLAN schlecht 40 % | 104 | 11 | 3 | 1.427 ms | 98.186 ms | 166.865 ms | 179 ms |
| 30 | 30 × spitze, WLAN schlecht 40 % | 113 | 17 | 1 | 2.141 ms | 54.064 ms | 266.417 ms | 219 ms |
| 31 | 30 × spitze, WLAN schlecht 40 % | 117 | 14 | 1 | 2.387 ms | 67.850 ms | 277.291 ms | 950 ms |
| 32 | 30 × spitze, WLAN schlecht 40 % | 121 | 2 | 0 | 1.770 ms | 70.364 ms | 273.176 ms | 250 ms |
| 33 | 20 × normal, WLAN wackelig 30 % | 126 | 4 | 2 | 2.182 ms | 5.365 ms | 253.868 ms | 715 ms |
| 34 | 20 × normal, WLAN wackelig 30 % | 27 | 0 | 0 | 1.638 ms | 66.265 ms | 278.695 ms | 562 ms |
| 35 | 20 × normal, WLAN wackelig 30 % | 12 | 0 | 0 | 1.672 ms | 2.817 ms | 288.144 ms | 322 ms |
| 36 | 20 × normal, WLAN wackelig 30 % | 16 | 0 | 0 | 1.477 ms | 3.159 ms | 276.985 ms | 378 ms |
| 37 | 20 × normal, WLAN wackelig 30 % | 16 | 0 | 0 | 1.521 ms | 2.713 ms | 281.092 ms | 222 ms |
| 38 | 40 × spitze, WLAN wackelig 30 % | 11 | 0 | 0 | 800 ms | 3.277 ms | 272.936 ms | 352 ms |
| 39 | 40 × spitze, WLAN wackelig 30 % | 127 | 3 | 0 | 2.300 ms | 9.878 ms | 297.650 ms | 949 ms |
| 40 | 40 × spitze, WLAN wackelig 30 % | 131 | 7 | 1 | 2.872 ms | 15.507 ms | 333.464 ms | 1.281 ms |
| 41 | 40 × spitze, WLAN wackelig 30 % | 159 | 3 | 0 | 3.071 ms | 20.115 ms | 390.664 ms | 3.633 ms |
| 42 | 40 × spitze, WLAN wackelig 30 % | 144 | 1 | 0 | 2.564 ms | 9.051 ms | 439.652 ms | 1.219 ms |
| 43 | 40 × spitze, WLAN wackelig 30 % | 103 | 42 | 0 | 2.456 ms | 5.175 ms | 469.055 ms | 905 ms |
| 44 | 40 × spitze, WLAN wackelig 30 % | 115 | 45 | 0 | 14.525 ms | 49.191 ms | 523.292 ms | 3.011 ms |
| 45 | 40 × spitze, WLAN wackelig 30 % | 179 | 9 | 0 | 13.692 ms | 81.183 ms | 597.533 ms | 7.364 ms |
| 46 | Pause, 40 × spitze, WLAN wackelig 30 % | 130 | 0 | 0 | 3.536 ms | 8.502 ms | 647.758 ms | 657 ms |
| 47 | Pause, 40 × spitze, WLAN wackelig 30 % | 0 | 0 | 0 | 0 ms | 0 ms | 672.584 ms | 467 ms |
| 48 | 40 × spitze (3 s), WLAN wackelig 30 % | 15 | 8 | 1 | 2.500 ms | 0 ms | 695.072 ms | 537 ms |
| 49 | 40 × spitze (3 s), WLAN wackelig 30 % | 196 | 122 | 0 | 17.288 ms | 30.087 ms | 732.768 ms | 6.952 ms |
| 50 | 40 × spitze (3 s), WLAN wackelig 30 % | 126 | 390 | 1 | 17.699 ms | 0 ms | 813.032 ms | 7.522 ms |
| 51 | 30 × normal, WLAN wackelig 30 % | 226 | 587 | 0 | 17.287 ms | 0 ms | 869.143 ms | 4.654 ms |
| 52 | 30 × normal, WLAN wackelig 30 % | 254 | 356 | 0 | 14.013 ms | 176.521 ms | 927.001 ms | 7.943 ms |
| 53 | 30 × normal, WLAN wackelig 30 % | 266 | 106 | 0 | 9.745 ms | 185.522 ms | 0 ms | 7.812 ms |
| 54 | 30 × normal, WLAN wackelig 30 % | 125 | 1 | 0 | 9.926 ms | 233.280 ms | 1.053.922 ms | 5.580 ms |
| 55 | 30 × normal, WLAN wackelig 30 % | 22 | 0 | 0 | 2.383 ms | 192.257 ms | 1.086.615 ms | 1.008 ms |
| 56 | 5 × normal, WLAN wackelig 30 % | 23 | 0 | 0 | 1.810 ms | 9.439 ms | 1.116.745 ms | 1.252 ms |
| 57 | 5 × normal, WLAN wackelig 30 % | 3 | 0 | 0 | 1.717 ms | 6.930 ms | 1.145.531 ms | 928 ms |
| 58 | 5 × normal, WLAN wackelig 30 % | 3 | 0 | 0 | 1.204 ms | 6.454 ms | 1.158.744 ms | 688 ms |
| 59 | 5 × normal, WLAN wackelig 30 % | 3 | 0 | 0 | 2.710 ms | 24.282 ms | 1.175.050 ms | 1.417 ms |
| 60 | 5 × normal, WLAN wackelig 30 % | 5 | 0 | 0 | 3.990 ms | 13.214 ms | 1.196.318 ms | 1.420 ms |
| 61 | 5 × normal, WLAN wackelig 30 % | 0 | 0 | 0 | 0 ms | 0 ms | 1.202.544 ms | 811 ms |
| 62 | 5 × normal, WLAN wackelig 30 % | 0 | 0 | 0 | 0 ms | 0 ms | 1.208.195 ms | 548 ms |

## Zähler

| Was | Anzahl |
| --- | ---: |
| Agent: Quittung aufgegeben | 1 |
| Bestellungen angetippt | 6031 |
| Bestellungen bestätigt | 6031 |
| Bestellungen erst nach Wiederholung bestätigt | 219 |
| Bons gedruckt (Agent) | 8650 |
| GET /stations/:id/open-lines → 500 | 15 |
| GET /stations/:id/open-lines → 502 | 13 |
| GET /tables/:id/bill → 502 | 5 |
| GET /tables/overview → 502 | 53 |
| POST /order-lines/print-batch → 409 | 71 |
| POST /order-lines/print-batch → 500 | 1 |
| POST /order-lines/print-batch → 502 | 2 |
| POST /orders → 500 | 19 |
| POST /orders → 502 | 15 |
| POST /tables/:id/pay → 409 | 130 |
| POST /tables/:id/pay → 502 | 5 |
| Zahlungen abgelehnt | 130 |
| Zahlungen bestätigt | 1124 |
| Zahlungen erst nach Wiederholung bestätigt | 30 |
| Zahlungen ohne Gewissheit aufgegeben | 6 |

## Antwortzeiten der virtuellen Geräte

Gemessen auf dem Gerät, mit der simulierten WLAN-Störung. „Bestellung → Station" reicht vom Antippen bis zur Anzeige an der Station, ohne das gewollte Änderungsfenster der Station, getrennt nach dem WLAN der Bedienung.

| Messgröße | Anzahl | Fehler | p50 | p95 | p99 | max | Ø KB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Agent: Abholen (Long-Poll) | 1187 | 15 (verbindung 2, timeout 13) | 1.595 ms | 25.757 ms | 30.822 ms | 36.270 ms |  |
| Bestellung → Station (Bedienung schlecht) | 734 | 0 | 3.663 ms | 72.833 ms | 104.378 ms | 137.674 ms |  |
| Bestellung → Station (Bedienung stabil) | 8564 | 0 | 3.084 ms | 149.147 ms | 183.875 ms | 223.946 ms |  |
| Bestellung → Station (Bedienung wackelig) | 4304 | 0 | 3.126 ms | 169.259 ms | 214.267 ms | 238.207 ms |  |
| Fertigmeldung → Bon (Agent) | 8648 | 0 | 256.236 ms | 1.197.209 ms | 1.205.735 ms | 1.209.230 ms |  |
| Fertigmeldung → Bon am Drucker | 8648 | 0 | 256.236 ms | 1.197.209 ms | 1.205.735 ms | 1.209.230 ms |  |
| GET /menu | 194 | 0 | 109 ms | 287 ms | 326 ms | 331 ms | 7.6 |
| GET /stations/:id/open-lines | 45661 | 3748 (verbindung 17, offline 4, antwort_verloren 81, timeout 3618, http_502 13, http_500 15) | 729 ms | 5.387 ms | 7.397 ms | 10.178 ms | 912.8 |
| GET /tables/:id/bill | 1484 | 147 (offline 38, antwort_verloren 9, timeout 95, http_502 5) | 313 ms | 2.349 ms | 5.323 ms | 8.325 ms | 2 |
| GET /tables/overview | 448000 | 25877 (timeout 23203, antwort_verloren 2144, offline 138, verbindung 339, http_502 53) | 273 ms | 3.795 ms | 6.753 ms | 8.786 ms | 1 |
| Outbox: angetippt → bestätigt | 6031 | 0 | 1.452 ms | 120.661 ms | 172.880 ms | 209.525 ms |  |
| POST /login | 50 | 0 | 74 ms | 649 ms | 970 ms | 970 ms | 0.6 |
| POST /order-lines/print-batch | 1067 | 48 (offline 21, antwort_verloren 1, verbindung 1, http_502 2, http_500 1, timeout 22) | 524 ms | 3.842 ms | 6.096 ms | 7.704 ms | 0.5 |
| POST /orders | 6031 | 452 (timeout 110, offline 253, antwort_verloren 22, verbindung 33, http_502 15, http_500 19) | 1.140 ms | 10.070 ms | 16.378 ms | 21.368 ms | 0.2 |
| POST /tables/:id/pay | 1254 | 78 (timeout 56, antwort_verloren 11, offline 6, http_502 5) | 901 ms | 3.513 ms | 6.247 ms | 14.059 ms | 0 |
| Referenz: GET /health ohne Störung | 1532 | 19 (http_502 3, keine_antwort 16) | 65 ms | 1.213 ms | 4.372 ms | 7.943 ms | 0 |

## Echte Geräte im Messmodus

| Gerät | Ansicht | Anfragen | Fehler | p50 | p95 | p99 | max |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Anna | tables | 1093 | 66 | 3.856 ms | 8.000 ms | 8.002 ms | 8.100 ms |
