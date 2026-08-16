import { browser } from '$app/environment';
import type { AdminStaff } from './admin/api';

/**
 * Lokale Kopie der Personalliste -- dasselbe Muster wie der Speisekarten-Cache
 * in `catalog.svelte.ts`, nur für den Anmeldebildschirm.
 *
 * Der Grund ist der Kaltstart ohne Netz (hands-on gemeldet, 2026-08-12: "die
 * personalübersicht lädt dauerhaft nach dem app killen und öffnen"). Wer im
 * Zelt die App wegwischt und neu öffnet, steht zuerst vor genau dieser Liste
 * -- und ohne sie kommt er nicht in die App zurück, obwohl die eigentliche
 * Arbeit (Outbox, Speisekarte) längst offlinefähig ist. Eine Namensliste ist
 * das Letzte, was dafür am Netz hängen darf.
 *
 * Gespeichert werden Name, Rolle, ID, die erlaubten Ansichten und die Frage,
 * OB ein PIN gesetzt ist -- der PIN selbst nie. Er verlässt den Server auch
 * gar nicht (Migration 0031); hier liegt nur, was die Anmeldung zum Anzeigen
 * braucht.
 *
 * Die Rechte gehören mit in den Speicher: Nach einem Kaltstart ohne Netz muss
 * die Anmeldung wissen, welche Ansichten sie überhaupt anbieten darf. Ohne
 * sie stünden alle offen -- ausgerechnet in der Lage, in der niemand
 * nachfragen kann.
 */

const CACHE_KEY = 'prosit-staff-cache';

export function loadCachedStaff(): AdminStaff[] {
	if (!browser) return [];
	try {
		const raw = localStorage.getItem(CACHE_KEY);
		if (!raw) return [];
		const gelesen = JSON.parse(raw) as AdminStaff[];
		// Kaputter/alter Eintrag darf den Start nicht verhindern -- das betrifft
		// auch einen Stand von VOR Migration 0031: der kannte `allowedViews`
		// noch nicht, ein solcher Eintrag läge sonst als scheinbar gültiger
		// Datensatz ohne dieses Feld im Speicher und ließe die Anmeldeseite beim
		// ersten Zugriff darauf abstürzen (real so aufgetreten, 2026-08-16).
		if (!Array.isArray(gelesen)) return [];
		return gelesen.filter(
			(p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.allowedViews)
		);
	} catch {
		return [];
	}
}

export function cacheStaff(staff: AdminStaff[]): void {
	if (!browser) return;
	try {
		localStorage.setItem(
			CACHE_KEY,
			JSON.stringify(staff.map(({ id, name, role, allowedViews, pinSet }) => ({ id, name, role, allowedViews, pinSet })))
		);
	} catch {
		// Speicher voll/gesperrt -- kein Beinbruch, nur kein Fallback beim nächsten Kaltstart.
	}
}
