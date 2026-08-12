import { describe, expect, it } from 'vitest';
import { erklaerungFuer } from './offlineErklaerung';

/**
 * Die Erklärung ist der ganze Zweck (hands-on gewünscht, 2026-08-13) --
 * geprüft wird deshalb nicht die Formulierung, sondern dass jede Ansicht
 * wirklich etwas Eigenes und Vollständiges sagt.
 */
describe('Offline-Erklärung je Ansicht', () => {
	const pfade = ['/tables', '/tables/abc-123', '/station/xyz', '/kasse', '/verwaltung/auswertung', '/my-orders'];

	it('sagt in jeder Ansicht etwas, und zwar in ganzen Sätzen', () => {
		for (const pfad of pfade) {
			const e = erklaerungFuer(pfad);
			expect(e.kurz, pfad).toMatch(/\S/);
			expect(e.kurz.length, `${pfad}: Kurzfassung zu lang für eine Kopfzeile`).toBeLessThanOrEqual(60);
			// Was veraltet sein kann, ist die Kerninformation -- ohne sie glaubt
			// man den angezeigten Zahlen weiter blind.
			expect(e.evtlVeraltet.length, `${pfad}: sagt nicht, was veraltet sein kann`).toBeGreaterThan(0);
			for (const satz of [...e.laeuftWeiter, ...e.evtlVeraltet, ...e.brauchtVerbindung]) {
				expect(satz, pfad).toMatch(/[.!]$/);
			}
		}
	});

	it('nennt in der Bedienung zuerst, dass Bestellen weiterläuft', () => {
		// Die wichtigste Botschaft überhaupt: ohne Netz weiterarbeiten ist der
		// vorgesehene Normalfall (Ebene 1), keine Notlage.
		for (const pfad of ['/tables', '/tables/abc-123']) {
			expect(erklaerungFuer(pfad).laeuftWeiter[0]).toMatch(/Bestellen/);
		}
	});

	it('warnt an der Kasse davor, ohne Verbindung Ware herauszugeben', () => {
		const e = erklaerungFuer('/kasse');
		expect(e.brauchtVerbindung.join(' ')).toMatch(/Bon/);
	});

	it('sagt an der Ausgabestelle, dass Fertigmelden gerade nicht durchgeht', () => {
		const e = erklaerungFuer('/station/xyz');
		expect(e.brauchtVerbindung.join(' ')).toMatch(/[Ff]ertig/);
		expect(e.evtlVeraltet.join(' ')).toMatch(/[Nn]eue Bestellungen/);
	});

	it('warnt in der Verwaltung davor, dass Speichern verloren geht', () => {
		expect(erklaerungFuer('/verwaltung/event').brauchtVerbindung.join(' ')).toMatch(/[Ss]peichern/);
	});

	it('unterscheidet die Ansichten wirklich, statt überall dasselbe zu sagen', () => {
		const kurzfassungen = pfade.map((p) => erklaerungFuer(p).kurz);
		// Tischliste und Tischseite dürfen sich gleichen -- der Rest nicht.
		expect(new Set(kurzfassungen).size).toBeGreaterThanOrEqual(pfade.length - 1);
	});
});
