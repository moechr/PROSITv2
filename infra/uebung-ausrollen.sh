#!/bin/sh
# PROSIT -- Übungsinstanz auf einen Stand bringen (Oracle-VPS, ~/prosit-training)
#
# Die Übungsinstanz soll denselben Stand fahren wie die Festserver, sonst
# passen Sicherungen und Festprofile nicht. Dieses Skript holt den Stand,
# sichert vorher Datenbank und Handänderungen, baut server und web neu und
# prüft danach. Nur die Übungsinstanz wird neu gestartet; Demo, Test-Demo und
# Caddy bleiben unberührt.
#
# Aufruf auf dem VPS (das Skript liegt dazu außerhalb des Klons, z. B. ~):
#   sh ~/uebung-ausrollen.sh ZIEL [QUELLE]
#     ZIEL    Commit oder Tag, z. B. 69129a3 oder v0.1.0
#     QUELLE  Git-Verzeichnis oder Bundle-Datei, Vorgabe ~/prosit (folgt master)
#   NUR_PRUEFEN=1   nichts ändern, nur zeigen, was passieren würde
#
# Die Datenbank wird nicht zurückgesetzt. Migrationen laufen beim Start des
# Servers von selbst (apps/server/src/index.ts).
set -eu

KLON="${KLON:-$HOME/prosit-training}"
ZIEL="${1:?ZIEL fehlt, z. B. 69129a3 oder v0.1.0}"
QUELLE="${2:-$HOME/prosit}"
NUR_PRUEFEN="${NUR_PRUEFEN:-0}"
DC="docker compose -f infra/docker-compose.cloud-training.yml --env-file infra/.env.cloud-training"
STEMPEL="$(date +%Y%m%d-%H%M%S)"
SICHERUNG="$HOME/sicherungen/training-$STEMPEL"

sagen() { printf '\n==> %s\n' "$*"; }
ok() { printf '    %s\n' "$*"; }
fehler() { printf '    FEHLER: %s\n' "$*" >&2; exit 1; }

cd "$KLON"
[ -s infra/.env.cloud-training ] || fehler "infra/.env.cloud-training fehlt in $KLON"
[ -s infra/docker-compose.cloud-training.yml ] || fehler "infra/docker-compose.cloud-training.yml fehlt in $KLON"

sagen "Stand vorher"
ok "Zweig $(git branch --show-current), $(git log -1 --format='%h %ad %s' --date=short)"
AENDERUNGEN="$(git status --short | wc -l | tr -d ' ')"
ok "lokale Änderungen und fremde Dateien: $AENDERUNGEN"
FREI_GB="$(df -BG --output=avail / | tail -1 | tr -dc 0-9)"
ok "Platte frei: ${FREI_GB} GB"
[ "$FREI_GB" -ge 4 ] || fehler "unter 4 GB frei; vorher z. B. 'docker builder prune' (nach Rückfrage)"

sagen "Stand holen aus $QUELLE"
if [ -d "$QUELLE" ]; then
	git fetch -q "$QUELLE" '+refs/heads/*:refs/remotes/quelle/*' '+refs/tags/*:refs/tags/*'
elif [ -f "$QUELLE" ]; then
	git bundle verify -q "$QUELLE" >/dev/null || fehler "Bundle $QUELLE passt nicht zu diesem Klon"
	git fetch -q "$QUELLE" '+refs/heads/*:refs/remotes/quelle/*' '+refs/tags/*:refs/tags/*'
else
	fehler "Quelle $QUELLE gibt es nicht"
fi
NEU="$(git rev-parse --verify -q "$ZIEL^{commit}")" || fehler "$ZIEL ist in der Quelle nicht enthalten"
ok "Ziel $ZIEL = $(git log -1 --format='%h %ad %s' --date=short "$NEU")"
ok "Migrationen im Ziel, neu gegenüber jetzt: $(git diff --name-only --diff-filter=A HEAD "$NEU" -- apps/server/db/migrations | xargs -r -n1 basename | tr '\n' ' ')"

# Unversionierte Dateien, die das Ziel selbst mitbringt, stünden dem Wechsel
# im Weg (z. B. eine von Hand kopierte Migration). Sie wandern in die Sicherung.
IM_WEG=""
for f in $(git ls-files --others --exclude-standard); do
	git cat-file -e "$NEU:$f" 2>/dev/null && IM_WEG="$IM_WEG $f"
done
[ -z "$IM_WEG" ] || ok "unversioniert, aber im Ziel enthalten (werden ersetzt):$IM_WEG"

if [ "$NUR_PRUEFEN" = 1 ]; then
	sagen "NUR_PRUEFEN=1: hier ist Schluss, nichts geändert"
	exit 0
fi

sagen "Sicherung nach $SICHERUNG"
mkdir -p "$SICHERUNG"
$DC exec -T training-postgres pg_dump -U prosit prosit | gzip >"$SICHERUNG/datenbank.sql.gz"
ok "Datenbank: $(du -h "$SICHERUNG/datenbank.sql.gz" | cut -f1)"
git rev-parse HEAD >"$SICHERUNG/stand-vorher.txt"
git status --short >"$SICHERUNG/status-vorher.txt"
git diff >"$SICHERUNG/lokale-aenderungen.diff"
for f in $IM_WEG; do
	mkdir -p "$SICHERUNG/unversioniert/$(dirname "$f")"
	mv "$f" "$SICHERUNG/unversioniert/$f"
done
ok "Handänderungen: $(wc -l <"$SICHERUNG/lokale-aenderungen.diff") Zeilen Diff gesichert"

sagen "Wechsel auf $ZIEL"
git checkout -q -f -B uebung "$NEU"
GIT_SHA="$(git describe --tags --always --dirty)"
export GIT_SHA
ok "jetzt $(git log -1 --format='%h %s'), Kennung $GIT_SHA"

sagen "server und web bauen und neu starten (nur Übungsinstanz)"
$DC up -d --build training-server training-web

sagen "Prüfen"
i=0
until $DC exec -T training-server node -e "fetch('http://localhost:3000/health').then(r=>r.json()).then(j=>{console.log(JSON.stringify(j));process.exit(j.ok?0:1)}).catch(()=>process.exit(1))" >"$SICHERUNG/health.json" 2>/dev/null; do
	i=$((i + 1))
	[ $i -lt 60 ] || { $DC logs --tail 40 training-server; fehler "Server antwortet nach 2 min nicht"; }
	sleep 2
done
ok "Health: $(cat "$SICHERUNG/health.json")"
ok "Migrationen laut Log:"
$DC logs training-server 2>&1 | grep '\[migrate\]' | tail -5 | sed 's/^/      /'
ok "Fertig. Übungs-Link öffnen, kurz bestellen und kassieren."
ok "Zurück: git checkout -f -B uebung $(cat "$SICHERUNG/stand-vorher.txt"), Diff aus der Sicherung"
ok "einspielen, neu bauen; Datenbank aus datenbank.sql.gz nur, wenn eine Migration stört."
