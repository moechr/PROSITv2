import { deflateRawSync } from 'node:zlib';

/**
 * Minimaler ZIP-Schreiber für das Diagnosepaket (routes/diagnose.ts).
 *
 * Bewusst selbst geschrieben statt einer Bibliothek: Das Paket ist ein
 * Dutzend Textdateien in einem Rutsch, dafür reichen Deflate aus `zlib` und
 * die beiden Verzeichnis-Strukturen des ZIP-Formats. Eine neue Abhängigkeit
 * hieße einen weiteren Baustein, den der Server-Container auf jedem Knoten
 * mitschleppt und der aktuell gehalten werden muss.
 *
 * Kein ZIP64: Ein Diagnosepaket bleibt weit unter 4 GB (die Logs rotieren,
 * siehe logging/rotatingFile.ts).
 */
export interface ZipDatei {
	name: string;
	inhalt: string | Buffer;
}

const CRC_TABELLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

export function crc32(daten: Buffer): number {
	let c = 0xffffffff;
	for (let i = 0; i < daten.length; i++) c = CRC_TABELLE[(c ^ daten[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** Zeitstempel im DOS-Format, wie ihn ZIP im Kopf jeder Datei erwartet (Ortszeit). */
function dosZeit(d: Date): { zeit: number; datum: number } {
	return {
		zeit: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
		datum: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
	};
}

export function zipDateien(dateien: ZipDatei[], jetzt = new Date()): Buffer {
	const { zeit, datum } = dosZeit(jetzt);
	const teile: Buffer[] = [];
	const verzeichnis: Buffer[] = [];
	let versatz = 0;

	for (const datei of dateien) {
		const name = Buffer.from(datei.name, 'utf8');
		const roh = typeof datei.inhalt === 'string' ? Buffer.from(datei.inhalt, 'utf8') : datei.inhalt;
		const gepackt = deflateRawSync(roh);
		const pruef = crc32(roh);

		const kopf = Buffer.alloc(30);
		kopf.writeUInt32LE(0x04034b50, 0);
		kopf.writeUInt16LE(20, 4); // benötigte Version 2.0
		kopf.writeUInt16LE(0x0800, 6); // Bit 11: Dateinamen in UTF-8
		kopf.writeUInt16LE(8, 8); // Deflate
		kopf.writeUInt16LE(zeit, 10);
		kopf.writeUInt16LE(datum, 12);
		kopf.writeUInt32LE(pruef, 14);
		kopf.writeUInt32LE(gepackt.length, 18);
		kopf.writeUInt32LE(roh.length, 22);
		kopf.writeUInt16LE(name.length, 26);
		kopf.writeUInt16LE(0, 28);
		teile.push(kopf, name, gepackt);

		const eintrag = Buffer.alloc(46);
		eintrag.writeUInt32LE(0x02014b50, 0);
		eintrag.writeUInt16LE(20, 4);
		eintrag.writeUInt16LE(20, 6);
		eintrag.writeUInt16LE(0x0800, 8);
		eintrag.writeUInt16LE(8, 10);
		eintrag.writeUInt16LE(zeit, 12);
		eintrag.writeUInt16LE(datum, 14);
		eintrag.writeUInt32LE(pruef, 16);
		eintrag.writeUInt32LE(gepackt.length, 20);
		eintrag.writeUInt32LE(roh.length, 24);
		eintrag.writeUInt16LE(name.length, 28);
		// Extra, Kommentar, Disk, interne/externe Attribute: alles 0.
		eintrag.writeUInt32LE(versatz, 42);
		verzeichnis.push(eintrag, name);

		versatz += kopf.length + name.length + gepackt.length;
	}

	const verzeichnisBytes = Buffer.concat(verzeichnis);
	const ende = Buffer.alloc(22);
	ende.writeUInt32LE(0x06054b50, 0);
	ende.writeUInt16LE(dateien.length, 8);
	ende.writeUInt16LE(dateien.length, 10);
	ende.writeUInt32LE(verzeichnisBytes.length, 12);
	ende.writeUInt32LE(versatz, 16);

	return Buffer.concat([...teile, verzeichnisBytes, ende]);
}
