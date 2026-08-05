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
 */
const GRACE_HOLD_STORAGE_KEY = 'prosit-station-grace-hold';

class StationSettings {
	graceHoldEnabled = $state(false);

	init() {
		if (!browser) return;
		this.graceHoldEnabled = localStorage.getItem(GRACE_HOLD_STORAGE_KEY) === '1';
	}

	setGraceHoldEnabled(value: boolean) {
		this.graceHoldEnabled = value;
		if (browser) {
			if (value) localStorage.setItem(GRACE_HOLD_STORAGE_KEY, '1');
			else localStorage.removeItem(GRACE_HOLD_STORAGE_KEY);
		}
	}
}

export const stationSettings = new StationSettings();
