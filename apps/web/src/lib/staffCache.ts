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
 * Bewusst nur Name/Rolle/ID, keine PIN: die Liste liegt unverschlüsselt im
 * Gerät, und ein Login ist hier ohnehin nur die Frage "welches Personal bin
 * ich" (siehe docs/architecture.md, "kein Kassen-Login").
 */

const CACHE_KEY = 'prosit-staff-cache';

export function loadCachedStaff(): AdminStaff[] {
	if (!browser) return [];
	try {
		const raw = localStorage.getItem(CACHE_KEY);
		if (!raw) return [];
		const gelesen = JSON.parse(raw) as AdminStaff[];
		// Kaputter/alter Eintrag darf den Start nicht verhindern.
		if (!Array.isArray(gelesen)) return [];
		return gelesen.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string');
	} catch {
		return [];
	}
}

export function cacheStaff(staff: AdminStaff[]): void {
	if (!browser) return;
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify(staff.map(({ id, name, role }) => ({ id, name, role }))));
	} catch {
		// Speicher voll/gesperrt -- kein Beinbruch, nur kein Fallback beim nächsten Kaltstart.
	}
}
