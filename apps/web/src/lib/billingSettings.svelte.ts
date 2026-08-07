import { browser } from '$app/environment';

/**
 * Geräte-/Browser-lokale Abrechnungs-Einstellungen, gleiches Muster wie
 * `stationSettings.svelte.ts`/`theme.svelte.ts` (`localStorage`, kein
 * Server-Zustand).
 *
 * `tipAsChangeEnabled` (hands-on gemeldet, 2026-08-07, zur Checkbox "Gast
 * lässt das Rückgeld als Trinkgeld da" in PaymentDialog.svelte): "das ist
 * eine Option, die auch nur angezeigt werden soll, wenn es konfiguriert
 * wurde. Default soll kein Rückgeld als Trinkgeld verbucht werden können."
 * -- standardmäßig AUS, die Checkbox ist dann in PaymentDialog gar nicht
 * erst im DOM (nicht nur deaktiviert) -- ohne sie sichtbar anzubieten, bleibt
 * ein Rückgeld immer schlicht Rückgeld, `keepAsTip` kann dann nie wahr
 * werden.
 */
const TIP_AS_CHANGE_STORAGE_KEY = 'prosit-tip-as-change-enabled';

class BillingSettings {
	tipAsChangeEnabled = $state(false);

	init() {
		if (!browser) return;
		this.tipAsChangeEnabled = localStorage.getItem(TIP_AS_CHANGE_STORAGE_KEY) === '1';
	}

	setTipAsChangeEnabled(value: boolean) {
		this.tipAsChangeEnabled = value;
		if (browser) {
			if (value) localStorage.setItem(TIP_AS_CHANGE_STORAGE_KEY, '1');
			else localStorage.removeItem(TIP_AS_CHANGE_STORAGE_KEY);
		}
	}
}

export const billingSettings = new BillingSettings();
