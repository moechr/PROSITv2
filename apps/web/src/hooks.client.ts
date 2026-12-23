import type { HandleClientError } from '@sveltejs/kit';
import { telemetrie } from '$lib/telemetrie';

/**
 * Fehler beim Laden oder Zeichnen einer Seite fängt SvelteKit selbst ab, am
 * `error`-Ereignis des Fensters kommen sie nie an. Ohne Rückgabewert bleibt
 * die Meldung der Fehlerseite (+error.svelte) wie bisher.
 */
export const handleError: HandleClientError = ({ error, status }) => {
	console.error(error);
	if (status !== 404) telemetrie.fehler(error);
};
