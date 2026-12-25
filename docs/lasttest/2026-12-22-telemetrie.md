# Lasttest: Messung im Betrieb, aus gegen an

Frage: Stört die Telemetrie (`docs/konzept-telemetrie.md`, Stufe 1) den Betrieb?

**Ergebnis: kein erkennbarer Unterschied**, obwohl die Geräte 20-mal so oft meldeten und der Server
20-mal so oft schrieb wie im Betrieb.

## Aufbau

- Sechs Läufe zu je 2 Minuten nacheinander, Reihenfolge aus, an, an, aus, aus, an
- 30 Bedienungen, Profil `spitze`, die Hälfte mit WLAN `wackelig`, 3 Stationen, Drucker gemischt
- Vor jedem Lauf frische Demodatenbank und neu gestarteter Server
- Generator, Server und Postgres 17 (Container) auf einem Entwicklungsrechner. Die Werte sagen
  nichts über das Tempo eines Festservers, nur über den Unterschied.
- `--telemetrie an|aus --telemetrie-takt 20`; der Schreibabstand des Servers war für den Test
  von 5 Minuten auf 15 Sekunden verkürzt

## Zahlen je Lauf

| | aus 1 | aus 4 | aus 5 | an 2 | an 3 | an 6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Bestellungen angetippt = bestätigt | 211 | 198 | 200 | 220 | 205 | 240 |
| Bestellung senden, p50 (ms) | 153 | 160 | 108 | 115 | 123 | 122 |
| Bestellung senden, p95 (ms) | 323 | 905 | 311 | 309 | 340 | 308 |
| Kassieren, p95 (ms) | 355 | 373 | 324 | 330 | 327 | 353 |
| Tischübersicht, p95 (ms) | 250 | 253 | 249 | 248 | 247 | 253 |
| Stationsliste, p95 (ms) | 91 | 89 | 79 | 83 | 78 | 78 |
| `/health` ohne Störung, p95 (ms) | 20 | 22 | 18 | 19 | 20 | 18 |
| Server-CPU (s) | 19,3 | 15,8 | 16,4 | 19,6 | 18,4 | 17,2 |
| Postgres-CPU (s) | 17,4 | 16,7 | 17,6 | 18,8 | 16,7 | 17,8 |
| Telemetrie-Pakete gespeichert | – | – | – | 528 | 489 | 490 |

- In allen Läufen: nichts verloren, nichts doppelt bezahlt, alle Bons genau einmal gedruckt.
- Server-CPU im Mittel 18,4 statt 17,2 s. Das liegt innerhalb der Streuung der Läufe untereinander.
- Der Ausreißer in „aus 4" entstand ohne Messung, der Server stand dort einmal 3,8 s. Aussetzer
  über 1 s gab es auch in „an 3" und „an 6". Ihre Ursache ist nicht geklärt.
- „Gebucht, aber nie an der Station angezeigt" meldete jeder Lauf (168 bis 269). Vermutlich liegt
  das an der Obergrenze von 200 offenen Positionen je Station (`OPEN_LINES_LIMIT`), denn die Theke
  kam nicht hinterher. „Bestellung → Station" ist deshalb hier nicht vergleichbar.

## Ausfall des führenden Knotens (2026-12-23)

Übungscluster mit drei Knoten auf einem Rechner (`infra/docker-compose.cluster-uebung.yml`). Sechs
virtuelle Geräte messen mit der Klasse aus der App, 40-mal so schnell wie im Betrieb, der Server
schreibt alle 20 Sekunden. Mittendrin werden Datenbank und Server des führenden Knotens mit
`docker kill` beendet. Danach senden die Geräte an den neuen, wie über die VIP.

| | |
| --- | ---: |
| Pakete, die beim Ausfall nur im Speicher des Servers lagen | 9 |
| davon danach in der Datenbank (vom Gerät neu geschickt) | 9 |
| Am Ende fehlend, von 83 geprüften | 0 |
| Doppelt gespeichert, von 94 | 0 |
| Vom Gerät gelöscht, aber nicht in der Datenbank | 0 |

Ein Durchlauf, ohne Bestellungen nebenher.

## Nicht geprüft

Echte Handys (Akku, Bildschirmsperre), lange Laufzeit.
