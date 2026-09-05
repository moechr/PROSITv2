import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { System } from './config.js';

const execFileAsync = promisify(execFile);

/**
 * Die beiden HA-Vorgänge per SSH auf einem Knoten auslösen (Ebene 10, siehe
 * docs/architecture.md).
 *
 * **Warum das hier vertretbar ist, obwohl die Zentrale sonst nur die normale
 * API benutzt:** Ein Failover ist kein API-Aufruf, sondern ein Eingriff in
 * Docker und Postgres auf dem Host. Ihn über den PROSIT-Server zu führen,
 * hieße, dessen Container den Docker-Socket des Hosts zu geben -- faktisch
 * Root auf dem Festserver für jeden, der die App kompromittiert. Der Weg über
 * SSH lässt die Server dagegen unverändert: kein zusätzlicher Dienst, keine
 * eingehende Verbindung, nichts, was im Betrieb mitlaufen muss. Der Schlüssel
 * liegt auf dem Notebook des Admins, und mehr Rechte als der Admin ohnehin
 * hat bekommt dadurch niemand.
 *
 * **Was das NICHT besser macht:** Ein Knopf ersetzt kein Hinsehen. Ein
 * Failover ist auch von hier aus die Entscheidung "der andere ist wirklich
 * tot" -- und die kann nur ein Mensch treffen, der nachgesehen hat. Die
 * Skripte auf den Knoten prüfen weiterhin selbst gegen (Partner-Erreichbarkeit,
 * Referenzziel) und brechen ab, wenn die Lage unklar ist; dieser Weg umgeht
 * davon nichts.
 */

/**
 * Fest verdrahtete Vorgänge statt eines durchgereichten Kommandos. Alles,
 * was von außen kommt, ist die AUSWAHL zwischen diesen beiden -- niemals der
 * Befehlstext selbst. Ein "führ mal dies aus"-Endpunkt auf einem Werkzeug mit
 * SSH-Schlüsseln für beide Server wäre eine Fernsteuerung mit Root-Rechten.
 */
export const VORGAENGE = {
	failover: {
		titel: 'Zum Primary befördern',
		kommando: 'sh infra/ha-failover.sh',
		/** Großzügig: Schritt 2 wartet auf die letzte WAL, das darf dauern. */
		timeoutMs: 180_000
	},
	standbyAufbauen: {
		titel: 'Als Standby neu aufbauen',
		kommando: 'sh infra/ha-rebuild-standby.sh --ja-wirklich',
		/** Eine komplette Basiskopie -- bei größeren Datenbeständen minutenlang. */
		timeoutMs: 900_000
	}
} as const;

export type VorgangName = keyof typeof VORGAENGE;

export function istVorgangName(wert: string): wert is VorgangName {
	return Object.prototype.hasOwnProperty.call(VORGAENGE, wert);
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
export async function vorgangAusfuehren(system: System, name: VorgangName): Promise<VorgangErgebnis> {
	if (!system.sshHost) {
		throw new Error('Für dieses System ist kein SSH-Zugang hinterlegt.');
	}
	const vorgang = VORGAENGE[name];
	const repo = system.repoDir ?? '/opt/prosit';
	const fern = `cd ${repo} && ${vorgang.kommando}`;

	try {
		const { stdout, stderr } = await execFileAsync(
			'ssh',
			['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', system.sshHost, fern],
			{ timeout: vorgang.timeoutMs, maxBuffer: 4 * 1024 * 1024 }
		);
		return { ok: true, ausgabe: `${stdout}${stderr}`.trim() };
	} catch (err) {
		// Die Skripte melden ihre Abbruchgründe im Klartext auf stdout/stderr
		// ("Partner antwortet noch -- Abbruch statt Split-Brain-Risiko"). Genau
		// das ist die interessante Information; eine nackte Exit-Code-Meldung
		// wäre hier wertlos.
		const e = err as { stdout?: string; stderr?: string; message: string };
		const ausgabe = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim();
		return { ok: false, ausgabe: ausgabe || e.message };
	}
}
