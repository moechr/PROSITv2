import { browser } from '$app/environment';

/**
 * Geräte-/Browser-lokale Anzeige-Einstellungen für die Stationsansicht,
 * analog zu `theme.svelte.ts` (`localStorage`, kein Server-Zustand -- betrifft
 * nur, wie DIESES Gerät etwas darstellt, nicht die Daten selbst).
 *
 * `graceHoldEnabled` (hands-on gemeldet, 2026-08-06): die aus
 * `StationSummary.svelte` übernommene Halte-Logik ("erst leerer Platzhalter,
 * dann aufrutschen" gegen Fehltipps beim schnellen Abarbeiten) ist in
 * `StationOpenOrders.svelte` ("Offene Bestellungen") bewusst nur testweise
 * angeboten, **standardmäßig aus** -- per Einstellungen (`SettingsSheet.svelte`)
 * pro Gerät einschaltbar, statt fest zu verdrahten, solange noch nicht klar
 * ist, ob sie sich dort genauso bewährt wie bei den Produktgruppen.
 *
 * `keepUnprintedVisible` (hands-on gemeldet, 2026-08-07: "in der
 * Ausgabeansicht sollen Elemente, die nicht gedruckt wurden, präsent
 * bleiben. Das soll aber ein Setting werden, da in der Testphase nicht
 * gedruckt wird") -- eine als "fertig" abgeschlossene Position wandert
 * normalerweise sofort in "Zuletzt fertig" (Historie), unabhängig davon, ob
 * der zugehörige Druckauftrag tatsächlich schon durch ist
 * (`ServerLine.printStatus`). Eingeschaltet bleibt eine Position stattdessen
 * in "Offene Bestellungen" stehen, bis `printStatus === 'printed'`.
 * **Standardmäßig AUS**, absichtlich: in der aktuellen Testphase läuft gar
 * kein echter Druck (Ebene 8 noch nicht angebunden), `printStatus` bliebe
 * dort für JEDE Position auf Dauer 'queued' -- fest eingeschaltet würde
 * "Offene Bestellungen" dadurch nie wieder leer, egal wie viel tatsächlich
 * abgearbeitet ist.
 */
const GRACE_HOLD_STORAGE_KEY = 'prosit-station-grace-hold';
const KEEP_UNPRINTED_VISIBLE_STORAGE_KEY = 'prosit-station-keep-unprinted-visible';

class StationSettings {
	graceHoldEnabled = $state(false);
	keepUnprintedVisible = $state(false);

	init() {
		if (!browser) return;
		this.graceHoldEnabled = localStorage.getItem(GRACE_HOLD_STORAGE_KEY) === '1';
		this.keepUnprintedVisible = localStorage.getItem(KEEP_UNPRINTED_VISIBLE_STORAGE_KEY) === '1';
	}

	setGraceHoldEnabled(value: boolean) {
		this.graceHoldEnabled = value;
		if (browser) {
			if (value) localStorage.setItem(GRACE_HOLD_STORAGE_KEY, '1');
			else localStorage.removeItem(GRACE_HOLD_STORAGE_KEY);
		}
	}

	setKeepUnprintedVisible(value: boolean) {
		this.keepUnprintedVisible = value;
		if (browser) {
			if (value) localStorage.setItem(KEEP_UNPRINTED_VISIBLE_STORAGE_KEY, '1');
			else localStorage.removeItem(KEEP_UNPRINTED_VISIBLE_STORAGE_KEY);
		}
	}
}

export const stationSettings = new StationSettings();
