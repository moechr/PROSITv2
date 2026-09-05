import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Was die Zentrale lokal behält: die Liste der Systeme, mit denen sie spricht,
 * und je System ein Anmelde-Token.
 *
 * Bewusst wenig -- alles andere (Speisekarte, Drucker, Geräte) lebt auf den
 * Systemen selbst und wird bei jedem Blick frisch geholt. Die Zentrale ist
 * kein zweiter Datenbestand, sondern ein Fernglas mit Transportfunktion.
 *
 * **Das Token ist ein vollwertiger Verwaltungszugang.** Deshalb liegt die
 * Datei im Benutzerprofil und mit `mode 0o600` -- dieselbe Abwägung wie beim
 * Druck-Agenten (apps/print-agent/src/config.ts).
 */
export interface ZentraleConfig {
	systeme: System[];
}

export interface System {
	/** Nur lokal, damit die Oberfläche einen Eintrag ansprechen kann. */
	id: string;
	/** Frei vergeben: "Fest-Server", "Standby", "Werkbank", "Demo (NAS)". */
	name: string;
	/** Basisadresse der API, z. B. http://192.168.178.50:3000 */
	url: string;
	/** Anmelde-Token einer Person mit Verwaltungsrecht. Leer = nur Erreichbarkeit sichtbar. */
	token: string;
	/** Wer angemeldet ist -- damit man sieht, wessen Zugang dort hinterlegt ist. */
	personName: string | null;
	/**
	 * SSH-Ziel dieses Knotens, z. B. "prosit@10.10.10.11". Leer = die Zentrale
	 * zeigt diesen Knoten nur an und kann nichts auf ihm auslösen.
	 *
	 * **Bewusst optional und bewusst nur hier auf dem Notebook.** Damit bleibt
	 * die Grundbedingung der Zentrale unangetastet: kein Dienst auf dem
	 * Festserver, keine eingehende Verbindung, nichts, was im Betrieb
	 * mitlaufen muss (siehe client.ts). Der Preis ist, dass diese Knöpfe nur
	 * wirken, solange dieses Notebook läuft -- am Festtag darf es aus sein,
	 * dann bleibt der Weg über die Kommandozeile, wie er in
	 * docs/architecture.md steht.
	 */
	sshHost: string | null;
	/** Wo das Repository auf dem Knoten liegt. Vorgabe: /opt/prosit */
	repoDir: string | null;
}

export function defaultConfigPath(): string {
	// Gleiche Ortswahl wie beim Druck-Agenten: Benutzer-Konfiguration gehört
	// ins Benutzerprofil, nicht neben die Programmdateien.
	if (process.platform === 'win32') {
		const base = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
		return join(base, 'prosit-zentrale', 'config.json');
	}
	const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
	return join(base, 'prosit-zentrale', 'config.json');
}

/** Wo gezogene Festprofile liegen. Das Notebook IST der Profilspeicher -- siehe README. */
export function profileDir(configPath = defaultConfigPath()): string {
	return join(dirname(configPath), 'profile');
}

export async function loadConfig(path = defaultConfigPath()): Promise<ZentraleConfig> {
	try {
		return parseConfig(await readFile(path, 'utf8'));
	} catch (err) {
		// Kein Grund für einen Fehler: Beim ersten Start gibt es noch nichts.
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { systeme: [] };
		throw err;
	}
}

/** Getrennt vom Dateizugriff, damit sich das Einlesen ohne Dateisystem testen lässt. */
export function parseConfig(raw: string): ZentraleConfig {
	const parsed = JSON.parse(raw) as Partial<ZentraleConfig>;
	const systeme = Array.isArray(parsed.systeme) ? parsed.systeme : [];
	return {
		systeme: systeme
			.filter((s): s is System => Boolean(s && s.id && s.name && s.url))
			.map((s) => ({
				id: s.id,
				name: s.name,
				url: s.url.replace(/\/+$/, ''),
				token: s.token ?? '',
				sshHost: s.sshHost ?? null,
				repoDir: s.repoDir ?? null,
				personName: s.personName ?? null
			}))
	};
}

export async function saveConfig(config: ZentraleConfig, path = defaultConfigPath()): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
}
