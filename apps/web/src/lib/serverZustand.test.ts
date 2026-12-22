import { describe, expect, it } from 'vitest';
import { gesamtStufe, punkteAus, type ServerZustand } from './serverZustand';

const JETZT = Date.parse('2026-12-19T18:00:00Z');

function zustand(aenderung: Partial<ServerZustand> = {}): ServerZustand {
	return {
		knoten: 'prosit-b',
		gitSha: 'abc1234',
		jetzt: JETZT,
		gestartetAm: JETZT - 24 * 3600_000,
		ha: { lage: 'ok', standbys: 1, synchron: 1 },
		platte: { belegtProzent: 42, freiBytes: 68 * 1024 ** 3 },
		dbBytes: 50 * 1024 ** 2,
		sicherung: { eingeschaltet: true, intervallMinuten: 60, letzteAm: JETZT - 20 * 60_000, fehlerAm: null, fehler: null },
		geraete: { online: 9, fehlend: [] },
		zertifikat: { gueltigBis: '2027-03-12T00:00:00Z', restTage: 83 },
		...aenderung
	};
}

function stufeVon(z: ServerZustand, bereich: string) {
	return punkteAus(z).find((p) => p.bereich === bereich)?.stufe;
}

describe('Server-Ampel', () => {
	it('alles in Ordnung ist grün', () => {
		expect(gesamtStufe(punkteAus(zustand()))).toBe('ok');
	});

	it('Ausfallsicherheit: nicht synchron gelb, ohne Reserve und schreibgeschützt rot, Einzelserver grün', () => {
		expect(stufeVon(zustand({ ha: { lage: 'ok', standbys: 1, synchron: 0 } }), 'ha')).toBe('warn');
		expect(stufeVon(zustand({ ha: { lage: 'ohne_reserve', standbys: 0, synchron: 0 } }), 'ha')).toBe('crit');
		expect(stufeVon(zustand({ ha: { lage: 'schreibgeschuetzt', standbys: 0, synchron: 0 } }), 'ha')).toBe('crit');
		expect(stufeVon(zustand({ ha: { lage: 'einzelbetrieb', standbys: 0, synchron: 0 } }), 'ha')).toBe('ok');
	});

	it('Platte: ab 85 % gelb, ab 95 % rot', () => {
		expect(stufeVon(zustand({ platte: { belegtProzent: 84, freiBytes: 1 } }), 'platte')).toBe('ok');
		expect(stufeVon(zustand({ platte: { belegtProzent: 85, freiBytes: 1 } }), 'platte')).toBe('warn');
		expect(stufeVon(zustand({ platte: { belegtProzent: 95, freiBytes: 1 } }), 'platte')).toBe('crit');
	});

	it('Sicherung: Fehler nach dem letzten Erfolg rot, zu alt gelb, frisch gestartet noch grün', () => {
		const s = zustand().sicherung;
		expect(stufeVon(zustand({ sicherung: { ...s, fehlerAm: JETZT - 60_000, fehler: 'pg_dump' } }), 'sicherung')).toBe('crit');
		expect(stufeVon(zustand({ sicherung: { ...s, letzteAm: JETZT - 3 * 3600_000 } }), 'sicherung')).toBe('warn');
		expect(stufeVon(zustand({ gestartetAm: JETZT - 10 * 60_000, sicherung: { ...s, letzteAm: null } }), 'sicherung')).toBe('ok');
		expect(stufeVon(zustand({ sicherung: { ...s, letzteAm: null } }), 'sicherung')).toBe('warn');
		expect(stufeVon(zustand({ sicherung: { ...s, eingeschaltet: false } }), 'sicherung')).toBe('warn');
	});

	it('fehlende zugeordnete Geräte machen gelb und werden genannt', () => {
		const punkte = punkteAus(zustand({ geraete: { online: 8, fehlend: ['Grill'] } }));
		const g = punkte.find((p) => p.bereich === 'geraete')!;
		expect(g.stufe).toBe('warn');
		expect(g.werte.namen).toBe('Grill');
		expect(gesamtStufe(punkte)).toBe('warn');
	});

	it('Zertifikat: unter 14 Tagen gelb, abgelaufen rot, unbekannt kein Punkt', () => {
		expect(stufeVon(zustand({ zertifikat: { gueltigBis: '', restTage: 10 } }), 'zertifikat')).toBe('warn');
		expect(stufeVon(zustand({ zertifikat: { gueltigBis: '', restTage: 0 } }), 'zertifikat')).toBe('crit');
		expect(stufeVon(zustand({ zertifikat: null }), 'zertifikat')).toBeUndefined();
	});

	it('die schlechteste Stufe gewinnt', () => {
		const z = zustand({ geraete: { online: 8, fehlend: ['Grill'] }, platte: { belegtProzent: 97, freiBytes: 1 } });
		expect(gesamtStufe(punkteAus(z))).toBe('crit');
	});
});
