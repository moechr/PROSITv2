import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';

/**
 * Packt den Druck-Agent-Quelltext zu einem gzip-komprimierten tar-Stream --
 * Grundlage für `GET /print-agent-bundle.tar.gz` (routes/provisioning.ts,
 * Fortsetzung des Einrichtungsskripts in setupScript.ts). Ohne das musste
 * der fertig eingerichtete systemd-Dienst auf einer frischen Station darauf
 * warten, dass jemand `apps/print-agent` von Hand dorthin kopiert -- genau
 * der Handgriff, den die Auto-Provisionierung abschaffen sollte (hands-on
 * gefunden, 2026-09-01: "wird der Druckeragent auch auf den Stationen
 * selbst eingerichtet?").
 *
 * Nur `src/`, `package.json`, `package-lock.json` und `tsconfig.json` --
 * kein `node_modules` (das installiert `npm ci` auf der Zielmaschine gleich
 * frisch, für IHRE Architektur, nicht die des Servers) und kein README.
 * `tar` statt einer eigenen Bibliothek oder Node-Stream-Implementierung:
 * derselbe Ansatz wie `pg_dump` in `backup/databaseDump.ts` -- ein
 * vorhandenes Systemwerkzeug per `spawn` streamen, kein selbst gebautes
 * Packformat.
 *
 * `quelle` als Parameter, nicht als modulweite Konstante: So lässt sich die
 * Funktion mit einem beliebigen Test-Verzeichnis prüfen, ganz ohne den
 * Umweg über Umgebungsvariablen und deren Ladezeitpunkt (siehe die Lehre zu
 * PUBLIC_DEMO in app.ts -- ein zur falschen Zeit gelesener Wert hat dort
 * schon einmal echte Testkontamination verursacht).
 */
export class PrintAgentSourceMissingError extends Error {}

export interface PrintAgentBundle {
	stream: Readable;
}

export async function packePrintAgentBundle(quelle: string): Promise<PrintAgentBundle> {
	if (!existsSync(quelle)) {
		throw new PrintAgentSourceMissingError(quelle);
	}

	// `cwd` statt `tar -C <quelle>`: Ein absoluter Windows-Pfad mit
	// Laufwerksbuchstaben (`C:\...`) als `-C`-Argument lässt (GNU-)tar den
	// Doppelpunkt als "entfernter Rechner:Pfad" lesen ("Cannot connect to
	// C:") -- real beim Testen auf diesem Entwicklungsrechner aufgefallen.
	// Auf dem eigentlichen Zielsystem (Alpine-Container, siehe Dockerfile)
	// träte das nie auf, POSIX-Pfade haben keinen Doppelpunkt -- trotzdem der
	// robustere Weg, weil er die ganze Fallklasse los ist, statt sich auf
	// eine Eigenschaft des Zielsystems zu verlassen.
	const tar = spawn('tar', ['-czf', '-', 'src', 'package.json', 'package-lock.json', 'tsconfig.json'], {
		cwd: quelle,
		stdio: ['ignore', 'pipe', 'pipe']
	});
	// Dasselbe Muster wie bei `pg_dump` (databaseDump.ts): nur auf `'spawn'`
	// warten, nicht auf die ersten Daten -- ein `'data'`-Listener zum Prüfen
	// würde den Stream in den Flowing-Modus schalten und den ersten Chunk
	// verschlucken, bevor der eigentliche Konsument (hier: `reply.send`)
	// selbst zu lesen anfängt.
	await new Promise<void>((resolve, reject) => {
		tar.once('spawn', () => resolve());
		tar.once('error', (err) => reject(err));
	});

	return { stream: tar.stdout };
}
