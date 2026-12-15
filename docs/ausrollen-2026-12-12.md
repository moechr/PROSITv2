# Einspielen auf den Cluster, 2026-12-12 (vor der VdK-Weihnachtsfeier)

Gemeinsamer Ablauf für alle Sitzungen, damit nur **ein** Bundle gebaut und nur **einmal**
neu gestartet wird. Voraussetzung: Das Notebook hängt im WLAN PROSIT, die Knoten sind
erreichbar (10.10.10.11 / .12 / .13, VIP .10).

## 1. Was mitkommt

| Commit | Inhalt | Sitzung | Dienste | Migration |
| --- | --- | --- | --- | --- |
| `99c7b63` | Kiosk: Mauszeiger zeigen, sobald eine echte Maus bewegt wird | Küchenansicht auf Win10 | web | – |
| `6cce993` | Geräteprofil: geänderte Ansicht gilt sofort | Küchenansicht auf Win10 | server, web | – |
| `434cfcc` | Station: gedruckter Arbeitsbon gilt als erledigt (Haken je Station) | Bon-Druck-Modus | server, web | **0055** (nur neue Spalte, Haken anfangs überall aus) |

Laufender Stand der Knoten (letzte Notiz): `4db58af`. Neu gebaut werden also **server und web**.
Die vip-, patroni- und etcd-Container werden nicht angefasst.

## 2. Was NICHT mitkommt (Entscheidung offen)

- **VIP-Wächter, Befund B1** (`infra/cluster/Dockerfile.vip`, `vip-waechter.sh`, VIP-Übung),
  Sitzung „Cluster: Verbindungen zur VIP beim Abgeben trennen“. Er ist nicht committet und braucht
  einen Neustart des vip-Dienstes plus einen Test-Switchover mit beiden Handys. Die Sitzung
  empfiehlt: am Veranstaltungstag zurückstellen. Für heute gilt dann: **kein geplanter Switchover
  während des Betriebs**; hängt ein Handy nach einem Leaderwechsel, WLAN aus und wieder an.
- **Lasttest-Werkzeuge** (`apps/web/stress/android.ts`, `infra/lasttest-mitschreiben.sh`,
  Lasttest-Plan, Worktree `claude/eloquent-northcutt-f36706`). Sie laufen vom Notebook aus und
  müssen nicht auf die Knoten.
- **Dokumente** (`docs/merkliste.md`, `docs/schnellstart-bedienung.html`). Kein Einspielen nötig.

## 3. Ablauf

Auf dem Notebook:

```sh
git bundle create prosit-2026-12-12.bundle 4db58af..feature/cluster
```

Auf jedem Knoten (a: `/opt/prosit`, b und c: `~/prosit`), Bundle per scp:

```sh
# Kein "git pull --ff-only": 4db58af ist kein Vorfahre von feature/cluster (Historie neu aufgesetzt)
git fetch <pfad>/prosit-2026-12-12.bundle feature/cluster
git checkout -B feature/cluster FETCH_HEAD
git log -1 --oneline                         # muss den Stand des Bundles zeigen
sh infra/knoten.sh build server web          # nur bauen, noch kein Neustart
```

Erst wenn alle drei gebaut sind, umschalten. **Leader zuerst**: Nur dort läuft die Migration
0055, und die Standbys bekommen die Spalte per Replikation, bevor ihr neuer Code sie braucht.

```sh
docker exec prosit-knoten-patroni-1 patronictl list   # wer ist Leader?
sh infra/knoten.sh up -d --no-deps server web         # zuerst auf dem Leader, dann auf den beiden anderen
```

Auf dem Leader ist die Oberfläche dabei einige Sekunden weg; die Outbox der Handys fängt das ab.
Das ist der einzige Neustart. **Patroni nie mit docker kill anfassen**, sonst startet der
Watchdog den Rechner neu.

### Regeln aus der Rollout-Prüfung (2026-12-15)

- **Vorher:** Auf dem Leader darf keine Sicherung (`pg_dump`) und kein langer Bericht laufen. Die
  Migration bricht nach 10 s Wartezeit ab statt alle Bestellungen aufzustauen; der Server-Start
  schlägt dann sichtbar fehl und lässt sich wiederholen.
- **Reihenfolge:** Nie einen Standby vor dem Leader umstellen; auf einem Standby läuft keine Migration.
- **Schalter erst zuletzt:** „Gedruckter Bon gilt als erledigt“ und „nur eine Auswahl“ erst einschalten,
  wenn alle drei Knoten und die Verwaltungsgeräte (PWA neu laden) auf dem neuen Stand sind. Ein alter
  Server lässt die Position nach der Druckquittung offen.
- **Rückfall:** alte Images ausrollen, die Datenbank nicht anfassen (die Spalten stören den alten Code
  nicht, Migrationen nicht rückgängig machen). Die beiden Schalter wirken dann nicht mehr.
- **Sicherung:** Eine Konfigurations-Sicherung vom neuen Stand verliert beim Einspielen in eine ältere
  Version still „Bon = erledigt“ und „nur eine Auswahl“.
- **Bekannte Grenzen:** „Nur eine Auswahl“ wird nur in der App durchgesetzt, nicht vom Server. Ein
  Storno, während ein Druckauftrag abgeholt, aber noch nicht quittiert ist, liefert keinen Storno-Bon.

## 4. Prüfen danach

- Server-Log des Leaders zeigt `angewendet: 0055_arbeitsbon_schliesst_ab.sql`. Die Standbys
  melden „Datenbank ist Replikat“.
- `https://<VIP>/api/health` antwortet über die VIP. Auf Replikaten ist „schreibgeschützt“ normal.
- Verwaltung → Stationen: Beim Modus „Arbeitsbon beim Eintreffen“ erscheint der Haken. Er ist
  überall aus, setzen nur bei einer Station, die nur mit dem Bon arbeitet.
- Kiosk: Mauszeiger erscheint bei echter Maus. Geräteprofil: geänderte Ansicht kommt nach dem
  Neuladen an.
- Windows-Küchen-PC: `infra/windows/setup-station.ps1` dort noch einmal laufen lassen (Warteschleife
  mit Log, Ansicht „Gesamt“).

## 5. Vor der Veranstaltung, aus anderen Sitzungen notiert

Diese Punkte gehören nicht zum Einspielen, stehen aber in den Notizen der anderen Sitzungen noch
offen:

- **Testdaten aufräumen:** Der Lasttest vom 11.12. hat u. a. 4.748 offene Theke-Positionen
  hinterlassen. „Nächstes Fest vorbereiten“ und das VdK-Profil einspielen (Sitzung „VdK
  Weihnachtsfeier Ausschank-Setup“: 16 Personen, Profildatei liegt dort).
- **sudoers:** `/etc/sudoers.d/90-einrichtung` auf allen drei Knoten vor dem Produktivbetrieb
  entfernen.
- **Theke-Drucker 10.10.10.196:** Er löst per Namen nicht auf. Entweder IP direkt in der
  Druckerverwaltung oder ein DNS-Eintrag im OpenWrt.
