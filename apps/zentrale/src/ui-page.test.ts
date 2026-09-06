import { describe, expect, it } from 'vitest';
import { PAGE_HTML } from './ui-page.js';

/**
 * Die Seite der Zentrale ist ein handgeschriebener String (siehe ui-page.ts) --
 * kein Build-Schritt prüft sie, kein Typsystem fasst sie an. Ein Tippfehler im
 * eingebetteten Skript fällt deshalb nirgends auf.
 *
 * **Und er fällt besonders unangenehm aus** (echter Vorfall, 2026-09-06): Ein
 * zerrissener String-Literal im JavaScript legt nicht etwa eine Schaltfläche
 * lahm, sondern das GESAMTE Skript der Seite -- der Browser bricht beim Parsen
 * ab, bevor eine einzige Zeile läuft. Sichtbar war davon nichts als zwei
 * Bereiche, die für immer "Wird geladen…" anzeigten. Keine Fehlermeldung, kein
 * roter Kasten, nichts, was auf die Ursache gezeigt hätte.
 */
describe('PAGE_HTML', () => {
	const script = /<script>([\s\S]*?)<\/script>/.exec(PAGE_HTML)?.[1];

	it('enthält überhaupt ein Skript', () => {
		expect(script, 'ohne <script> wäre die Seite eine tote Hülle').toBeTruthy();
	});

	it('ist syntaktisch gültiges JavaScript', () => {
		// `new Function` parst, führt aber NICHT aus -- genau das ist hier
		// gewollt: Wir prüfen die Syntax, ohne einen Browser oder ein DOM zu
		// brauchen.
		expect(() => new Function(script as string)).not.toThrow();
	});

	it('bindet die Zustandsanzeige und den Split-Brain-Alarm ein', () => {
		// Die beiden Dinge, wegen derer die Übersicht überhaupt existiert:
		// Ohne sie sah ein Split-Brain hier aus wie Normalbetrieb.
		expect(script).toContain('function rollenMarke');
		expect(script).toContain('function splitBrainWarnung');
		expect(script).toContain("lage === 'schreibgeschuetzt'");
	});
});
