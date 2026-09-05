import type { System } from './config.js';

/**
 * Alles, was die Zentrale mit einem PROSIT-Server tut, geht über dessen
 * **normale API** -- es gibt keinen Zentralen-Dienst auf dem Festserver, keine
 * eingehende Verbindung von außen und nichts, was im Betrieb mitlaufen muss.
 *
 * Das ist die Bedingung, unter der eine Zentrale in diesem Projekt überhaupt
 * vertretbar ist: Das Notebook darf am Festtag ausgeschaltet sein, ohne dass
 * irgendetwas fehlt.
 */

/** Kurz gehalten: Ein System, das nicht antwortet, soll die Übersicht nicht aufhalten. */
const TIMEOUT_MS = 5000;

export class ServerFehler extends Error {
	constructor(
		message: string,
		readonly status: number | null
	) {
		super(message);
		this.name = 'ServerFehler';
	}
}

async function anfrage(
	system: Pick<System, 'url' | 'token'>,
	pfad: string,
	init: RequestInit = {},
	timeoutMs = TIMEOUT_MS
): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const headers = new Headers(init.headers);
		if (system.token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${system.token}`);
		return await fetch(`${system.url}${pfad}`, { ...init, headers, signal: controller.signal });
	} catch (err) {
		if (err instanceof DOMException && err.name === 'AbortError') {
			throw new ServerFehler(`Keine Antwort innerhalb von ${Math.round(timeoutMs / 1000)} s.`, null);
		}
		throw new ServerFehler(`Nicht erreichbar: ${(err as Error).message}`, null);
	} finally {
		clearTimeout(timer);
	}
}

async function json<T>(res: Response): Promise<T> {
	if (!res.ok) {
		// 401/403 sind der häufigste Fall und verdienen Klartext: Ein
		// abgelaufenes Token sieht in einer Übersicht sonst aus wie ein
		// kaputter Server.
		if (res.status === 401) throw new ServerFehler('Nicht angemeldet -- Zugang fehlt oder ist abgelaufen.', 401);
		if (res.status === 403) throw new ServerFehler('Dem hinterlegten Zugang fehlt das Verwaltungsrecht.', 403);
		throw new ServerFehler(`Server antwortete mit ${res.status}.`, res.status);
	}
	return (await res.json()) as T;
}

export interface Person {
	id: string;
	name: string;
	role: string;
	allowedViews: string[];
}

/** Wer sich an diesem System anmelden kann. Öffentlich -- daraus baut auch die App ihre Namensliste. */
export async function personen(url: string): Promise<Person[]> {
	const res = await anfrage({ url: url.replace(/\/+$/, ''), token: '' }, '/staff');
	const daten = await json<{ staff: Person[] }>(res);
	return daten.staff;
}

/**
 * Anmelden wie eine Person -- kein eigener Mechanismus für die Zentrale.
 *
 * Bewusst so: Ein zweiter Zugangsweg wäre ein zweiter Weg, an dem etwas
 * schiefgehen kann, und er ginge am Widerruf vorbei ("Alle Anmeldungen dieser
 * Person beenden" in Verwaltung → Personal gilt so auch für das Notebook).
 */
export async function anmelden(url: string, staffId: string, pin?: string): Promise<{ token: string; name: string }> {
	const basis = url.replace(/\/+$/, '');
	const res = await anfrage({ url: basis, token: '' }, '/login', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ staffId, pin })
	});
	if (res.status === 401) throw new ServerFehler('Für diese Person ist ein PIN hinterlegt.', 401);
	if (res.status === 403) throw new ServerFehler('PIN stimmt nicht.', 403);
	const daten = await json<{ token: string; staff: { name: string } }>(res);
	return { token: daten.token, name: daten.staff.name };
}

export interface Drucker {
	id: string;
	name: string;
	transport: string;
	host: string | null;
	lastSeenAt: number | null;
	lastError: string | null;
	addressConfirmedAt: number | null;
	pendingJobs: number;
}

/** Ausschnitt aus `BackupStatus` des Servers -- nur, was in einer Übersicht zählt. */
export interface Sicherung {
	enabled: boolean;
	directory: string | null;
	intervalMinutes: number;
	lastSuccessAt: number | null;
	lastError: string | null;
	lastErrorAt: number | null;
}

/**
 * Was die Datenbank dieses Knotens gerade TUT (siehe
 * apps/server/src/haStatus.ts) -- im Gegensatz zu `standby`, das nur sagt,
 * wofür der Knoten vorgesehen IST. Gehen die beiden auseinander, ist genau
 * das die Störung, die am 2026-09-05 stundenlang unbemerkt blieb.
 */
export type HaLage = 'einzelbetrieb' | 'ok' | 'ohne_reserve' | 'schreibgeschuetzt' | 'unbekannt';

export interface Ueberblick {
	erreichbar: boolean;
	fehler: string | null;
	standby: boolean;
	lage: HaLage;
	/** Verbundene Standbys -- nur auf einem Primary aussagekräftig. */
	standbys: number;
	gitSha: string | null;
	gestartetAm: number | null;
	/** Null, solange kein (gültiger) Zugang hinterlegt ist -- dann bleibt es bei der Erreichbarkeit. */
	drucker: Drucker[] | null;
	sicherung: Sicherung | null;
	geraete: { online: number; gesamt: number; zugeordnetOffline: number } | null;
	rechteFehler: string | null;
}

/**
 * Ein Blick auf ein System. Sammelt die Auskünfte, die im Betrieb zählen, und
 * hält dabei die Erreichbarkeit von den rechtepflichtigen Teilen getrennt: Ein
 * System ohne hinterlegten Zugang soll trotzdem als "läuft" zu sehen sein.
 */
export async function ueberblick(system: System): Promise<Ueberblick> {
	const stand: Ueberblick = {
		erreichbar: false,
		fehler: null,
		standby: false,
		lage: 'unbekannt',
		standbys: 0,
		gitSha: null,
		gestartetAm: null,
		drucker: null,
		sicherung: null,
		geraete: null,
		rechteFehler: null
	};

	try {
		const health = await json<{
			ok: boolean;
			standby?: boolean;
			lage?: HaLage;
			standbys?: number;
			gitSha?: string | null;
			gestartetAm?: number;
		}>(await anfrage(system, '/health'));
		stand.erreichbar = health.ok === true;
		stand.standby = health.standby === true;
		// Ältere Server kennen `lage` noch nicht -- dann lieber 'unbekannt' als
		// eine erfundene Entwarnung.
		stand.lage = health.lage ?? 'unbekannt';
		stand.standbys = health.standbys ?? 0;
		stand.gitSha = health.gitSha ?? null;
		stand.gestartetAm = health.gestartetAm ?? null;
	} catch (err) {
		stand.fehler = (err as Error).message;
		return stand;
	}

	if (!system.token) return stand;

	// Die drei rechtepflichtigen Auskünfte nebeneinander: Sie hängen nicht
	// voneinander ab, und nacheinander würde ein langsames System die
	// Übersicht dreimal so lange aufhalten.
	const [drucker, sicherung, geraete] = await Promise.allSettled([
		anfrage(system, '/print-instances').then((r) => json<{ printInstances: Drucker[] }>(r)),
		anfrage(system, '/backup-status').then((r) => json<Sicherung>(r)),
		anfrage(system, '/devices').then((r) => json<{ devices: { online: boolean }[]; zugeordnetOffline: unknown[] }>(r))
	]);

	if (drucker.status === 'fulfilled') stand.drucker = drucker.value.printInstances;
	else stand.rechteFehler = (drucker.reason as Error).message;

	if (sicherung.status === 'fulfilled') {
		const s = sicherung.value;
		stand.sicherung = {
			enabled: s.enabled,
			directory: s.directory,
			intervalMinutes: s.intervalMinutes,
			lastSuccessAt: s.lastSuccessAt,
			lastError: s.lastError,
			lastErrorAt: s.lastErrorAt
		};
	}

	if (geraete.status === 'fulfilled') {
		stand.geraete = {
			online: geraete.value.devices.filter((g) => g.online).length,
			gesamt: geraete.value.devices.length,
			zugeordnetOffline: geraete.value.zugeordnetOffline?.length ?? 0
		};
	}

	return stand;
}

/** Festprofil ziehen. Dieselbe Datei, die auch Verwaltung → Sicherung herunterlädt. */
export async function profilZiehen(system: System): Promise<unknown> {
	// Großzügiger als die Übersicht: Ein Export sammelt die halbe Einrichtung.
	return json<unknown>(await anfrage(system, '/export', {}, 30_000));
}

/**
 * Festprofil ausrollen. Der Server lehnt das ab, solange am Ziel Bestellungen
 * stehen -- diese Sperre gehört dorthin und wird hier bewusst nicht umgangen.
 */
export async function profilAusrollen(system: System, profil: unknown): Promise<void> {
	const res = await anfrage(
		system,
		'/import',
		{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profil) },
		60_000
	);
	if (res.ok) return;

	// Die Ablehnungen des Servers sind hier die eigentliche Nachricht ("am Ziel
	// stehen Bestellungen", "unbekannte Ausgabestelle") -- ein nacktes
	// "Fehler 409" wäre auf dem Aufbau-Notebook wertlos.
	const text = await res.text().catch(() => '');
	let meldung = `Server antwortete mit ${res.status}.`;
	try {
		const daten = JSON.parse(text) as { message?: string; error?: string };
		meldung = daten.message ?? daten.error ?? meldung;
	} catch {
		if (text) meldung = text.slice(0, 300);
	}
	throw new ServerFehler(meldung, res.status);
}
