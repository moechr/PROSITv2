import { browser } from '$app/environment';
import { apiBase } from './api';
import { fetchWithTimeout } from './fetchWithTimeout';
import { instanz } from './instanz.svelte';

/**
 * Fragt den Server, ob der Verbund gerade noch eine Reserve hat (Ebene 10,
 * siehe docs/architecture.md und apps/server/src/haStatus.ts).
 *
 * **Warum das im Gerät sichtbar sein muss** (echter Vorfall, 2026-09-05):
 * Nach einem Failover lief alles normal weiter -- bestellen, kassieren,
 * drucken. Dass die Reserve weg war und der Verbund ohne Netz lief, stand
 * nirgends; auffallen konnte es nur jemandem, der von sich aus auf der
 * Kommandozeile nachsah. Am selben Abend liefen aus demselben Grund
 * stundenlang zwei Server gleichzeitig als Primary, ohne dass irgendeine
 * Oberfläche das erwähnt hätte.
 *
 * Bewusst eine eigene, langsame Abfrage statt eines SSE-Ereignisses: Der
 * Zustand ändert sich höchstens ein-, zweimal pro Fest, und die Auskunft
 * muss auch dann noch kommen, wenn die SSE-Verbindung gerade klemmt -- also
 * genau in der Lage, in der sie am meisten zählt.
 */
export type HaLage = 'einzelbetrieb' | 'ok' | 'ohne_reserve' | 'schreibgeschuetzt' | 'unbekannt';

/** Ruhiger Takt: Es geht um einen Zustand, der Stunden anhält. */
const ABFRAGE_MS = 30_000;

class HaStatus {
	/**
	 * Startwert 'einzelbetrieb' = kein Hinweis. Bewusst so: Bis die erste
	 * Antwort da ist, soll auf keinem Gerät kurz ein Alarm aufblitzen, den
	 * es gar nicht gibt.
	 */
	lage = $state<HaLage>('einzelbetrieb');

	/**
	 * Ablauf des TLS-Zertifikats (apps/server/src/zertifikat.ts) -- reist mit
	 * derselben Abfrage mit, statt eine eigene zu bekommen. `null` heißt
	 * "unbekannt" (keine Prüfadresse konfiguriert, Handshake gescheitert,
	 * älterer Server) und löst bewusst keine Warnung aus.
	 */
	zertifikat = $state<{ gueltigBis: string; restTage: number } | null>(null);

	init() {
		if (!browser) return;
		void this.abfragen();
		setInterval(() => void this.abfragen(), ABFRAGE_MS);
	}

	private async abfragen() {
		try {
			const res = await fetchWithTimeout(`${apiBase}/health`, {}, 5000);
			if (!res.ok) return;
			const daten = (await res.json()) as {
				lage?: HaLage;
				zertifikat?: { gueltigBis: string; restTage: number } | null;
				instanz?: string | null;
			};
			// Ältere Server kennen `lage` noch nicht -- dann lieber gar kein
			// Hinweis als ein falscher.
			this.lage = daten.lage ?? 'einzelbetrieb';
			this.zertifikat = daten.zertifikat ?? null;
			// Übung/Demo/Entwicklung -- reist mit derselben Abfrage mit, siehe instanz.svelte.ts.
			instanz.setzen(daten.instanz);
		} catch {
			// Server gerade nicht erreichbar: den letzten bekannten Stand
			// behalten. Ein Verbindungsverlust ist bereits Sache des
			// ConnectionBanner -- hier daraus eine zweite, andersfarbige
			// Warnung zu machen, würde nur beide entwerten.
		}
	}
}

export const haStatus = new HaStatus();
