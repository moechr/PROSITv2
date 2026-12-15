import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceId, seedDeviceId } from './deviceId';

const KEY = 'prosit-device-id';
const ZUFALL = '3f0c2a5e-8b1d-4c7a-9e2f-1a2b3c4d5e6f';

function adresse(suche: string) {
	window.history.replaceState(null, '', `/${suche}`);
}

describe('deviceId', () => {
	beforeEach(() => localStorage.clear());
	afterEach(() => adresse(''));

	it('erzeugt ohne Kiosk-Adresse eine Zufallskennung und behält sie', () => {
		const erste = deviceId();
		expect(erste).toMatch(/^[0-9a-f-]{36}$/);
		expect(deviceId()).toBe(erste);
	});

	it('nimmt beim ersten Aufruf den Hostnamen aus ?geraet=', () => {
		adresse('?geraet=prosit-b');
		expect(deviceId()).toBe('prosit-b');
		adresse('');
		expect(deviceId()).toBe('prosit-b');
	});

	it('ersetzt eine schon erzeugte Zufallskennung durch den Hostnamen', () => {
		localStorage.setItem(KEY, ZUFALL);
		adresse('?geraet=prosit-b');
		expect(deviceId()).toBe('prosit-b');
	});

	it('überschreibt einen gesetzten Hostnamen nicht', () => {
		localStorage.setItem(KEY, 'prosit-b');
		adresse('?geraet=prosit-c');
		expect(deviceId()).toBe('prosit-b');
		seedDeviceId('prosit-c');
		expect(localStorage.getItem(KEY)).toBe('prosit-b');
	});

	it('ignoriert einen ungültigen Hostnamen in der Adresse', () => {
		adresse('?geraet=Nicht%20gueltig');
		expect(deviceId()).not.toBe('Nicht gueltig');
	});

	it('seedDeviceId ersetzt eine Zufallskennung', () => {
		localStorage.setItem(KEY, ZUFALL);
		seedDeviceId('prosit-b');
		expect(localStorage.getItem(KEY)).toBe('prosit-b');
	});
});
