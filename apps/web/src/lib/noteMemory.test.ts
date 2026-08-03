import { beforeEach, describe, expect, it } from 'vitest';
import { NoteMemory, MAX_ENTRIES } from './noteMemory.svelte';

describe('NoteMemory', () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it('ist anfangs leer', () => {
		expect(new NoteMemory().recent).toEqual([]);
	});

	it('merkt sich einen Sonderwunsch nach remember()', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln');
		expect(memory.recent).toEqual(['ohne Zwiebeln']);
	});

	it('ignoriert leere/reine Leerzeichen-Eingaben', () => {
		const memory = new NoteMemory();
		memory.remember('   ');
		expect(memory.recent).toEqual([]);
	});

	it('trimmt Whitespace vor dem Speichern', () => {
		const memory = new NoteMemory();
		memory.remember('  extra scharf  ');
		expect(memory.recent).toEqual(['extra scharf']);
	});

	it('neueste zuerst, ein erneut verwendeter Eintrag wandert wieder nach vorn statt sich zu duplizieren', () => {
		const memory = new NoteMemory();
		memory.remember('ohne Zwiebeln');
		memory.remember('extra scharf');
		memory.remember('ohne Zwiebeln');
		expect(memory.recent).toEqual(['ohne Zwiebeln', 'extra scharf']);
	});

	it(`kappt bei ${MAX_ENTRIES} Einträgen, der älteste fällt raus`, () => {
		const memory = new NoteMemory();
		for (const note of ['a', 'b', 'c', 'd', 'e', 'f']) memory.remember(note);
		expect(memory.recent).toHaveLength(MAX_ENTRIES);
		expect(memory.recent).toEqual(['f', 'e', 'd', 'c', 'b']);
	});

	it('übersteht einen Reload (Persistenz über localStorage)', () => {
		const first = new NoteMemory();
		first.remember('ohne Zwiebeln');

		const second = new NoteMemory();
		expect(second.recent).toEqual(['ohne Zwiebeln']);
	});

	it('ignoriert einen kaputten/fremden localStorage-Eintrag statt zu werfen', () => {
		localStorage.setItem('prosit-note-memory', '{not valid json');
		expect(() => new NoteMemory()).not.toThrow();
		expect(new NoteMemory().recent).toEqual([]);
	});
});
