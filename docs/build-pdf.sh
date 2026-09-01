#!/bin/sh
# Baut ein professionell gesetztes PDF aus docs/handbuch-benutzer.md (hands-on
# gewünscht, 2026-09-02: "kann das handbuch auch als latex pdf angelegt
# werden für einen ordentlichen professionellen eindruck").
#
# Markdown bleibt die EINZIGE Quelle der Wahrheit -- dieses Skript erzeugt nur
# eine Ausgabeform daraus, es gibt keinen zweiten, von Hand gepflegten Stand.
# Braucht pandoc (Markdown -> LaTeX) und eine LaTeX-Distribution mit lualatex
# (auf diesem Rechner: MiKTeX, bereits vorhanden). Läuft ohne Internet, sobald
# beides einmal installiert ist -- MiKTeX zieht sich beim allerersten Lauf
# fehlende Pakete (z. B. fancyhdr/sectsty) automatisch nach.
#
# ZWEI Schritte (pandoc -> .tex, dann lualatex -> .pdf), bewusst NICHT
# pandocs eigener "alles auf einmal"-Weg (`--pdf-engine=...` direkt bei der
# PDF-Ausgabe): Der scheiterte hier auf diesem Rechner unter genau dieser
# Kombination aus Argumenten reproduzierbar an einem Schritt, den pandoc
# selbst vor dem eigentlichen LaTeX-Lauf einschiebt (ein Zwischenordner für
# Bild-/Medienverarbeitung) -- ausführlich einzeln durchprobiert (relative/
# absolute Pfade, mit/ohne --from=gfm, xelatex/lualatex, Wartezeiten davor),
# ohne dass sich eine einzelne Ursache isolieren ließ. Der Umweg über eine
# eigenständige .tex-Datei plus einen directen lualatex-Aufruf lief in jedem
# Test zuverlässig durch und ist obendrein der ohnehin übliche Weg, um
# mehrfach laufen zu lassen (siehe unten, für Inhaltsverzeichnis/
# Querverweise nötig).
#
# Aufruf: sh docs/build-pdf.sh [handbuch-benutzer|handbuch-technik]
# Ohne Angabe: handbuch-benutzer (das an Dritte gezeigte Handbuch -- das
# technische ist für Entwickler gedacht, nicht für den professionellen
# Eindruck nach außen, lässt sich aber genauso bauen).
set -e
cd "$(dirname "$0")"

QUELLE="${1:-handbuch-benutzer}"
MD="${QUELLE}.md"
TEX="${QUELLE}.tex"
PDF="${QUELLE}.pdf"

if [ ! -f "$MD" ]; then
	echo "Nicht gefunden: docs/${MD}" >&2
	exit 1
fi

command -v pandoc >/dev/null 2>&1 || {
	echo "pandoc fehlt im PATH -- ggf. eine neue Shell öffnen (winget setzt PATH erst dort neu)." >&2
	exit 1
}
command -v lualatex >/dev/null 2>&1 || {
	echo "lualatex fehlt im PATH -- MiKTeX installiert?" >&2
	exit 1
}

# Das handgeschriebene "## Inhalt" (fürs reine Markdown/GitHub gedacht) fliegt
# NUR für den PDF-Bau raus -- pandoc erzeugt gleich ein echtes,
# seitennummeriertes Inhaltsverzeichnis; zwei Inhaltsverzeichnisse
# hintereinander sähen genau das Gegenteil von professionell aus. Das
# Original bleibt dabei unangetastet, das hier läuft nur auf einer
# Wegwerf-Kopie.
#
# Bewusst NICHT `mktemp` (landet unter Git Bash in /tmp -- das als
# MSYS-Pfad übersetzte Verzeichnis kann natives Windows-`pandoc.exe` nicht
# auflösen). Stattdessen eine Wegwerfdatei direkt neben der Quelle, in git
# ignoriert.
TMP="./build-pdf-tmp.md"
awk '
	/^## Inhalt$/ { skip = 1; next }
	skip && /^## / { skip = 0 }
	!skip { print }
' "$MD" > "$TMP"

pandoc "$TMP" \
	--from=gfm \
	--output="$TEX" \
	--resource-path=. \
	--include-in-header=pdf-header.tex \
	--toc --toc-depth=2 \
	--number-sections \
	--variable=lang:de \
	--variable=mainfont:"Segoe UI" \
	--variable=sansfont:"Segoe UI" \
	--variable=monofont:"Consolas" \
	--variable=fontsize:11pt \
	--variable=geometry:a4paper \
	--variable=geometry:margin=2.5cm \
	--variable=colorlinks:true \
	--variable=linkcolor:prositaccent \
	--variable=urlcolor:prositaccent \
	--variable=citecolor:prositaccent \
	--variable=toccolor:prositaccent \
	--variable=title:"PROSIT" \
	--variable=subtitle:"Benutzerhandbuch" \
	--variable=date:"Stand: $(date +%d.%m.%Y)"
rm -f "$TMP"

# Handbuch-Symbole (☰ ✓ ✕ ↩ ⋮ -- echte Bedienelemente aus der App im
# Fließtext, z. B. "Das Menü (☰) sitzt...") fehlen in Segoe UI komplett und
# blieben als leerer Kasten stehen (real aufgefallen). luaotfloads eigener
# automatischer Zeichen-Rückfall griff trotz mehrerer Varianten nicht --
# stattdessen hier explizit: genau diese Zeichen im bereits erzeugten
# LaTeX-Text auf \prositsymbolfont umstellen (Segoe UI Symbol, deckt sie ab,
# siehe pdf-header.tex). Per Python statt sed: sed vertauschte hier beim
# Zusammenspiel aus Backslash-Escaping und Mehrbyte-UTF-8 den eingefügten
# Befehl unbemerkt gegen reinen Text (real geprüft per Hexdump der Ausgabe).
python3 - "$TEX" << 'PYEOF'
import sys
path = sys.argv[1]
with open(path, encoding='utf-8') as f:
	text = f.read()
for zeichen in ['☰', '✓', '✕', '↩', '⋮']:
	text = text.replace(zeichen, '{\\prositsymbolfont ' + zeichen + '}')
with open(path, 'w', encoding='utf-8') as f:
	f.write(text)
PYEOF

# Zweimal laufen lassen: Inhaltsverzeichnis und Querverweise (Seitenzahlen)
# stehen erst nach einem vorherigen Lauf fest -- LaTeX-übliches Vorgehen,
# kein Zeichen eines Fehlers. -halt-on-error statt der Interaktionsfrage bei
# echten Fehlern (sonst hängt ein automatisierter Lauf endlos an einem
# Prompt, den niemand beantwortet).
lualatex -interaction=nonstopmode -halt-on-error "$TEX" >/dev/null
lualatex -interaction=nonstopmode -halt-on-error "$TEX" >/dev/null

rm -f "${QUELLE}.aux" "${QUELLE}.log" "${QUELLE}.out" "${QUELLE}.toc" "$TEX"
echo "Fertig: docs/${PDF}"
