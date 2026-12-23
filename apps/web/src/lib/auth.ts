import { apiBase } from './api';
import { session } from './session.svelte';
import type { Sprache } from './i18n/sprache';
import { i18n, t } from './i18n/index.svelte';
import { gemessen } from './telemetrie';

/**
 * Client-Seite der echten Anmeldung (Trial-Branch "experiment/token-auth",
 * hands-on gewünscht 2026-08-18 -- siehe Auth-Plan-Artefakt "Auth ohne
 * Netzzwang"). Ersetzt an der Login-Seite das bisherige reine
 * Client-Auswählen durch einen echten `POST /login`.
 */

export class PinRequiredError extends Error {
	constructor() {
		super(t('anmeldung.pinNoetig'));
	}
}

export class InvalidPinError extends Error {
	constructor() {
		super(t('anmeldung.pinFalsch'));
	}
}

export class OfflineLoginError extends Error {
	constructor() {
		super(t('anmeldung.offlineOhneToken'));
	}
}

export interface LoginResult {
	token: string;
	staff: {
		id: string;
		name: string;
		role: 'kellner' | 'station' | 'admin';
		allowedViews: string[];
		// Persönliche Einstellungen (Ebene 11, siehe session.svelte.ts) --
		// NULL bei confirmBeforePayment/tableEntryMode heißt "kein
		// persönliches Übersteuern", es gilt catalog.eventSettings.
		fontScale: 'klein' | 'normal' | 'gross' | 'sehr-gross';
		confirmBeforePayment: boolean | null;
		tableEntryMode: 'liste' | 'nummer' | null;
		productPickerMode: 'kacheln' | 'suche' | null;
		keyboardLayout: 'alphabet' | 'qwertz';
		// Optional: Ein Server von vor Migration 0049 schickt das Feld nicht.
		language?: Sprache | null;
	};
}

export async function login(staffId: string, pin?: string): Promise<LoginResult> {
	let res: Response;
	try {
		const url = `${apiBase}/login`;
		res = await gemessen('POST', url, () =>
			fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'Accept-Language': i18n.sprache },
				body: JSON.stringify({ staffId, pin })
			})
		);
	} catch {
		throw new OfflineLoginError();
	}

	if (res.status === 401) {
		const body = await res.json().catch(() => null);
		if (body?.error === 'pin_required') throw new PinRequiredError();
		throw new Error(body?.message ?? t('anmeldung.fehlgeschlagenPunkt'));
	}
	// Zu viele falsche PINs (auth/pinSperre.ts am Server) -- dessen Text nennt
	// die Wartezeit, ein bloßes "fehlgeschlagen (429)" ließe raten.
	if (res.status === 429) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? t('anmeldung.fehlgeschlagenStatus', { status: res.status }));
	}
	if (res.status === 403) throw new InvalidPinError();
	if (!res.ok) throw new Error(t('anmeldung.fehlgeschlagenStatus', { status: res.status }));

	return res.json();
}

/**
 * Kopfzeilen für einen manuellen `fetch()`-Aufruf: `Authorization` (nur mit
 * Token, damit ein Spread `{...authHeaders()}` immer sicher ist) und die
 * Sprache der App. Die Sprache ausdrücklich statt der des Browsers: Wer auf
 * einem englischen Gerät die App auf Deutsch stellt, soll auch die
 * Fehlermeldungen des Servers auf Deutsch lesen (server: i18n/meldungen.ts).
 */
export function authHeaders(): Record<string, string> {
	return {
		'Accept-Language': i18n.sprache,
		...(session.token ? { Authorization: `Bearer ${session.token}` } : {})
	};
}

export interface StaffPreferences {
	fontScale: 'klein' | 'normal' | 'gross' | 'sehr-gross';
	confirmBeforePayment: boolean | null;
	tableEntryMode: 'liste' | 'nummer' | null;
	productPickerMode: 'kacheln' | 'suche' | null;
	keyboardLayout: 'alphabet' | 'qwertz';
	language: Sprache | null;
}

/**
 * Persönliche Einstellungen speichern (Ebene 11, PreferencesSheet.svelte).
 *
 * Bewusst ohne eigene Fehlerbehandlung/Retry: Die Oberfläche übernimmt den
 * gewählten Wert immer SOFORT lokal (siehe session.svelte.ts) -- dieser
 * Aufruf ist nur der Versuch, denselben Stand auch am Personal-Konto
 * nachzuziehen, damit er das nächste Mal an einem ANDEREN Gerät wieder da
 * ist. Schlägt er fehl (offline), bleibt es einfach bei der lokalen Kopie;
 * die nächste erfolgreiche Änderung oder der nächste Online-Login gleicht
 * ab. Kein Outbox-Eintrag dafür -- anders als eine Bestellung ist eine
 * verlorene Einstellungsänderung kein Vorfall, der jemanden um sein Geld
 * bringt.
 */
export async function saveStaffPreferences(werte: StaffPreferences): Promise<void> {
	const url = `${apiBase}/staff/me/preferences`;
	await gemessen('PATCH', url, () =>
		fetch(url, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json', ...authHeaders() },
			body: JSON.stringify(werte)
		})
	);
}

/**
 * Persistiert die aktuell gültigen Werte direkt aus `session` -- derselbe
 * Aufruf, den PreferencesSheet.svelte NACH jeder Änderung dort auslöst,
 * jetzt auch für den Produktauswahl-Umschalter im Kopf von
 * `tables/[id]/+page.svelte` und `kasse/+page.svelte` (Migration 0045,
 * hands-on gewünscht 2026-09-02) -- an drei Stellen sonst wortgleich
 * dupliziert.
 */
export function persistStaffPreferences(): void {
	saveStaffPreferences({
		fontScale: session.fontScale,
		confirmBeforePayment: session.confirmBeforePayment,
		tableEntryMode: session.tableEntryMode,
		productPickerMode: session.productPickerMode,
		keyboardLayout: session.keyboardLayout,
		language: session.language
	}).catch(() => {
		// Offline -- die lokale Wahl gilt trotzdem sofort, siehe Kommentar oben bei saveStaffPreferences().
	});
}
