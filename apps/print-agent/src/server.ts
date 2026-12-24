/** Alles, was der Agent vom PROSIT-Server braucht -- an einer Stelle, damit die Poll-Schleife frei von Fetch-Details bleibt. */

export interface QueuedJob {
	id: string;
	createdAt: number;
	preview: string;
	escposBase64: string;
}

export interface RemotePrinter {
	id: string;
	name: string;
	transport: 'manual' | 'network' | 'agent';
}

export class ServerError extends Error {}

/**
 * Zeitgrenze für einen Abruf, der NICHT offengehalten wird. Der Long-Poll
 * rechnet sich seine eigene aus (Wartezeit + dieser Zuschlag).
 *
 * Ohne Grenze kann eine Anfrage unbegrenzt hängen: bricht die Verbindung weg,
 * ohne dass die Gegenstelle sie sauber schließt (WLAN weg, Server hart
 * beendet, Route tot), wartet `fetch` weiter. Und ein hängender Abruf meldet
 * WEDER ErfolG NOCH Fehler -- die Gesundheitsanzeige bleibt deshalb auf dem
 * letzten guten Stand stehen und zeigt weiter grün, während dieser Drucker in
 * Wahrheit gar nichts mehr abholt. Genau dieses Bild am 2026-08-13: "der
 * zuletzt erreichbar zähler blieb stehen", Anzeige trotzdem in Ordnung.
 */
const REQUEST_TIMEOUT_MS = 15_000;
/** Zuschlag auf die Long-Poll-Wartezeit, bevor der Abruf selbst abgebrochen wird. */
const LONG_POLL_GRACE_MS = 10_000;

/**
 * Verbindet das übergebene Abbruchsignal mit der Zeitgrenze -- `AbortSignal.any`
 * gibt es erst ab Node 20.3, und der Agent soll auf dem laufen, was am
 * Vereinsheim-Rechner installiert ist.
 *
 * `freigeben()` nimmt die Listener wieder vom übergebenen Signal. Vorher hingen
 * sie dort für immer: Das Signal der Schleifen lebt so lange wie der Agent, und
 * jeder Abruf hängte zwei Listener an. Nach elf Abrufen meldete Node
 * `MaxListenersExceededWarning`, und mit jedem Auftrag wuchs der Speicher ein
 * Stück.
 */
export function mitZeitgrenze(timeoutMs: number, signal?: AbortSignal): { signal: AbortSignal; freigeben: () => void } {
	const zeit = AbortSignal.timeout(timeoutMs);
	if (!signal) return { signal: zeit, freigeben: () => {} };
	const controller = new AbortController();
	const vonAussen = () => controller.abort(signal.reason);
	const vonZeit = () => controller.abort(zeit.reason);
	const freigeben = () => {
		signal.removeEventListener('abort', vonAussen);
		zeit.removeEventListener('abort', vonZeit);
	};
	if (signal.aborted) controller.abort(signal.reason);
	else if (zeit.aborted) controller.abort(zeit.reason);
	else {
		signal.addEventListener('abort', vonAussen, { once: true });
		zeit.addEventListener('abort', vonZeit, { once: true });
	}
	return { signal: controller.signal, freigeben };
}

async function request(
	serverUrl: string,
	path: string,
	init: RequestInit & { token?: string; timeoutMs?: number } = {}
): Promise<Response> {
	const { token, timeoutMs, signal, ...rest } = init;
	const grenze = mitZeitgrenze(timeoutMs ?? REQUEST_TIMEOUT_MS, signal ?? undefined);
	try {
		const res = await fetch(`${serverUrl}${path}`, {
			...rest,
			signal: grenze.signal,
			headers: {
				...(rest.headers ?? {}),
				...(token ? { Authorization: `Bearer ${token}` } : {})
			}
		});
		// Den Rumpf noch innerhalb der Zeitgrenze lesen: Danach werden die
		// Listener freigegeben, ein späteres res.json() beim Aufrufer wäre
		// sonst nicht mehr abbrechbar.
		const rumpf = await res.text();
		if (!res.ok) {
			let message: string | undefined;
			try {
				message = (JSON.parse(rumpf) as { message?: string }).message;
			} catch {
				message = undefined;
			}
			throw new ServerError(message ?? `${path} fehlgeschlagen (${res.status})`);
		}
		return new Response(res.status === 204 || res.status === 205 || res.status === 304 ? null : rumpf, {
			status: res.status,
			statusText: res.statusText,
			headers: res.headers
		});
	} finally {
		grenze.freigeben();
	}
}

/** Löst den Kopplungscode aus der Verwaltung gegen ein dauerhaftes Token ein. */
export async function pair(serverUrl: string, code: string, name: string): Promise<{ agentId: string; token: string }> {
	const res = await request(serverUrl, '/print-agents/pair', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ code, name })
	});
	return res.json() as Promise<{ agentId: string; token: string }>;
}

export async function listRemotePrinters(serverUrl: string): Promise<RemotePrinter[]> {
	const res = await request(serverUrl, '/print-instances');
	const data = (await res.json()) as { printInstances: RemotePrinter[] };
	return data.printInstances;
}

/**
 * Holt wartende Jobs. `waitMs` hält die Anfrage serverseitig offen, bis
 * etwas da ist (Long-Poll) -- damit steht der Bon praktisch sofort am
 * Drucker, statt bis zum nächsten Abfrageintervall zu warten.
 */
export async function fetchJobs(
	serverUrl: string,
	token: string,
	printInstanceId: string,
	waitMs: number,
	/**
	 * Bricht den laufenden Long-Poll ab. Gebraucht für den simulierten
	 * Abriss: ohne das liefe die schon offene Anfrage noch bis zu 25 Sekunden
	 * weiter und lieferte Aufträge aus, obwohl "Abriss" längst gesetzt ist.
	 */
	signal?: AbortSignal
): Promise<QueuedJob[]> {
	const res = await request(serverUrl, `/print-instances/${printInstanceId}/next-jobs?wait=${waitMs}`, {
		token,
		signal,
		// Der Server hält bis `waitMs` offen -- erst danach ist Schweigen ein Fehler.
		timeoutMs: waitMs + LONG_POLL_GRACE_MS
	});
	const data = (await res.json()) as { jobs: QueuedJob[] };
	return data.jobs;
}

/** Bestätigt einen gedruckten Job -- erst danach verschwindet er aus der Warteschlange. */
export async function ackJob(serverUrl: string, token: string, jobId: string): Promise<void> {
	await request(serverUrl, `/print-jobs/${jobId}`, { method: 'DELETE', token });
}

/**
 * Holt die Druckerzuordnung vom Server (Ebene 11, Auto-Provisionierung).
 *
 * Damit ist der Server die maßgebliche Quelle für "welcher Server-Drucker
 * liegt auf welcher lokalen Warteschlange" -- vorbereitbar auf der Werkbank,
 * Teil des Festprofils, sichtbar in der Verwaltung. Die lokale `config.json`
 * hält die Antwort weiter vor, damit der Agent auch startet, wenn der Server
 * gerade nicht da ist.
 *
 * `hatProfil: false` heißt: Für diesen Agenten ist zentral nichts hinterlegt
 * (etwa weil er von Hand gekoppelt wurde). Dann bleibt es bei der lokalen
 * Zuordnung -- ein von Hand eingerichteter Agent soll sich durch dieses
 * Feature nicht plötzlich seine Drucker wegnehmen lassen.
 */
export async function fetchAgentConfig(
	serverUrl: string,
	token: string
): Promise<{ hostname: string; hatProfil: boolean; printers: { printInstanceId: string; printInstanceName: string; target: string }[] }> {
	const res = await request(serverUrl, '/print-agents/me/config', { token });
	return res.json() as Promise<{
		hostname: string;
		hatProfil: boolean;
		printers: { printInstanceId: string; printInstanceName: string; target: string }[];
	}>;
}

/**
 * Meldet, welche Drucker das Betriebssystem hier kennt.
 *
 * Ohne diese Selbstauskunft könnte man in der Verwaltung zwar eine Zuordnung
 * eintippen, aber nicht sehen, worauf -- gerade ein USB-Drucker bekommt
 * seinen Warteschlangennamen erst auf der Maschine.
 */
export async function reportLocalPrinters(
	serverUrl: string,
	token: string,
	printers: { name: string; detail: string | null; serial?: string | null; usbPort?: string | null; uri?: string | null }[],
	/** Ergebnis eines ausgeführten „Erkennen“ (erkennen.ts), sonst weglassen. */
	erkannt?: { auftrag: string; ok: boolean; fehler: string | null } | null,
	signal?: AbortSignal
): Promise<{ auftrag: string; queue: string } | null> {
	const res = await request(serverUrl, '/print-agents/me/printers', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		token,
		signal,
		body: JSON.stringify(erkannt ? { printers, erkannt } : { printers })
	});
	// Ein älterer Server antwortet nur mit { ok: true } -- dann gibt es nichts zu erkennen.
	const body = (await res.json().catch(() => ({}))) as { erkennen?: { auftrag: string; queue: string } | null };
	return body.erkennen ?? null;
}

/**
 * Meldet dem Server den Zustand des lokalen Drucksystems (Ebene 8). Der
 * Server merkt sich daraus den Beginn des Problems -- daran hängt an der
 * Station die Warnung und die Menge der nachzudruckenden Bons.
 */
export async function reportPrinterState(
	serverUrl: string,
	token: string,
	printInstanceId: string,
	state: 'ok' | 'error',
	detail: string | null
): Promise<void> {
	await request(serverUrl, `/print-instances/${printInstanceId}/status`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		token,
		body: JSON.stringify({ state, detail })
	});
}

export interface WarteschlangenMeldung {
	printInstanceId: string;
	jobs: number;
	geleert?: { auftrag: string; entfernt: number; uebrig: number; fehler: string | null };
}

export interface LeerenAuftrag {
	printInstanceId: string;
	auftrag: string;
}

/**
 * Meldet, wie viele Aufträge im Drucksystem dieses Rechners stecken. Zurück
 * kommt, welche Warteschlange die Verwaltung geleert haben möchte.
 */
export async function reportQueues(serverUrl: string, token: string, queues: WarteschlangenMeldung[]): Promise<LeerenAuftrag[]> {
	const res = await request(serverUrl, '/print-agents/me/queues', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		token,
		body: JSON.stringify({ queues })
	});
	return ((await res.json()) as { leeren: LeerenAuftrag[] }).leeren;
}
