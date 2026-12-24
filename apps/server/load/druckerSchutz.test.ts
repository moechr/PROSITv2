import { describe, expect, it } from 'vitest';
import { echteDruckerAbklemmen, echteDruckerUebrig, zuordnungWiederherstellen, type AlteZuordnung, type Api } from './druckerSchutz.js';

/**
 * Befund 2026-12-19: Lasttest mit `--drucker aus`, und trotzdem kamen Test-Bons
 * aus den echten Druckern der Ausgabestellen. Geprüft gegen einen erfundenen
 * Server, der nur die vier beteiligten Routen kennt.
 */
function fakeServer() {
	const stationen = [
		{ id: 's1', name: 'Küche', printInstanceId: 'echt-kueche' as string | null },
		{ id: 's2', name: 'Theke', printInstanceId: 'echt-theke' as string | null },
		{ id: 's3', name: 'Kaffee', printInstanceId: null as string | null }
	];
	let event: Record<string, unknown> = { id: 'e', name: 'Fest', posKasseReceiptMode: 'einzelbon', posKassePrintInstanceId: 'echt-kasse', allowOversell: false };
	const aufrufe: string[] = [];
	const api: Api = async <T,>(methode: string, pfad: string, body?: unknown) => {
		aufrufe.push(`${methode} ${pfad}`);
		if (methode === 'GET' && pfad === '/stations') return { status: 200, daten: { stations: structuredClone(stationen) } as T };
		const zuordnung = /^\/stations\/([^/]+)\/print-instance$/.exec(pfad);
		if (methode === 'PATCH' && zuordnung) {
			const s = stationen.find((x) => x.id === zuordnung[1]);
			if (!s) return { status: 404, daten: {} as T };
			s.printInstanceId = (body as { printInstanceId: string | null }).printInstanceId;
			return { status: 200, daten: {} as T };
		}
		if (methode === 'GET' && pfad === '/event') return { status: 200, daten: structuredClone(event) as T };
		if (methode === 'PATCH' && pfad === '/event') {
			event = { ...(body as Record<string, unknown>) };
			return { status: 200, daten: {} as T };
		}
		return { status: 404, daten: {} as T };
	};
	return { api, stationen, event: () => event, aufrufe };
}

const leer = (): AlteZuordnung => ({ stationen: new Map(), kasse: undefined });

describe('Lasttest hält echte Drucker heraus', () => {
	it('klemmt jede echte Zuordnung ab, auch den POS-Kassendrucker, und lässt die übrigen Event-Einstellungen stehen', async () => {
		const s = fakeServer();
		const alt = leer();
		const notizen: string[] = [];
		await echteDruckerAbklemmen(s.api, alt, (t) => notizen.push(t));

		expect(s.stationen.map((x) => x.printInstanceId)).toEqual([null, null, null]);
		expect(s.event()).toMatchObject({ posKassePrintInstanceId: null, posKasseReceiptMode: 'einzelbon', allowOversell: false, name: 'Fest' });
		expect([...alt.stationen]).toEqual([
			['s1', 'echt-kueche'],
			['s2', 'echt-theke']
		]);
		expect(alt.kasse).toBe('echt-kasse');
		expect(notizen.join()).toContain('Küche, Theke, POS-Kasse');
		expect(await echteDruckerUebrig(s.api, new Set())).toEqual([]);
	});

	it('erkennt, wenn neben den virtuellen Druckern noch ein echter hängt', async () => {
		const s = fakeServer();
		await echteDruckerAbklemmen(s.api, leer(), () => {});
		s.stationen[0].printInstanceId = 'virtuell-1';
		s.stationen[1].printInstanceId = 'echt-theke';
		expect(await echteDruckerUebrig(s.api, new Set(['virtuell-1']))).toEqual(['Theke']);
	});

	it('stellt am Ende den Stand von vorher wieder her', async () => {
		const s = fakeServer();
		const alt = leer();
		await echteDruckerAbklemmen(s.api, alt, () => {});
		// Während des Laufs bekam die Kaffee-Station einen virtuellen Drucker.
		s.stationen[2].printInstanceId = 'virtuell-1';
		alt.stationen.set('s3', null);

		expect(await zuordnungWiederherstellen(s.api, alt)).toEqual([]);
		expect(s.stationen.map((x) => x.printInstanceId)).toEqual(['echt-kueche', 'echt-theke', null]);
		expect(s.event().posKassePrintInstanceId).toBe('echt-kasse');
	});

	it('fasst den Kassendrucker nicht an, wenn es keinen gab', async () => {
		const s = fakeServer();
		s.event().posKassePrintInstanceId = null;
		const alt = leer();
		await echteDruckerAbklemmen(s.api, alt, () => {});
		expect(alt.kasse).toBeUndefined();
		await zuordnungWiederherstellen(s.api, alt);
		expect(s.aufrufe.filter((a) => a === 'PATCH /event')).toEqual([]);
	});

	it('meldet, was sich nicht zurückstellen ließ, und macht mit dem Rest weiter', async () => {
		const s = fakeServer();
		const alt: AlteZuordnung = { stationen: new Map([['weg', 'echt-x'], ['s1', 'echt-kueche']]), kasse: undefined };
		s.stationen[0].printInstanceId = null;
		expect(await zuordnungWiederherstellen(s.api, alt)).toEqual(['Ausgabestelle weg']);
		expect(s.stationen[0].printInstanceId).toBe('echt-kueche');
	});
});
