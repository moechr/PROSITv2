import { beforeEach, describe, expect, it } from 'vitest';
import { cacheStaff, loadCachedStaff } from './staffCache';
import type { AdminStaff } from './admin/api';

const MANUEL: AdminStaff = { id: 'a', name: 'Christoph', role: 'kellner', allowedViews: ['bedienung'], pinSet: false };
const HEINO: AdminStaff = { id: 'b', name: 'Heino', role: 'station', allowedViews: ['bedienung'], pinSet: true };

describe('Personal-Zwischenspeicher', () => {
	beforeEach(() => localStorage.clear());

	it('gibt ohne gespeicherte Liste eine leere zurück, statt zu werfen', () => {
		expect(loadCachedStaff()).toEqual([]);
	});

	it('behält Namen und Rolle über einen Neustart hinweg', () => {
		cacheStaff([MANUEL, HEINO]);
		const gelesen = loadCachedStaff();
		expect(gelesen.map((p) => p.name)).toEqual(['Christoph', 'Heino']);
		expect(gelesen[1].role).toBe('station');
	});

	it('speichert die Rechte mit, den PIN nicht', () => {
		// Die Liste liegt unverschlüsselt im Gerät -- der PIN selbst verlässt
		// den Server ohnehin nie (Migration 0031). Die erlaubten Ansichten
		// müssen dagegen mit: Nach einem Kaltstart ohne Netz entscheidet die
		// Anmeldung daran, was sie überhaupt anbietet.
		cacheStaff([HEINO]);
		const roh = localStorage.getItem('prosit-staff-cache') ?? '';
		expect(roh).not.toContain('1234');
		expect(loadCachedStaff()[0].allowedViews).toEqual(['bedienung']);
		expect(loadCachedStaff()[0].pinSet).toBe(true);
	});

	it('überlebt einen kaputten Eintrag, statt den Start zu verhindern', () => {
		// Genau hier darf nichts werfen: der Anmeldebildschirm ist das Erste,
		// was ein Gerät nach einem Neustart zeigt.
		localStorage.setItem('prosit-staff-cache', '{kein json');
		expect(loadCachedStaff()).toEqual([]);
		localStorage.setItem('prosit-staff-cache', '{"nicht":"eine Liste"}');
		expect(loadCachedStaff()).toEqual([]);
	});

	it('wirft unbrauchbare Einträge einer sonst gültigen Liste weg', () => {
		localStorage.setItem('prosit-staff-cache', JSON.stringify([MANUEL, null, { name: 'ohne id' }]));
		expect(loadCachedStaff().map((p) => p.name)).toEqual(['Christoph']);
	});

	it('wirft einen Eintrag von VOR Migration 0031 ohne `allowedViews` weg, statt die Anmeldung abstürzen zu lassen', () => {
		// Real aufgetreten (2026-08-16): ein Gerät hatte noch einen Cache-Stand
		// von vor der Zugriffsverwaltung. `+page.svelte` griff beim Kaltstart
		// direkt auf `.allowedViews.includes(...)` zu -- ohne dieses Feld ein
		// TypeError, noch bevor die frische Liste vom Server nachgeladen war.
		const { allowedViews, ...ohneRechte } = MANUEL;
		localStorage.setItem('prosit-staff-cache', JSON.stringify([ohneRechte, HEINO]));
		expect(loadCachedStaff().map((p) => p.name)).toEqual(['Heino']);
	});
});
