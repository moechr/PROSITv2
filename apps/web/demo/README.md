# Demo-/Probierbetrieb

Öffnet mehrere echte Browserfenster, jedes schon in seiner Rolle angemeldet
und als Kachelraster auf dem Bildschirm angeordnet. Danach passiert nichts
mehr von allein — die Fenster sind zum **selbst Bedienen, Ausprobieren und
Vorführen** da.

```bash
npm run demo
```

Beenden mit **Strg+C**, das schließt alle Fenster zusammen.

## Abgrenzung zum Stresstest

|  | `npm run stress` | `npm run demo` |
|---|---|---|
| Wer bedient | Automaten | du |
| Zweck | Last, Ausfallszenarien, Messwerte | zeigen, ausprobieren, nachstellen |
| Steuerung | Regler auf einer Steuerseite | keine — es sind normale Fenster |
| Protokoll | JSONL + `stress:analyze` | keins |

Beide öffnen echte, sichtbare Fenster; nur greift hier niemand hinein.

## Rollen wählen

```bash
npm run demo -- --rollen=bedienung,station,kasse,verwaltung,agent
npm run demo -- --bedienungen=2          # zwei Bedienungen gleichzeitig
npm run demo -- --breite=2560 --hoehe=1440
```

| Rolle | Fenster |
|---|---|
| `bedienung` | Bestellansicht, angemeldet als Personal aus der Verwaltung |
| `station` | **je ein Fenster pro echter Ausgabestelle** — die Liste kommt vom Server, nicht aus einer festen Aufzählung |
| `supervision` | die kombinierte Alle-Stationen-Ansicht |
| `kasse` | POS-Kasse (nur wenn Direktverkauf in der Verwaltung eingeschaltet ist) |
| `verwaltung` | Verwaltungsbereich |
| `agent` | Oberfläche des Druck-Agenten (`http://127.0.0.1:7070`) |
| `emulator` | Bondrucker-Emulator — eigenes Programm, zeigt den Bon so, wie ihn ein Drucker versteht |

Ohne `--rollen` wird `bedienung,station,kasse,agent,emulator` geöffnet — der
ganze Weg, den man beim Vorführen zeigen will: jemand bestellt, die Ausgabe
arbeitet ab, und der Bon läuft sichtbar bis in den Drucker.

**Fenstergrößen** richten sich nach der Rolle: Bestellansicht und Kasse
hochkant wie am Handy (sie sind mobile-first gebaut), Ausgabestellen,
Verwaltung und Agent breit im Querformat — so hängen sie im Betrieb an
Monitoren, und die Splitscreen-Ansicht der Ausgabe braucht die Breite auch.

## Adressen

Standard ist der Dev-Betrieb. Anders per Umgebungsvariable:

```bash
DEMO_BASE_URL=http://192.168.1.10:5183 DEMO_API_BASE=http://192.168.1.10:3000 npm run demo
```

`DEMO_AGENT_URL` entsprechend für die Agent-Oberfläche.

## Wenn etwas fehlt

- **„Keine Ausgabestellen gefunden"** — läuft der Server? Sind in der
  Verwaltung Stationen angelegt?
- **„POS-Kasse ist nicht eingeschaltet"** — Verwaltung → Event →
  Direktverkauf. Das Fenster bleibt dann auf der Tischliste stehen.
- **„Bondrucker-Emulator: nicht gefunden"** — der Emulator ist nicht gebaut.
  Aufsetzen steht in `docs/architecture.md` (Ebene 8); ein anderer Ort lässt
  sich über `DEMO_EMULATOR_PATH` angeben. Läuft bereits einer, beendet sich
  der zweite von selbst (Port 9100 belegt) — das offene Fenster genügt ja.
- Ein Fenster, das nicht aufgeht, hält die anderen nicht auf; der Grund
  steht in der Ausgabe.
