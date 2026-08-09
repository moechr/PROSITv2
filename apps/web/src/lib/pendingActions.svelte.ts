/**
 * Sperrt einen Button für die Dauer seiner eigenen Server-Anfrage (hands-on
 * gemeldet, 2026-08-05) -- verhindert das konkrete Doppel-Tap-Szenario bei
 * langsamer Verbindung: ein ungeduldiger zweiter Tap während die erste
 * Anfrage noch läuft feuerte bisher einen zweiten Request auf dieselbe
 * (ggf. inzwischen schon abgeschlossene) Position ab, der dann in einen an
 * sich harmlosen, aber unnötig beunruhigenden Fehler lief ("Position ist
 * bereits abgeschlossen").
 *
 * Bewusst mit Sicherheits-Timeout statt einer bedingungslosen Sperre: die
 * Handler in `+page.svelte` fangen ihre eigenen Fehler zwar schon ab und
 * werfen nie (das Promise löst also so gut wie immer auf), aber ein echter
 * Verbindungsabbruch mitten in der Anfrage könnte den Request theoretisch
 * unbegrenzt hängen lassen -- ohne Timeout bliebe der Button dann für immer
 * tot, ohne Ausweg außer Neuladen. Der Timeout entsperrt nur die UI wieder,
 * er bricht die eigentliche Anfrage nicht ab (kein AbortController hier --
 * passt zur bestehenden Einfachheit der übrigen Fetch-Aufrufe in diesem
 * Projekt).
 */
const PENDING_TIMEOUT_MS = 9000;

/**
 * Ab hier gilt eine laufende Anfrage als "dauert länger als gewöhnlich" und
 * die Anzeige eskaliert (hands-on gemeldet, 2026-08-10: "wann immer auf den
 * server gewartet wird bei langsamen verbindungen"). Bewusst derselbe
 * Schwellwert wie im Zahldialog, damit sich die App überall gleich anfühlt.
 */
const SLOW_AFTER_MS = 3000;

/**
 * Dasselbe "dauert länger als gewöhnlich" für eine EINZELNE laufende Aktion,
 * ohne Schlüssel -- für Stellen mit genau einem gleichzeitigen Vorgang
 * (Zahldialog, POS-Kasse). Teilt sich bewusst `SLOW_AFTER_MS` mit dem
 * Tracker oben, damit die Schwelle nur an einer Stelle steht.
 */
export function createSlowFlag() {
	let slow = $state(false);
	let timer: ReturnType<typeof setTimeout> | null = null;

	return {
		get value() {
			return slow;
		},
		/** Beim Start der Anfrage aufrufen. */
		start() {
			if (timer) clearTimeout(timer);
			slow = false;
			timer = setTimeout(() => (slow = true), SLOW_AFTER_MS);
		},
		/** Im `finally` der Anfrage aufrufen. */
		stop() {
			if (timer) clearTimeout(timer);
			timer = null;
			slow = false;
		}
	};
}

export function createPendingTracker() {
	let pendingIds = $state(new Set<string>());
	let slowIds = $state(new Set<string>());

	function has(id: string): boolean {
		return pendingIds.has(id);
	}

	/**
	 * true, sobald diese eine Anfrage die Schwelle überschritten hat -- gedacht
	 * für einen zusätzlichen Hinweis am betroffenen Element, nicht als Ersatz
	 * für `has()` (der Spinner läuft von Anfang an, nur der Text/die Färbung
	 * eskaliert).
	 */
	function isSlow(id: string): boolean {
		return slowIds.has(id);
	}

	function add(id: string) {
		const next = new Set(pendingIds);
		next.add(id);
		pendingIds = next;
	}

	function remove(id: string) {
		if (pendingIds.has(id)) {
			const next = new Set(pendingIds);
			next.delete(id);
			pendingIds = next;
		}
		if (slowIds.has(id)) {
			const next = new Set(slowIds);
			next.delete(id);
			slowIds = next;
		}
	}

	function markSlow(id: string) {
		if (!pendingIds.has(id) || slowIds.has(id)) return;
		const next = new Set(slowIds);
		next.add(id);
		slowIds = next;
	}

	/**
	 * Führt `action` aus, sperrt `id` währenddessen; ignoriert einen weiteren
	 * Tap auf dieselbe `id`, solange sie schon läuft. Der Rückgabewert von
	 * `action` interessiert hier nicht (manche Handler melden per `boolean`,
	 * ob der Server bestätigt hat) -- gewartet wird nur auf das Auflösen.
	 */
	function run(id: string, action: () => unknown) {
		if (pendingIds.has(id)) return;
		add(id);

		let settled = false;
		const slowTimer = setTimeout(() => markSlow(id), SLOW_AFTER_MS);
		const clear = () => {
			if (settled) return;
			settled = true;
			clearTimeout(slowTimer);
			remove(id);
		};

		Promise.resolve()
			.then(action)
			.finally(clear);
		setTimeout(clear, PENDING_TIMEOUT_MS);
	}

	return {
		has,
		isSlow,
		run
	};
}
