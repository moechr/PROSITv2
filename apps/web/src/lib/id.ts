/**
 * UUID-Erzeugung, die auch ohne "secure context" funktioniert.
 *
 * `crypto.randomUUID()` steht nur über HTTPS oder auf localhost zur Verfügung.
 * PROSIT läuft aber genau dort, wo das typischerweise nicht gilt: ein lokaler
 * Server im Festzelt-Netz, den die Geräte über eine nackte http://192.168.x.y
 * Adresse ansprechen. Ohne Fallback wäre dort weder das Anlegen einer
 * Warenkorbzeile noch der Idempotenz-Key einer Bestellung möglich.
 *
 * `crypto.getRandomValues()` ist im Gegensatz dazu auch im unsicheren Kontext
 * verfügbar, deshalb bauen wir die UUID v4 im Fallback selbst zusammen.
 */
export function newId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}

	const bytes = new Uint8Array(16);
	if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
		crypto.getRandomValues(bytes);
	} else {
		for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
	}

	// Version (4) und Variante (RFC 4122) setzen
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;

	const hex: string[] = [];
	for (const byte of bytes) hex.push(byte.toString(16).padStart(2, '0'));

	return [
		hex.slice(0, 4).join(''),
		hex.slice(4, 6).join(''),
		hex.slice(6, 8).join(''),
		hex.slice(8, 10).join(''),
		hex.slice(10, 16).join('')
	].join('-');
}
