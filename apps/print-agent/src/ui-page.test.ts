import { describe, expect, it } from 'vitest';
import { PAGE_HTML } from './ui-page.js';

/**
 * Die Seite steckt als String.raw-Template im Quelltext -- ein Tippfehler
 * darin fällt beim Übersetzen NICHT auf, weil TypeScript den Inhalt eines
 * Templates nicht prüft. Real passiert (2026-08-10): ein "\n" im Quelltext
 * wurde zu einem echten Zeilenumbruch mitten in einem JS-String, das ganze
 * Seitenskript lief dadurch nicht mehr -- Banner und Zähler blieben stumm
 * leer, ohne jede Fehlermeldung im Serverlog.
 *
 * Deshalb hier eine reine Übersetzungsprüfung: `new Function` kompiliert den
 * Code, führt ihn aber nicht aus (kein DOM nötig).
 */
describe('Agent-Oberfläche', () => {
	function pageScript(): string {
		const match = /<script>([\s\S]*)<\/script>/.exec(PAGE_HTML);
		expect(match, 'Seite enthält einen <script>-Block').not.toBeNull();
		return match![1];
	}

	it('das Seitenskript ist syntaktisch gültig', () => {
		expect(() => new Function(pageScript())).not.toThrow();
	});

	it('enthält die Bausteine, auf die sich die Anzeige stützt', () => {
		// Grobe Absicherung gegen versehentliches Wegkürzen -- ohne diese IDs
		// zeigt die Oberfläche stillschweigend nichts an.
		for (const id of ['conn', 'connText', 'statusBox', 'logBody', 'btnRemap', 'btnReset', 'mapRows']) {
			expect(PAGE_HTML, `id="${id}" fehlt`).toContain(`id="${id}"`);
		}
	});

	it('behandelt alle drei Verbindungszustände', () => {
		for (const state of ['ok', 'unstable', 'down']) {
			expect(PAGE_HTML).toContain(state);
		}
	});
});
