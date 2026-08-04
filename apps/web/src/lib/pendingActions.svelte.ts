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

export function createPendingTracker() {
	let pendingIds = $state(new Set<string>());

	function has(id: string): boolean {
		return pendingIds.has(id);
	}

	function add(id: string) {
		const next = new Set(pendingIds);
		next.add(id);
		pendingIds = next;
	}

	function remove(id: string) {
		if (!pendingIds.has(id)) return;
		const next = new Set(pendingIds);
		next.delete(id);
		pendingIds = next;
	}

	/** Führt `action` aus, sperrt `id` währenddessen; ignoriert einen weiteren Tap auf dieselbe `id`, solange sie schon läuft. */
	function run(id: string, action: () => void | Promise<void>) {
		if (pendingIds.has(id)) return;
		add(id);

		let settled = false;
		const clear = () => {
			if (settled) return;
			settled = true;
			remove(id);
		};

		Promise.resolve()
			.then(action)
			.finally(clear);
		setTimeout(clear, PENDING_TIMEOUT_MS);
	}

	return {
		has,
		run
	};
}
