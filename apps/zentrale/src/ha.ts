import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { System } from './config.js';

const execFileAsync = promisify(execFile);

/**
 * Die Verwaltungsvorgänge eines HA-Knotens per SSH (Ebene 10, siehe
 * docs/architecture.md).
 *
 * **Warum das hier vertretbar ist, obwohl die Zentrale sonst nur die normale
 * API benutzt:** Ein Failover greift in Docker und Postgres auf dem Host ein.
 * Ihn über den PROSIT-Server zu führen, hieße, dessen Container den
 * Docker-Socket des Hosts zu geben -- faktisch Root auf dem Festserver für
 * jeden, der die App kompromittiert. Der Weg über SSH lässt die Server
 * dagegen unverändert: kein zusätzlicher Dienst, keine eingehende Verbindung,
 * nichts, was im Betrieb mitlaufen muss. Der Schlüssel liegt auf dem Notebook
 * des Admins, und mehr Rechte als der Admin ohnehin hat bekommt dadurch
 * niemand.
 *
 * **Warum der ZUSTAND ebenfalls über SSH kommt und nicht nur über /health**
 * (hands-on gelernt, 2026-09-06): Die Auskunft, die man am dringendsten
 * braucht, betrifft einen Knoten, der gerade NICHT antwortet. Nach jedem
 * Failover wird der abgelöste Knoten stillgelegt -- seine API ist dann tot,
 * und genau er ist derjenige, der einen Handgriff braucht. Eine Übersicht,
 * die in diesem Moment nur "nicht erreichbar" anzeigt und keine einzige
 * Schaltfläche, lässt einen allein, wenn es zählt.
 */

export interface Vorgang {
	titel: string;
	kommando: string;
	timeoutMs: number;
	/** Verwirft Daten oder legt Dienste stillt -- die Oberfläche fragt dann ausgeschrieben nach. */
	einschneidend: boolean;
}

/**
 * Fest verdrahtete Vorgänge statt eines durchgereichten Kommandos. Alles, was
 * von außen kommt, ist die AUSWAHL aus dieser Liste -- niemals der Befehlstext
 * selbst. Ein "führ mal dies aus"-Endpunkt auf einem Werkzeug mit
 * SSH-Schlüsseln für beide Server wäre eine Fernsteuerung mit Root-Rechten.
 *
 * `$SUFFIX` wird auf der GEGENSEITE aufgelöst (aus /etc/prosit-ha.env), nicht
 * hier -- damit steht in dieser Datei kein geratener Knotenname.
 */
export const VORGAENGE: Record<string, Vorgang> = {
	failover: {
		titel: 'Zum Primary befördern',
		kommando: 'sh infra/ha-failover.sh',
		// Großzügig: Der Vorgang wartet auf die letzte WAL des Partners.
		timeoutMs: 180_000,
		einschneidend: true
	},
	standbyAufbauen: {
		titel: 'Als Standby neu aufbauen',
		kommando: 'sh infra/ha-rebuild-standby.sh --ja-wirklich',
		// Eine komplette Basiskopie -- bei größeren Datenbeständen minutenlang.
		timeoutMs: 900_000,
		einschneidend: true
	},
	diensteStarten: {
		titel: 'Dienste starten',
		kommando: 'docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha start postgres-$SUFFIX server-$SUFFIX caddy-$SUFFIX',
		timeoutMs: 120_000,
		einschneidend: false
	},
	diensteStoppen: {
		titel: 'Dienste stilllegen',
		kommando: 'docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha stop caddy-$SUFFIX server-$SUFFIX postgres-$SUFFIX',
		timeoutMs: 120_000,
		einschneidend: true
	},
	keepalivedStarten: {
		titel: 'keepalived starten',
		kommando: 'sudo systemctl start keepalived',
		timeoutMs: 30_000,
		einschneidend: false
	},
	keepalivedStoppen: {
		titel: 'keepalived stoppen',
		kommando: 'sudo systemctl stop keepalived',
		timeoutMs: 30_000,
		einschneidend: true
	}
};

export function istVorgangName(wert: string): boolean {
	return Object.prototype.hasOwnProperty.call(VORGAENGE, wert);
}

/**
 * Welcher Knoten ist das -- "a" oder "b"? Steht auf der Maschine selbst in
 * /etc/prosit-ha.env. Bewusst von dort und nicht aus dem Namen des Eintrags in
 * der Zentrale geraten: Der Name ist frei vergeben ("Fest-Server", "Theke"),
 * die Rolle nicht.
 */
const SUFFIX_LESEN = '. /etc/prosit-ha.env && printf %s "$HA_LOCAL_SUFFIX"';

export interface KnotenZustand {
	/** Maschine per SSH erreichbar -- unabhängig davon, ob PROSIT dort läuft. */
	erreichbar: boolean;
	fehler: string | null;
	/** "a" oder "b", oder null wenn nicht ermittelbar. */
	suffix: string | null;
	/** Welche Container dieses Knotens laufen. */
	dienste: string[];
	keepalived: string | null;
	haeltVip: boolean;
	/** 't' = Standby, 'f' = Primary, null = Datenbank nicht befragbar. */
	inRecovery: string | null;
}

/**
 * Ein Schuss statt sechs: Alles, was die Übersicht über einen Knoten wissen
 * muss, in einem einzigen SSH-Aufruf. Jede Zeile ist ein `schluessel=wert`.
 * Bricht bewusst nirgends ab (`|| true`) -- eine Teilauskunft ist besser als
 * gar keine, gerade auf einem halb kaputten Knoten.
 */
const ZUSTAND_SKRIPT = [
	'. /etc/prosit-ha.env 2>/dev/null || true',
	'S="${HA_LOCAL_SUFFIX:-}"',
	'echo "suffix=$S"',
	'cd "${REPO_DIR:-/opt/prosit}" 2>/dev/null || exit 0',
	'DC="docker compose -f infra/docker-compose.ha.yml --env-file infra/.env.ha"',
	'echo "dienste=$($DC ps --services --filter status=running 2>/dev/null | tr \'\\n\' \',\')"',
	'echo "keepalived=$(systemctl is-active keepalived 2>/dev/null)"',
	'. infra/.env.ha 2>/dev/null || true',
	'if ip -o -4 addr show 2>/dev/null | grep -q "[[:space:]]${HA_VIP}/"; then echo "vip=ja"; else echo "vip=nein"; fi',
	'echo "recovery=$($DC exec -T postgres-$S psql -U prosit -d prosit -tAc \'select pg_is_in_recovery();\' 2>/dev/null | tr -d \'\\r\')"'
].join('\n');

/**
 * Der Zustand eines Knotens, gelesen über SSH statt über die API.
 *
 * Kurzes Zeitlimit: Diese Abfrage läuft im Takt der Übersicht mit; ein Knoten,
 * der hängt, darf sie nicht aufhalten.
 */
export async function knotenZustand(system: System): Promise<KnotenZustand> {
	const leer: KnotenZustand = {
		erreichbar: false,
		fehler: null,
		suffix: null,
		dienste: [],
		keepalived: null,
		haeltVip: false,
		inRecovery: null
	};
	if (!system.sshHost) return { ...leer, fehler: 'Kein SSH-Zugang hinterlegt.' };

	try {
		const { stdout } = await execFileAsync(
			'ssh',
			['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', system.sshHost, ZUSTAND_SKRIPT],
			{ timeout: 20_000, maxBuffer: 1024 * 1024 }
		);
		const werte = new Map<string, string>();
		for (const zeile of stdout.split('\n')) {
			const i = zeile.indexOf('=');
			if (i > 0) werte.set(zeile.slice(0, i).trim(), zeile.slice(i + 1).trim());
		}
		return {
			erreichbar: true,
			fehler: null,
			suffix: werte.get('suffix') || null,
			dienste: (werte.get('dienste') ?? '').split(',').filter(Boolean),
			keepalived: werte.get('keepalived') || null,
			haeltVip: werte.get('vip') === 'ja',
			inRecovery: werte.get('recovery') || null
		};
	} catch (err) {
		return { ...leer, fehler: (err as Error).message };
	}
}

export interface VorgangErgebnis {
	ok: boolean;
	ausgabe: string;
}

/**
 * `execFile` statt `exec`: Der SSH-Aufruf geht als Argumentliste an das
 * Programm, nicht durch eine Shell auf diesem Rechner. Der Kommandotext für
 * die Gegenseite stammt ausschließlich aus VORGAENGE oben.
 *
 * `BatchMode=yes` ist wichtig: Ohne den würde ssh bei fehlendem Schlüssel nach
 * einem Passwort fragen -- und in einem Serverprozess ohne Terminal hinge der
 * Aufruf dann, bis das Zeitlimit greift, statt sauber zu scheitern.
 */
export async function vorgangAusfuehren(system: System, name: string): Promise<VorgangErgebnis> {
	if (!system.sshHost) throw new Error('Für dieses System ist kein SSH-Zugang hinterlegt.');
	const vorgang = VORGAENGE[name];
	if (!vorgang) throw new Error('Unbekannter Vorgang.');
	const repo = system.repoDir ?? '/opt/prosit';
	const fern = `cd ${repo} && SUFFIX="$(${SUFFIX_LESEN})" && ${vorgang.kommando}`;

	try {
		const { stdout, stderr } = await execFileAsync(
			'ssh',
			['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', system.sshHost, fern],
			{ timeout: vorgang.timeoutMs, maxBuffer: 4 * 1024 * 1024 }
		);
		return { ok: true, ausgabe: `${stdout}${stderr}`.trim() };
	} catch (err) {
		// Die Skripte melden ihre Abbruchgründe im Klartext ("Partner antwortet
		// noch -- Abbruch statt Split-Brain-Risiko"). Genau das ist die
		// interessante Information; eine nackte Exit-Code-Meldung wäre wertlos.
		const e = err as { stdout?: string; stderr?: string; message: string };
		const ausgabe = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim();
		return { ok: false, ausgabe: ausgabe || e.message };
	}
}
