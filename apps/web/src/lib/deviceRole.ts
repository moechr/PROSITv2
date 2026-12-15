import { apiBase } from './api';
import { fetchWithTimeout } from './fetchWithTimeout';

/**
 * Was dieses Gerät sein soll (Ebene 11, Festprofil; Server: Migration 0039).
 *
 * Bis hierher steckte diese Angabe allein in der URL, also im Lesezeichen des
 * jeweiligen Displays: Beim Aufbau musste an jedem Gerät die Ausgabestelle neu
 * gewählt werden, und beim Umzug ans nächste Fest war sie weg. Jetzt hängt sie
 * am Server und zieht mit dem Festprofil mit.
 *
 * Bewusst NICHT im localStorage gespiegelt: Der Sinn der Sache ist, dass die
 * Verwaltung sie zentral setzt. Eine lokale Kopie würde beim nächsten
 * Ausrollen still danebenliegen. Ist der Server nicht erreichbar, bleibt die
 * Auswahl von Hand -- derselbe Weg wie bisher.
 */
export interface DeviceRole {
	role: 'bedienung' | 'station' | 'kasse' | 'verwaltung';
	stationId: string | null;
	name: string | null;
	/** Ansicht der Ausgabestelle beim Einschalten (Migration 0054). Fehlt/NULL = "beide". */
	stationAnsicht?: 'beide' | 'gesamt' | null;
}

/**
 * Wohin ein Gerät mit dieser Zuordnung beim Einschalten springt -- samt der
 * voreingestellten Ansicht (`?ansicht=`, siehe station/[id]/+page.svelte).
 * Ohne Voreinstellung bleibt die Adresse ohne Parameter, wie bisher.
 */
export function stationsPfad(stationId: string, ansicht: DeviceRole['stationAnsicht']): string {
	return ansicht ? `/station/${stationId}?ansicht=${ansicht}` : `/station/${stationId}`;
}

/**
 * Die Zuordnung samt der Auskunft, ob der Server überhaupt geantwortet hat --
 * "keine Zuordnung" und "Server nicht erreichbar" sehen sonst gleich aus
 * (beides `null`), verlangen aber Verschiedenes: das eine ist ein Ergebnis,
 * beim anderen lohnt eine Wiederholung (siehe bisErreichbar.ts).
 */
export async function fetchDeviceRoleErgebnis(deviceId: string): Promise<{ erreichbar: boolean; wert: DeviceRole | null }> {
	if (!deviceId) return { erreichbar: true, wert: null };
	try {
		const res = await fetchWithTimeout(`${apiBase}/devices/${encodeURIComponent(deviceId)}/role`);
		// Eine Fehlerantwort des Servers (5xx beim Hochfahren) gilt als nicht
		// erreichbar, eine klare 4xx nicht.
		if (!res.ok) return { erreichbar: res.status < 500, wert: null };
		return { erreichbar: true, wert: ((await res.json()) as { role: DeviceRole | null }).role };
	} catch {
		// Kein Netz beim Öffnen: Dann eben die Liste. Ein Fehler wäre hier
		// falsch -- die Zuordnung ist eine Abkürzung, kein Betriebsmittel.
		return { erreichbar: false, wert: null };
	}
}

export async function fetchDeviceRole(deviceId: string): Promise<DeviceRole | null> {
	return (await fetchDeviceRoleErgebnis(deviceId)).wert;
}
