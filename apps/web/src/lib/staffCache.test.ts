import { beforeEach, describe, expect, it } from 'vitest';
import { cacheStaff, loadCachedStaff } from './staffCache';
import type { AdminStaff } from './admin/api';

const MANUEL: AdminStaff = { id: 'a', name: 'Manuel', role: 'kellner', pin: null };
const HEINO: AdminStaff = { id: 'b', name: 'Heino', role: 'station', pin: '1234' };

describe('Personal-Zwischenspeicher', () => {
	beforeEach(() => localStorage.clear());

	it('gibt ohne gespeicherte Liste eine leere zurück, statt zu werfen', () => {
		expect(loadCachedStaff()).toEqual([]);
	});

	it('behält Namen und Rolle über einen Neustart hinweg', () => {
		cacheStaff([MANUEL, HEINO]);
		const gelesen = loadCachedStaff();
		expect(gelesen.map((p) => p.name)).toEqual(['Manuel', 'Heino']);
		expect(gelesen[1].role).toBe('station');
	});

	it('speichert die PIN nicht mit', () => {
		// Die Liste liegt unverschlüsselt im Gerät. Für die Frage "welches
		// Personal bin ich" braucht es die PIN nicht.
		cacheStaff([HEINO]);
		expect(localStorage.getItem('prosit-staff-cache')).not.toContain('1234');
		expect(loadCachedStaff()[0].pin).toBeUndefined();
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
		expect(loadCachedStaff().map((p) => p.name)).toEqual(['Manuel']);
	});
});
