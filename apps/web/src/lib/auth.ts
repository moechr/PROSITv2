import { apiBase } from './api';
import { session } from './session.svelte';
import type { Sprache } from './i18n/sprache';

/**
 * Client-Seite der echten Anmeldung (Trial-Branch "experiment/token-auth",
 * hands-on gewünscht 2026-08-18 -- siehe Auth-Plan-Artefakt "Auth ohne
 * Netzzwang"). Ersetzt an der Login-Seite das bisherige reine
 * Client-Auswählen durch einen echten `POST /login`.
 */

export class PinRequiredError extends Error {
	constructor() {
		super('Für diese Person ist ein PIN hinterlegt.');
	}
}

export class InvalidPinError extends Error {
	constructor() {
		super('PIN stimmt nicht.');
	}
}

export class OfflineLoginError extends Error {
	constructor() {
		super('Ohne Verbindung und ohne zuvor auf diesem Gerät gespeicherte Anmeldung -- einmalig Netz nötig.');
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
		res = await fetch(`${apiBase}/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ staffId, pin })
		});
	} catch {
		throw new OfflineLoginError();
	}

	if (res.status === 401) {
		const body = await res.json().catch(() => null);
		if (body?.error === 'pin_required') throw new PinRequiredError();
		throw new Error(body?.message ?? 'Anmeldung fehlgeschlagen.');
	}
	if (res.status === 403) throw new InvalidPinError();
	if (!res.ok) throw new Error(`Anmeldung fehlgeschlagen (${res.status}).`);

	return res.json();
}

/** `Authorization`-Header für einen manuellen `fetch()`-Aufruf -- leeres Objekt ohne Token, damit ein Spread (`{...authHeaders()}`) immer sicher ist. */
export function authHeaders(): Record<string, string> {
	return session.token ? { Authorization: `Bearer ${session.token}` } : {};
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
	await fetch(`${apiBase}/staff/me/preferences`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json', ...authHeaders() },
		body: JSON.stringify(werte)
	});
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
