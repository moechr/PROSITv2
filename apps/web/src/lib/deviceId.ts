import { browser } from '$app/environment';
import { newId } from './id';

/**
 * Dauerhafte Kennung dieses Geräts -- Grundlage der Geräte-Übersicht
 * (Ebene 11). Sie hängt am Browser-Profil, nicht am angemeldeten Personal:
 * dasselbe Tablet bleibt dasselbe Tablet, auch wenn dort später jemand
 * anderes arbeitet, und genau das will die Verwaltung sehen.
 *
 * Kein Fingerprinting, keine Hardware-Merkmale -- eine Zufalls-ID, die das
 * Gerät selbst erzeugt und behält. Wer den Browser-Speicher leert, gilt
 * danach als neues Gerät; das ist verkraftbar, weil die Liste ohnehin nur den
 * laufenden Betrieb abbildet.
 */

const STORAGE_KEY = 'prosit-device-id';

export function deviceId(): string {
	if (!browser) return '';
	try {
		const vorhanden = localStorage.getItem(STORAGE_KEY);
		if (vorhanden) return vorhanden;
		const neu = newId();
		localStorage.setItem(STORAGE_KEY, neu);
		return neu;
	} catch {
		// Privater Modus/gesperrter Speicher: dann eben ohne feste Kennung --
		// das Gerät taucht in der Übersicht auf, solange es verbunden ist.
		return '';
	}
}

/** Menschlicher Name des Geräts, falls jemand einen vergeben hat (Verwaltung). */
const NAME_KEY = 'prosit-device-name';

export function deviceName(): string | null {
	if (!browser) return null;
	try {
		return localStorage.getItem(NAME_KEY);
	} catch {
		return null;
	}
}

export function setDeviceName(name: string): void {
	if (!browser) return;
	try {
		if (name.trim()) localStorage.setItem(NAME_KEY, name.trim());
		else localStorage.removeItem(NAME_KEY);
	} catch {
		// Nicht schlimm -- der Name ist Komfort, keine Betriebsgrundlage.
	}
}
