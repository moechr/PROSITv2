import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, zipDateien } from './zip.js';

/** Liest ein ZIP über das zentrale Verzeichnis zurück -- so wie ein Entpacker es tut. */
function entpacke(zip: Buffer): Record<string, string> {
	const ende = zip.length - 22;
	expect(zip.readUInt32LE(ende)).toBe(0x06054b50);
	const anzahl = zip.readUInt16LE(ende + 10);
	let pos = zip.readUInt32LE(ende + 16);
	const ergebnis: Record<string, string> = {};
	for (let i = 0; i < anzahl; i++) {
		expect(zip.readUInt32LE(pos)).toBe(0x02014b50);
		const pruef = zip.readUInt32LE(pos + 16);
		const gepackt = zip.readUInt32LE(pos + 20);
		const nameLaenge = zip.readUInt16LE(pos + 28);
		const versatz = zip.readUInt32LE(pos + 42);
		const name = zip.subarray(pos + 46, pos + 46 + nameLaenge).toString('utf8');
		const start = versatz + 30 + zip.readUInt16LE(versatz + 26);
		const roh = inflateRawSync(zip.subarray(start, start + gepackt));
		expect(crc32(roh)).toBe(pruef);
		ergebnis[name] = roh.toString('utf8');
		pos += 46 + nameLaenge;
	}
	return ergebnis;
}

describe('zipDateien', () => {
	it('crc32 stimmt mit dem Referenzwert überein', () => {
		expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
	});

	it('packt mehrere Dateien so, dass sie sich wieder auslesen lassen', () => {
		const zip = zipDateien([
			{ name: 'zustand.json', inhalt: '{"ok":true}' },
			{ name: 'logs/server.log', inhalt: 'Zeile 1\nZeile 2\n'.repeat(500) },
			{ name: 'Geräte.txt', inhalt: 'Küche, Grill' }
		]);
		expect(zip.readUInt32LE(0)).toBe(0x04034b50);
		expect(entpacke(zip)).toEqual({
			'zustand.json': '{"ok":true}',
			'logs/server.log': 'Zeile 1\nZeile 2\n'.repeat(500),
			'Geräte.txt': 'Küche, Grill'
		});
	});

	it('kommt mit einer leeren Datei zurecht', () => {
		expect(entpacke(zipDateien([{ name: 'leer.log', inhalt: '' }]))).toEqual({ 'leer.log': '' });
	});
});
