import { beforeEach, describe, expect, it } from 'vitest';
import { NoteMemory, MAX_OTHER_ENTRIES, MAX_PRODUCT_ENTRIES } from './noteMemory.svelte';

describe('NoteMemory', () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it('ist anfangs leer', () => {
		expect(new NoteMemory().recentFor('produkt-a')).toEqual([]);
		expect(new NoteMemory().recentFor(null)).toEqual([]);
	});

	it('merkt sich einen Sonderwunsch für sein Produkt nach remember()', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln', 'produkt-a');
		expect(memory.recentFor('produkt-a')).toEqual(['ohne Zwiebeln']);
	});

	it('ignoriert leere/reine Leerzeichen-Eingaben', () => {
		const memory = new NoteMemory();
		memory.remember('   ', 'produkt-a');
		expect(memory.recentFor('produkt-a')).toEqual([]);
	});

	it('trimmt Whitespace vor dem Speichern', () => {
		const memory = new NoteMemory();
		memory.remember('  extra scharf  ', 'produkt-a');
		expect(memory.recentFor('produkt-a')).toEqual(['extra scharf']);
	});

	it('neueste zuerst, ein erneut verwendeter Eintrag desselben Produkts wandert wieder nach vorn statt sich zu duplizieren', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln', 'produkt-a');
		memory.remember('extra scharf', 'produkt-a');
		memory.remember('ohne Zwiebeln', 'produkt-a');
		expect(memory.recentFor('produkt-a')).toEqual(['ohne Zwiebeln', 'extra scharf']);
	});

	it(`liefert für ein Produkt höchstens ${MAX_PRODUCT_ENTRIES} produktspezifische Vorschläge, der älteste fällt raus`, () => {
		const memory = new NoteMemory();
		for (const note of ['a', 'b', 'c', 'd', 'e']) memory.remember(note, 'produkt-a');
		const own = memory.recentFor('produkt-a');
		expect(own).toHaveLength(MAX_PRODUCT_ENTRIES);
		expect(own).toEqual(['e', 'd', 'c']);
	});

	it('zeigt einen Eintrag eines anderen Produkts nicht produktspezifisch, sondern als allgemeinen ("aus letzten Artikeln") Vorschlag', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln', 'produkt-a');
		// Genau der gewünschte Fall: kein eigener Eintrag für produkt-b, aber
		// der aus produkt-a rutscht als "aus letzten Artikeln" nach.
		expect(memory.recentFor('produkt-b')).toEqual(['ohne Zwiebeln']);
	});

	it(`hängt nach den produktspezifischen bis zu ${MAX_OTHER_ENTRIES} allgemeine Vorschläge aus anderen Produkten an`, () => {
		const memory = new NoteMemory();
		memory.remember('für a', 'produkt-a');
		memory.remember('von b1', 'produkt-b');
		memory.remember('von c1', 'produkt-c');
		memory.remember('von d1', 'produkt-d');
		memory.remember('von e1', 'produkt-e');

		const result = memory.recentFor('produkt-a');
		expect(result[0]).toBe('für a');
		expect(result).toHaveLength(1 + MAX_OTHER_ENTRIES);
		expect(result.slice(1)).toEqual(['von e1', 'von d1', 'von c1']);
	});

	it('zeigt denselben Text nicht doppelt, wenn er sowohl produktspezifisch als auch bei einem anderen Produkt vorkäme', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln', 'produkt-b');
		memory.remember('ohne Zwiebeln', 'produkt-a');
		const result = memory.recentFor('produkt-a');
		expect(result).toEqual(['ohne Zwiebeln']);
	});

	it('behält denselben Text unter verschiedenen Produkten als eigenständige Einträge (kein globales Dedup über productId hinweg)', () => {
		const memory = new NoteMemory();
		memory.remember('wenig Eis', 'produkt-a');
		memory.remember('wenig Eis', 'produkt-b');
		expect(memory.recentFor('produkt-a')).toEqual(['wenig Eis']);
		expect(memory.recentFor('produkt-b')).toEqual(['wenig Eis']);
	});

	it('recentFor(null) zeigt vorhandene produktgebundene Einträge als allgemeine Vorschläge (kein Sonderfall)', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln', 'produkt-a');
		expect(memory.recentFor(null)).toEqual(['ohne Zwiebeln']);
	});

	it('übersteht einen Reload (Persistenz über localStorage)', () => {
		const first = new NoteMemory();
		first.remember('ohne Zwiebeln', 'produkt-a');

		const second = new NoteMemory();
		expect(second.recentFor('produkt-a')).toEqual(['ohne Zwiebeln']);
	});

	it('übernimmt einen Altformat-Eintrag (reine String-Liste vor der Produkt-Aufteilung) als allgemeinen Vorschlag statt ihn zu verwerfen', () => {
		localStorage.setItem('prosit-note-memory', JSON.stringify(['ohne Zwiebeln', 'extra scharf']));
		const memory = new NoteMemory();
		expect(memory.recentFor('irgendein-produkt')).toEqual(['ohne Zwiebeln', 'extra scharf']);
	});

	it('ignoriert einen kaputten/fremden localStorage-Eintrag statt zu werfen', () => {
		localStorage.setItem('prosit-note-memory', '{not valid json');
		expect(() => new NoteMemory()).not.toThrow();
		expect(new NoteMemory().recentFor('produkt-a')).toEqual([]);
	});
});
