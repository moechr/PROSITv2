import { beforeEach, describe, expect, it } from 'vitest';
import {
	FENSTER_MS,
	MAX_FEHLVERSUCHE,
	fehlversuchMerken,
	fehlversucheVergessen,
	gesperrtFuer,
	pinSperreLeeren
} from './pinSperre.js';

describe('pinSperre', () => {
	beforeEach(() => pinSperreLeeren());

	it('sperrt erst nach der erlaubten Zahl falscher Eingaben', () => {
		const t0 = 1_000_000;
		for (let i = 0; i < MAX_FEHLVERSUCHE - 1; i++) fehlversuchMerken('anna', t0 + i);
		expect(gesperrtFuer('anna', t0 + 10)).toBeNull();
		fehlversuchMerken('anna', t0 + 10);
		expect(gesperrtFuer('anna', t0 + 11)).toBe(5);
	});

	it('gibt nach Ablauf des Fensters wieder frei', () => {
		const t0 = 1_000_000;
		for (let i = 0; i < MAX_FEHLVERSUCHE; i++) fehlversuchMerken('anna', t0);
		expect(gesperrtFuer('anna', t0 + FENSTER_MS - 1)).toBe(1);
		expect(gesperrtFuer('anna', t0 + FENSTER_MS)).toBeNull();
	});

	it('zählt je Person -- eine gesperrte Person sperrt niemand anderen', () => {
		for (let i = 0; i < MAX_FEHLVERSUCHE; i++) fehlversuchMerken('anna', 0);
		expect(gesperrtFuer('anna', 1)).not.toBeNull();
		expect(gesperrtFuer('berta', 1)).toBeNull();
	});

	it('ein richtiger PIN setzt die Zählung zurück', () => {
		for (let i = 0; i < MAX_FEHLVERSUCHE - 1; i++) fehlversuchMerken('anna', 0);
		fehlversucheVergessen('anna');
		fehlversuchMerken('anna', 1);
		expect(gesperrtFuer('anna', 2)).toBeNull();
	});
});
