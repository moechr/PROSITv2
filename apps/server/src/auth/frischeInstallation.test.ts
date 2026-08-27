import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Die Erstinstallations-Ausnahme (Ebene 11).
 *
 * Ohne sie ist ein frisch aufgesetzter Server nicht in Gang zu bringen:
 * kein Personal -> keine Anmeldung -> kein Token -> `POST /import` wird
 * abgewiesen -- und genau der Import würde das Personal anlegen.
 *
 * Der heikle Teil ist nicht, dass die Ausnahme greift, sondern dass sie sich
 * **wieder schliesst**. Genau das wird hier geprüft.
 */
const abfragen: { rows: unknown[] }[] = [];
let anzahlAbfragen = 0;

vi.mock('../db.js', () => ({
	getPool: () => ({
		query: async () => {
			anzahlAbfragen += 1;
			return abfragen.shift() ?? { rows: [] };
		}
	})
}));

const { frischeInstallation, resetPersonalMerker } = await import('./requireAuth.js');

describe('Erstinstallation', () => {
	beforeEach(() => {
		abfragen.length = 0;
		anzahlAbfragen = 0;
		resetPersonalMerker();
	});

	it('erkennt ein System ohne jedes Personal', async () => {
		abfragen.push({ rows: [] });
		expect(await frischeInstallation()).toBe(true);
	});

	it('schliesst sich, sobald Personal existiert -- und bleibt danach zu', async () => {
		abfragen.push({ rows: [{ '?column?': 1 }] });
		expect(await frischeInstallation()).toBe(false);

		// Der eigentliche Punkt: Auch wenn die Tabelle später wieder leer
		// aussähe (Testdaten gelöscht, Event gewechselt), darf die Sperre
		// nicht ein zweites Mal aufgehen. Sonst liesse sich ein laufendes
		// System durch Löschen des Personals aufsperren.
		abfragen.push({ rows: [] });
		expect(await frischeInstallation()).toBe(false);
	});

	it('fragt die Datenbank nicht mehr, sobald die Frage beantwortet ist', async () => {
		abfragen.push({ rows: [{ '?column?': 1 }] });
		await frischeInstallation();
		const nachDerAntwort = anzahlAbfragen;

		await frischeInstallation();
		await frischeInstallation();
		// Sonst hinge an JEDER Anfrage des laufenden Betriebs eine zusätzliche
		// Abfrage -- für eine Frage, die sich nie wieder ändert.
		expect(anzahlAbfragen).toBe(nachDerAntwort);
	});
});
