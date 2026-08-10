import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Was der Agent lokal behält. Bewusst wenig: Serveradresse, sein Token und
 * die Zuordnung "welcher Drucker am Server ist welcher Drucker hier". Alles
 * andere (Bon-Layout, Transport, Name) lebt am Server und wird bei jedem
 * Abruf frisch mitgeliefert -- eine Umbenennung in der Verwaltung erfordert
 * deshalb kein Anfassen dieses Rechners.
 */
export interface AgentConfig {
	serverUrl: string;
	token: string;
	agentId: string;
	/** Ein Agent kann mehrere Drucker bedienen -- deshalb eine Liste. */
	printers: PrinterMapping[];
}

export interface PrinterMapping {
	/** `print_instances.id` am Server. */
	printInstanceId: string;
	/** Nur fürs Log/die Anzeige -- maßgeblich ist die ID. */
	printInstanceName: string;
	/**
	 * Ziel auf diesem Rechner. `os:<Druckername>` druckt über das
	 * Drucksystem, `file:<Pfad>` schreibt stattdessen in eine Datei (zum
	 * Ausprobieren ohne Hardware).
	 */
	target: string;
}

export function defaultConfigPath(): string {
	// Unter Windows in %APPDATA%, sonst nach XDG bzw. ~/.config -- jeweils der
	// Ort, an dem Benutzer-Konfiguration hingehört (kein Schreiben neben die
	// Programmdateien, das scheitert je nach Installationsort an den Rechten).
	if (process.platform === 'win32') {
		const base = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
		return join(base, 'prosit-print-agent', 'config.json');
	}
	const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
	return join(base, 'prosit-print-agent', 'config.json');
}

export async function loadConfig(path = defaultConfigPath()): Promise<AgentConfig | null> {
	try {
		return parseConfig(await readFile(path, 'utf8'));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw err;
	}
}

/** Getrennt von `loadConfig`, damit sich das Einlesen ohne Dateisystem testen lässt. */
export function parseConfig(raw: string): AgentConfig {
	const parsed = JSON.parse(raw) as Partial<AgentConfig>;
	if (!parsed.serverUrl || !parsed.token || !parsed.agentId) {
		throw new Error('Konfiguration unvollständig: serverUrl, token und agentId werden gebraucht.');
	}
	return {
		serverUrl: parsed.serverUrl.replace(/\/+$/, ''),
		token: parsed.token,
		agentId: parsed.agentId,
		printers: Array.isArray(parsed.printers) ? parsed.printers : []
	};
}

export async function saveConfig(config: AgentConfig, path = defaultConfigPath()): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, JSON.stringify(config, null, 2) + '\n', {
		// Das Token ist ein Zugangsmittel -- die Datei gehört nicht der ganzen
		// Maschine. Unter Windows ist der Modus wirkungslos, dort schützt der
		// Ort (%APPDATA% des Benutzers).
		mode: 0o600
	});
}

/**
 * Setzt den Agenten auf diesem Rechner zurück -- danach steht wieder die
 * Einrichtung an. Das Token am Server bleibt davon unberührt; wer den Agenten
 * auch dort loswerden will, entfernt ihn zusätzlich in der Verwaltung.
 */
export async function deleteConfig(path = defaultConfigPath()): Promise<void> {
	await rm(path, { force: true });
}
