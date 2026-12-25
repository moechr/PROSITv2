import { browser } from '$app/environment';

/**
 * Grobe Client-Server-Uhrabweichung, aus dem HTTP-`Date`-Header echter
 * API-Antworten abgeleitet (kein eigener Sync-Endpoint nötig -- jede
 * Fastify-Antwort trägt diesen Header ohnehin schon).
 *
 * Behebt einen real gemeldeten Bug: das Änderungsfenster (`isBeforeRelease`
 * in `orderStatus.ts`) verglich bislang ausschließlich die GERÄTEUHR des
 * Kellner-Handys gegen den server-berechneten `releasedAt`-Zeitstempel --
 * geht die Handy-Uhr nach, zeigte der "bearbeiten"-Button länger an, als das
 * Fenster serverseitig tatsächlich schon offen war. Der Bearbeiten-Versuch
 * schlug dann server-seitig korrekt fehl (`NotEditableError`, editLine.ts
 * prüft mit der eigenen Serverzeit), wirkte für die Bedienung aber wie "die
 * Änderung kam nie an, obwohl der Button doch anwählbar war".
 */
class ClockSync {
	offsetMs = $state(0);
	/** Kam schon eine Antwort mit Serverzeit? Vorher ist `offsetMs` nur geraten. */
	abgeglichen = false;

	fromResponse(response: Response) {
		if (!browser) return;
		const header = response.headers.get('date');
		if (!header) return;
		const serverTime = new Date(header).getTime();
		if (Number.isNaN(serverTime)) return;
		this.offsetMs = serverTime - Date.now();
		this.abgeglichen = true;
	}

	/** Serverzeit-korrigierte "jetzt"-Angabe statt der reinen, potenziell abweichenden Geräteuhr. */
	now(): number {
		return Date.now() + this.offsetMs;
	}
}

export const clockSync = new ClockSync();
