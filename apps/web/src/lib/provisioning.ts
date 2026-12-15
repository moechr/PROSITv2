import { apiBase } from './api';
import { fetchWithTimeout } from './fetchWithTimeout';

/**
 * Auto-Provisionierung, Client-Teil (Ebene 11).
 *
 * Der Server hat die Maschine schon eingerichtet (Skript aus
 * `apps/server/src/provisioning/setupScript.ts`); das Einzige, was dabei am
 * Gerät selbst nicht ging, ist der Browser-eigene Zustand -- die Session
 * eines SPA lebt im `localStorage`, nicht auf der Festplatte. Diese eine
 * Lücke schließt der Browser sich beim allerersten Start selbst, anhand
 * seines eigenen Hostnamens (`?geraet=<hostname>` in der Kiosk-Adresse).
 *
 * Bewusst nur EIN Versuch, nicht mehr: Ist das Aufbaufenster inzwischen zu
 * (der Normalfall an jedem Festtag danach), bleibt es bei der gewöhnlichen
 * Anmeldemaske -- kein Fehler, kein Hängenbleiben, nur ein Handgriff weniger
 * automatisch erledigt.
 */
export interface ProvisionAutoLogin {
	token: string;
	staffId: string;
	name: string;
	allowedViews: string[];
	pinSet: boolean;
	// Persönliche Einstellungen (Ebene 11, siehe session.svelte.ts) -- ein
	// Auto-Login meldet dieselbe Person genauso vollständig an wie ein
	// manueller Login.
	fontScale: 'klein' | 'normal' | 'gross' | 'sehr-gross';
	confirmBeforePayment: boolean | null;
	tableEntryMode: 'liste' | 'nummer' | null;
	productPickerMode: 'kacheln' | 'suche' | null;
	keyboardLayout: 'alphabet' | 'qwertz';
	// Optional: Ein Server von vor Migration 0049 schickt das Feld nicht.
	language?: 'de' | 'en' | null;
}

export interface ProvisionProfile {
	role: 'bedienung' | 'station' | 'kasse' | 'verwaltung';
	stationId: string | null;
	autoLogin: ProvisionAutoLogin | null;
}

/** Wie `fetchProvisionProfile`, mit der Auskunft, ob der Server geantwortet hat (siehe bisErreichbar.ts). */
export async function fetchProvisionProfileErgebnis(
	hostname: string
): Promise<{ erreichbar: boolean; wert: ProvisionProfile | null }> {
	if (!hostname) return { erreichbar: true, wert: null };
	try {
		const res = await fetchWithTimeout(`${apiBase}/provision/${encodeURIComponent(hostname)}`);
		if (!res.ok) return { erreichbar: res.status < 500, wert: null };
		return { erreichbar: true, wert: (await res.json()) as ProvisionProfile };
	} catch {
		// Kein Netz oder Server weg: dann eben die gewöhnliche Anmeldemaske.
		return { erreichbar: false, wert: null };
	}
}

export async function fetchProvisionProfile(hostname: string): Promise<ProvisionProfile | null> {
	return (await fetchProvisionProfileErgebnis(hostname)).wert;
}
