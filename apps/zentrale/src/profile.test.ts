import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dateinameFuer, profilLesen, profilLoeschen, profilSpeichern, profileListe } from './profile.js';

describe('Profilspeicher', () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'prosit-zentrale-'));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	/**
	 * Der Name kommt aus einem Textfeld. Ein Pfad, der daraus `../` übernimmt,
	 * schriebe irgendwohin -- deshalb eine Positivliste statt einer Sperrliste.
	 */
	it('lässt aus einem Namen keinen Pfad werden', () => {
		expect(dateinameFuer('../../etc/passwd')).toBe('etcpasswd.json');
		expect(dateinameFuer('C:\\Windows\\System32')).toBe('CWindowsSystem32.json');
		expect(() => dateinameFuer('   ')).toThrow();
		expect(() => dateinameFuer('../..')).toThrow();
	});

	it('behält Umlaute und Leerzeichen -- der Name soll lesbar bleiben', () => {
		expect(dateinameFuer('Sommerfest 2026 Bühne')).toBe('Sommerfest-2026-Bühne.json');
	});

	it('speichert, listet, liest und löscht ein Profil', async () => {
		const profil = { version: 2, products: [{ name: 'Bier' }] };
		const eintrag = await profilSpeichern('Sommerfest 2026', profil, dir);
		expect(eintrag.name).toBe('Sommerfest-2026');

		const liste = await profileListe(dir);
		expect(liste.map((p) => p.name)).toEqual(['Sommerfest-2026']);

		expect(await profilLesen(eintrag.dateiname, dir)).toEqual(profil);

		// Lesbar bleiben soll es auch ohne dieses Werkzeug -- das ist der Grund
		// für Dateien statt einer Datenbank.
		expect(JSON.parse(await readFile(join(dir, eintrag.dateiname), 'utf8'))).toEqual(profil);

		await profilLoeschen(eintrag.dateiname, dir);
		expect(await profileListe(dir)).toEqual([]);
	});

	it('meldet ein leeres Verzeichnis als leere Liste, nicht als Fehler', async () => {
		expect(await profileListe(join(dir, 'gibt-es-nicht'))).toEqual([]);
	});
});
