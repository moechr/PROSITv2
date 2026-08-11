# Demo-/Probierbetrieb

Öffnet mehrere echte Browserfenster, jedes schon in seiner Rolle angemeldet
und als Kachelraster auf dem Bildschirm angeordnet. Danach passiert nichts
mehr von allein — die Fenster sind zum **selbst Bedienen, Ausprobieren und
Vorführen** da.

```bash
npm run demo
```

Startet auch die **Dienste**, die dafür nötig sind — Postgres, API-Server,
Web-Dev-Server und Druck-Agent —, aber nur die, die nicht ohnehin schon
laufen. Ein Stack in eigenen Terminals bleibt also unangetastet und wird am
Ende auch nicht mit abgeräumt: beendet wird nur, was diese Demo selbst
gestartet hat.

Beenden mit **Strg+C**, das schließt alle Fenster zusammen.

```bash
npm run demo -- --ohne-dienste    # nichts selbst starten
```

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
| `emulator` | Bondrucker-Emulatoren — **je ein eigenes Programmfenster für Essen und Getränke** |

Ohne `--rollen` wird `bedienung,station,kasse,agent,emulator` geöffnet — der
ganze Weg, den man beim Vorführen zeigen will: jemand bestellt, die Ausgabe
arbeitet ab, und der Bon läuft sichtbar bis in den Drucker.

## Zwei Drucker, zwei Fenster

Essen und Getränke gehen auf getrennte Drucker, damit im Zelt jede Ausgabe
nur ihre eigenen Bons bekommt. Beim Vorführen wird das erst sichtbar, wenn es
auch zwei Fenster gibt — deshalb startet der Demo-Aufbau zwei Emulatoren:

| Fenster | Port | dahinter |
|---|---|---|
| **Essen** | 9100 | Küche, Pizza-Ofen |
| **Getränke** | 9101 | Theke |

Zwei Fenster brauchen zwei Ports (ein Emulator lauscht auf genau einem), und
sie müssen zu dem passen, was am Server eingetragen ist — siehe `EMULATORS`
in `config.ts`. Der Weg dorthin ist entweder Transport **Netzwerk** (Server
schickt direkt an `127.0.0.1:9100`) oder der **Druck-Agent** mit dem Druckziel
`tcp:127.0.0.1:9100`. Der Agentweg ist der realistischere: er läuft über
dieselbe Warteschlange wie später mit echter Hardware.

Im System eingerichtet werden müssen die Drucker dafür nicht — das spart die
Administratorrechte, die `Add-Printer` verlangt. Wer trotzdem den vollen Weg
über das Drucksystem sehen will, installiert sich in den Einstellungen jedes
Emulators seinen eigenen Systemdrucker (`ESC_POS_Essen`, `ESC_POS_Getränke`)
und wählt den im Agenten aus.

## Anordnung

Alle Fenster liegen **nebeneinander auf dem Bildschirm, ohne Überlappung** —
der Zweck ist ja, alles auf einmal zu sehen. Dafür wird die Bildschirmgröße
ermittelt (unter Windows der Arbeitsbereich ohne Taskleiste) und die Fenster
werden gemeinsam so skaliert, dass alles hineinpasst. Mit `--breite`/`--hoehe`
lässt sich eine andere Größe vorgeben.

Skaliert wird **einheitlich**, damit das Verhältnis erhalten bleibt, das die
Rollen brauchen: Bestellansicht und Kasse hochkant wie am Handy (sie sind
mobile-first gebaut), Ausgabestellen, Verwaltung und Agent im Querformat und
rund dreimal so breit — so hängen sie im Betrieb an Monitoren, und die
Splitscreen-Ansicht der Ausgabe braucht die Breite auch.

Zwei Grenzen, an denen die Rechnung sich orientiert:

- **Chrome macht kein Fenster schmaler als etwa 500 px.** Alles darunter zieht
  es stillschweigend auf diesen Wert auf — die Anordnung muss das einplanen,
  sonst schiebt sich ein Fenster über seinen Nachbarn.
- Passen die Fenster auch bei kleinstmöglicher Skalierung nicht (acht Stück auf
  einem 1366×768-Notebook etwa), **sagt die Demo das** und schlägt vor, mit
  `--rollen` weniger zu öffnen. Sie schiebt nichts stillschweigend aus dem Bild.

## Adressen

Standard ist der Dev-Betrieb (Web auf 5183 — der Port ist in `vite.config.ts`
festgeschrieben, weil Playwright, dieser Demo-Betrieb und Caddy ihn alle
erwarten). Anders per Umgebungsvariable:

```bash
DEMO_BASE_URL=http://192.168.1.10:5183 DEMO_API_BASE=http://192.168.1.10:3000 npm run demo
```

`DEMO_AGENT_URL` entsprechend für die Agent-Oberfläche.

## Wenn etwas fehlt

- **„… kam nicht hoch"** — der Dienst startete nicht. Der Hinweis dahinter
  nennt den wahrscheinlichsten Grund (Docker läuft nicht, Migrationen fehlen,
  Port belegt). Die übrigen Fenster gehen trotzdem auf.
- **„Keine Ausgabestellen gefunden"** — läuft der Server? Sind in der
  Verwaltung Stationen angelegt?
- **„POS-Kasse ist nicht eingeschaltet"** — Verwaltung → Event →
  Direktverkauf. Das Fenster bleibt dann auf der Tischliste stehen.
- **„Bondrucker – …: nicht gefunden"** — der Emulator ist nicht gebaut.
  Aufsetzen steht in `docs/architecture.md` (Ebene 8); ein anderer Ort lässt
  sich über `DEMO_EMULATOR_PATH` angeben. Läuft auf einem Port bereits einer,
  beendet sich der zweite von selbst — das offene Fenster genügt ja.
- **Ein Emulatorfenster bleibt leer** — dann zeigt der zugehörige Drucker
  woanders hin. Im Agenten unter „Drucker ändern" prüfen, ob das Druckziel den
  Port dieses Fensters nennt (`tcp:127.0.0.1:9101` für Getränke), bzw. in der
  Verwaltung Host und Port des Druckers.
- Ein Fenster, das nicht aufgeht, hält die anderen nicht auf; der Grund
  steht in der Ausgabe.
