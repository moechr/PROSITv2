/**
 * Browser-eigene fetch()-Netzwerkfehler haben uneinheitliche, technische
 * Texte (Safari: "Load failed", Chrome: "Failed to fetch", Firefox:
 * "NetworkError when attempting to fetch resource") — laut Fetch-Spec immer
 * ein TypeError. Eigene, bewusst gesetzte Fehler (z. B. "Status konnte
 * nicht gesetzt werden (500)") sind dagegen ein normaler Error und bleiben
 * unverändert, die sind schon verständlich.
 */
export function friendlyError(err: unknown, fallback = 'Unbekannter Fehler'): string {
	if (err instanceof TypeError) {
		return 'Keine Verbindung zum Server.';
	}
	if (err instanceof Error) {
		return err.message;
	}
	return fallback;
}
