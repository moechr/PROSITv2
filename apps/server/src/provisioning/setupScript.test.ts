import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSetupScript } from './setupScript.js';

/**
 * `buildSetupScript` selbst war bislang ungetestet -- der einzige Beweis war
 * der echte VM-Durchstich (siehe Session-Notizen 2026-08-28), der aber nicht
 * bei jedem Lauf wiederholt wird. Diese Tests fangen wenigstens zwei Klassen
 * von Fehlern ab, die sich hier leicht einschleichen: kaputtes Bash-Escaping
 * in der umgebenden JS-Template-Literale (ein `\${...}` wird versehentlich zu
 * `${...}` und damit zur Build-Zeit statt zur Laufzeit ausgewertet) und ein
 * Vertrag, der sich stillschweigend ändert (z. B. die Adresse des
 * Agent-Bundles), ohne dass ein Test das bemerkt.
 */
describe('buildSetupScript', () => {
	const script = buildSetupScript('http://server.local:3000', 'http://server.local:5183');

	it('ist syntaktisch gültiges Bash', () => {
		// `bash -n` prüft nur die Syntax, führt nichts aus -- sicher auch
		// gegen ein Skript, das root-Rechte voraussetzt. Fehlt `bash` auf der
		// Maschine, die den Test ausführt (denkbar auf einem Minimal-Image
		// ohne Bash), wird das übersprungen statt den Lauf fehlschlagen zu
		// lassen -- dieselbe Haltung wie bei `pg_dump` in databaseDump.ts.
		const result = spawnSync('bash', ['-n'], { input: script, encoding: 'utf-8' });
		if (result.error && (result.error as NodeJS.ErrnoException).code === 'ENOENT') {
			return;
		}
		expect(result.status, result.stderr).toBe(0);
	});

	it('holt den Druck-Agent-Code vom selben Server, statt ihn vorauszusetzen', () => {
		// Der eigentliche Fund (hands-on, 2026-09-01): Bis hierhin blieb der
		// systemd-Dienst unangelegt, wenn niemand /opt/prosit-print-agent von
		// Hand befüllt hatte -- genau der Handgriff, den die
		// Auto-Provisionierung abschaffen sollte.
		expect(script).toContain('curl -fsSL "${SERVER}/print-agent-bundle.tar.gz" | tar -xzf - -C /opt/prosit-print-agent');
		// Voll, nicht --omit=dev: tsx (der Interpreter für "npm start") ist
		// eine devDependency -- dieselbe Falle wie im Server-Dockerfile. Der
		// erklärende Kommentar im Skript selbst nennt "--omit=dev" ausdrücklich
		// (als das, was man NICHT tun darf) -- deshalb hier gezielt nach dem
		// tatsächlichen Aufruf suchen, nicht blind nach der Zeichenkette.
		expect(script).toContain('cd /opt/prosit-print-agent && npm ci');
		expect(script).not.toContain('npm ci --omit=dev');
	});

	it('legt den systemd-Dienst bedingungslos an -- kein Hinweistext mehr, der auf einen manuellen Schritt verweist', () => {
		expect(script).toContain('systemctl enable prosit-print-agent.service');
		expect(script).not.toContain('von Hand kopieren');
		expect(script).not.toContain('Hinweis: /opt/prosit-print-agent fehlt');
	});

	it('trägt die übergebene Serveradresse in die Provisionierungs-Abfrage ein', () => {
		// Nur EINE Stelle weist der bash-Variable den tatsächlichen Wert zu --
		// jede weitere Verwendung geschieht über `${SERVER}` (Laufzeit-
		// Referenz, siehe Kopfkommentar oben zum Escaping). Genau DAS prüft
		// dieser Test: dass die Adresse an der richtigen (einzigen) Stelle
		// ankommt, statt versehentlich überall fest eingebacken zu sein oder
		// nirgends anzukommen.
		expect(script).toContain('SERVER="http://server.local:3000"');
		expect(script).toContain('curl -fsS "${SERVER}/provision/${HOSTNAME_LOWER}"');
	});

	it('gibt dem Kiosk-Dienst eine echte Anmeldesitzung auf tty1', () => {
		// Echter Vorfall (2026-09-06, Ausrollen auf die beiden Festserver):
		// Ohne diese vier Zeilen bekommt cage von logind keinen Sitzplatz
		// (seat0) und damit weder Bildschirm noch Eingabegeräte. Es scheitert
		// mit "Failed to start a DRM session", systemd startet es neu -- und
		// `systemctl is-active` meldet dabei "active". Ein Dienst, der laut
		// Statusanzeige läuft und trotzdem einen schwarzen Bildschirm
		// hinterlässt, ist die unangenehmste Sorte Fehler: Man sucht ihn erst,
		// wenn jemand vor dem dunklen Display steht.
		expect(script).toContain('PAMName=login');
		expect(script).toContain('TTYPath=/dev/tty1');
		expect(script).toContain('StandardInput=tty-fail');
		// Sonst streiten getty und cage um dasselbe Terminal, und wer gewinnt,
		// entscheidet der Zufall des Startzeitpunkts.
		expect(script).toContain('Conflicts=getty@tty1.service');
	});

	it('unterdrückt Chromiums Erstlauf-Begrüßung', () => {
		// Am 2026-09-06 auf beiden Stationsdisplays zu sehen: "In official
		// builds this space will show the terms of service" statt der
		// Ausgabestelle. Auf einem Gerät ohne Tastatur, das niemand
		// wegklicken soll, ist jede Browser-eigene Einblendung ein Ausfall.
		expect(script).toContain('--no-first-run');
		expect(script).toContain('--no-default-browser-check');
	});

	it('blendet den Mauszeiger des Compositors mit einem leeren Thema aus', () => {
		// Hands-on gemeldet (2026-09-06): "bei den stationsdisplays ist der
		// mauszeiger noch sichtbar". Den Zeiger über der Seite blendet die App
		// selbst aus; den, den cage vor der ersten Bewegung zeichnet, nur ein
		// Zeiger-Thema. XCURSOR_SIZE=1 half nachweislich nicht -- auf den
		// Festservern ist gar kein Thema installiert, cage malt dann den fest
		// eingebauten Ersatz-Zeiger.
		expect(script).toContain('Environment=XCURSOR_THEME=prosit-leer');
		expect(script).toContain('LEER=/usr/share/icons/prosit-leer');
		expect(script).toContain('ln -sf leer "${LEER}/cursors/${n}"');
		// Falls cage nach "default" statt nach XCURSOR_THEME fragt -- nur für
		// den Kiosk-Benutzer, nicht systemweit.
		expect(script).toContain('ln -sfn "${LEER}" "${KIOSK_HOME}/.icons/default"');
		// Der wirkungslose Versuch von vorher darf nicht mehr gesetzt werden
		// (erwaehnt wird er nur noch im Kommentar, als Begruendung).
		expect(script).not.toMatch(/^Environment=XCURSOR_SIZE/m);
	});

	it('blendet die Phantom-Maus des Touchcontrollers aus', () => {
		// Gemessen 2026-12-11 an prosit-b/-c: Der eGalax-Touch meldet eine
		// zweite Schnittstelle "... UNKNOWN" als Maus an. Solange die existiert,
		// zeichnet Chromium aus seinem Snap einen Pfeil, den kein Thema erreicht.
		expect(script).toContain('/etc/udev/rules.d/70-prosit-touch-ohne-maus.rules');
		expect(script).toMatch(
			/^ACTION=="add\|change", SUBSYSTEM=="input", KERNEL=="event\*", ENV\{ID_INPUT_MOUSE\}=="1", ATTRS\{name\}=="\* UNKNOWN", ENV\{LIBINPUT_IGNORE_DEVICE\}="1"$/m
		);
		expect(script).toContain('udevadm trigger --subsystem-match=input --action=change');
	});

	it('schreibt eine gültige, völlig durchsichtige Zeigerdatei', () => {
		// Der Python-Teil schreibt das Xcursor-Format von Hand. Ist darin ein
		// Byte falsch, verwirft der Compositor die Datei stillschweigend und
		// zeichnet wieder seinen Ersatz-Pfeil -- am Bildschirm sähe das aus
		// wie "hat nichts gebracht", ohne jeden Hinweis auf die Ursache.
		const code = /<<'PY'\n([\s\S]*?)\nPY\n/.exec(script)?.[1];
		expect(code, 'Python-Teil nicht gefunden').toBeTruthy();

		const ziel = join(mkdtempSync(join(tmpdir(), 'prosit-zeiger-')), 'leer');
		// Ein echtes Python 3 suchen: Unter Windows ist `python3` oft nur ein
		// Platzhalter, der auf den Store verweist und mit Fehler endet, statt
		// schlicht zu fehlen. Ohne Python überspringen statt scheitern, wie
		// beim Bash-Test oben.
		const python = ['python3', 'python'].find(
			(befehl) => spawnSync(befehl, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf-8' }).stdout?.trim() === '3'
		);
		if (!python) return;
		const lauf = spawnSync(python, ['-', ziel], { input: code, encoding: 'utf-8' });
		expect(lauf.status, lauf.stderr).toBe(0);

		const d = readFileSync(ziel);
		expect(d.subarray(0, 4).toString('latin1')).toBe('Xcur');
		const eintraege = d.readUInt32LE(12);
		expect(eintraege).toBeGreaterThan(0);
		for (let i = 0; i < eintraege; i++) {
			const pos = d.readUInt32LE(16 + 12 * i + 8);
			expect(d.readUInt32LE(pos + 4), 'Bild-Typ').toBe(0xfffd0002);
			// Jedes Bild: ein einziges Pixel, Alpha 0.
			expect(d.readUInt32LE(pos + 16)).toBe(1);
			expect(d.readUInt32LE(pos + 20)).toBe(1);
			expect(d.readUInt32LE(pos + 36), 'Pixel muss durchsichtig sein').toBe(0);
		}
	});

	it('gibt dem Kiosk die Sprache des Systems mit', () => {
		// Nachgemessen auf den Festservern (2026-09-12): System auf
		// de_DE.UTF-8, der Kiosk-Chromium lief trotzdem ohne jede
		// Spracheinstellung und meldete sich als en-US. Seit die App sich vor
		// der Anmeldung nach der Browsersprache richtet, hätte jedes
		// Stationsdisplay die Anmeldung auf Englisch gezeigt.
		expect(script).toContain('Environment=LANG=${KIOSK_LANG}');
		expect(script).toContain('--lang=${KIOSK_SPRACHE}');
	});

	it('leitet die Kiosk-Sprache robust aus /etc/default/locale ab', () => {
		const schnipsel = /^KIOSK_LANG=[\s\S]*?^esac$/m.exec(script)?.[0];
		expect(schnipsel, 'Sprach-Abschnitt nicht gefunden').toBeTruthy();
		const ordner = mkdtempSync(join(tmpdir(), 'prosit-locale-'));

		const ermittle = (inhalt: string | null) => {
			const datei = join(ordner, inhalt === null ? 'fehlt' : 'locale');
			if (inhalt !== null) writeFileSync(datei, inhalt);
			// Unter denselben Bedingungen wie das echte Skript: set -euo pipefail.
			// Schrägstriche statt Backslashes: Unter Windows (Git Bash) läse Bash die
			// Backslashes des Pfads als Escape-Zeichen, fände die Datei nicht und
			// fiele still auf Deutsch zurück -- der Deutsch-Fall bestünde dann nur
			// zufällig. Genau so beim ersten Lauf dieses Tests passiert.
			const pfad = datei.split('\\').join('/');
			const code = `set -euo pipefail\n${schnipsel!.replace('/etc/default/locale', pfad)}\necho "$KIOSK_LANG $KIOSK_SPRACHE"`;
			return spawnSync('bash', ['-c', code], { encoding: 'utf-8' });
		};

		const probe = ermittle('LANG=de_DE.UTF-8\n');
		// Ohne Bash auf diesem Rechner: überspringen, wie beim Syntaxtest oben.
		if (probe.error && (probe.error as NodeJS.ErrnoException).code === 'ENOENT') return;

		expect(probe.stdout.trim()).toBe('de_DE.UTF-8 de');
		expect(ermittle('LANG=en_GB.UTF-8\n').stdout.trim()).toBe('en_GB.UTF-8 en');
		// C.UTF-8 ist keine Sprache -- daraus darf kein "--lang=C.UTF-8" werden.
		expect(ermittle('LANG=C.UTF-8\n').stdout.trim()).toBe('de_DE.UTF-8 de');
		// Keine Datei: darf das Einrichten nicht abbrechen, sondern gilt als Deutsch.
		const ohne = ermittle(null);
		expect(ohne.status, ohne.stderr).toBe(0);
		expect(ohne.stdout.trim()).toBe('de_DE.UTF-8 de');
	});

	it('lässt den Kiosk auf den Server warten, mit systemd-tauglichem $$ in der Unit', () => {
		// 2026-12-11: Kiosk startete vor der VIP und blieb danach stumm. Die
		// Wartezeile durchläuft drei Escape-Stufen (TypeScript, Bash-Heredoc,
		// systemd); landet ein einfaches $i in der Unit, ersetzt systemd es
		// durch nichts, und die Schleife läuft nie.
		const skript = buildSetupScript('https://fest.example/api', 'https://fest.example');
		const zeile = skript.split('\n').find((z) => z.startsWith('ExecStartPre='));
		expect(zeile).toBeDefined();
		const erweitert = spawnSync('bash', ['-c', `SERVER=https://fest.example/api\ncat <<EOF\n${zeile}\nEOF\n`], {
			encoding: 'utf8'
		});
		if (erweitert.error && (erweitert.error as NodeJS.ErrnoException).code === 'ENOENT') return;

		const unit = erweitert.stdout.trim();
		expect(unit).toContain('"https://fest.example/api/health"');
		expect(unit).toContain('[ $$i -lt 60 ]');
		expect(unit).toContain('i=$$((i+1))');
		// Höchstwartezeit 60 x (3 s curl + 2 s) = 300 s muss in das Startlimit passen.
		const limit = Number(/TimeoutStartSec=(\d+)/.exec(skript)?.[1]);
		expect(limit).toBeGreaterThan(300);
	});
	it('richtet USB-Bondrucker über den vollen CUPS-Dienst und eine udev-Regel ein', () => {
		// 2026-12-11 auf prosit-b: Drucker als /dev/usb/lp1 erkannt, aber nur
		// cups-client installiert -- keine Warteschlange, nichts für den Agenten.
		expect(script).toContain('--no-install-recommends cups cups-client nodejs npm');
		expect(script).toContain('ENV{INTERFACE}=="7/1/*"');
		expect(script).toContain('ENV{SYSTEMD_WANTS}+="prosit-usb-drucker.service"');
		expect(script).toContain('systemctl enable prosit-usb-drucker.service');
	});

	it('legt je neuem USB-Drucker genau eine Roh-Warteschlange an, bestehende bleiben', () => {
		const hilfe = /<<'SKRIPT'\n([\s\S]*?)\nSKRIPT\n/.exec(script)?.[1];
		expect(hilfe).toBeDefined();
		const dir = mkdtempSync(join(tmpdir(), 'prosit-usb-'));
		const log = join(dir, 'lpadmin.log').replace(/\\/g, '/');
		const fake = (name: string, body: string) =>
			writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
		fake('sleep', ':');
		fake('lpstat', [
			'case "$1" in',
			'  -r) echo "scheduler is running" ;;',
			'  -v) echo "device for Alt: usb://EPSON/TM-T20II?serial=111111" ;;',
			'esac'
		].join('\n'));
		fake('lpinfo', [
			'echo "network socket"',
			'echo "direct usb://EPSON/TM-T20II?serial=111111"',
			'echo "direct usb://EPSON/TM-T70II?serial=543438461291890000"',
			'echo "direct usb://Star%20Micronics/TSP100"'
		].join('\n'));
		fake('lpadmin', `echo "$*" >> "${log}"`);
		writeFileSync(join(dir, 'hilfe.sh'), hilfe!);
		const lauf = spawnSync('bash', [join(dir, 'hilfe.sh').replace(/\\/g, '/')], {
			encoding: 'utf8',
			env: { ...process.env, PATH: `${dir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` }
		});
		if (lauf.error && (lauf.error as NodeJS.ErrnoException).code === 'ENOENT') return;
		expect(lauf.status, lauf.stderr).toBe(0);
		expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
			'-p EPSON_TM-T70II_890000 -E -v usb://EPSON/TM-T70II?serial=543438461291890000 -m raw',
			'-p Star_Micronics_TSP100 -E -v usb://Star%20Micronics/TSP100 -m raw'
		]);
	});
});
