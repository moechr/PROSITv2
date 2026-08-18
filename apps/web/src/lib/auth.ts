import { apiBase } from './api';
import { session } from './session.svelte';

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
	staff: { id: string; name: string; role: 'kellner' | 'station' | 'admin'; allowedViews: string[] };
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
