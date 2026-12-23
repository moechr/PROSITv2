/**
 * Telemetrie der virtuellen Geräte (docs/konzept-telemetrie.md): Jedes Gerät
 * benutzt dieselbe Klasse wie die App, nicht eine Nachahmung. So stimmen
 * Paketgröße, Sendetakt und Wiederholungen von selbst mit der App überein.
 *
 * `takt` lässt die Uhr der Messung schneller laufen: Mit 20 fallen Pakete und
 * Meldungen zwanzigmal so oft an wie im Betrieb. So zeigt schon ein kurzer
 * Lauf, ob die Messung stört.
 */

import { randomUUID } from 'node:crypto';
import { Telemetrie, type SendeErgebnis, type Speicher } from '../../web/src/lib/telemetrie.js';
import type { Funk } from './funk.js';
import type { Messung } from './messung.js';

export interface TelemetrieVorgabe {
	lauf: string;
	takt: number;
}

function speicherImRam(): Speicher {
	const werte = new Map<string, string>();
	return {
		get length() {
			return werte.size;
		},
		key: (i) => [...werte.keys()][i] ?? null,
		getItem: (k) => werte.get(k) ?? null,
		setItem: (k, v) => void werte.set(k, v),
		removeItem: (k) => void werte.delete(k)
	};
}

export function telemetrieFuer(
	geraet: { deviceId: string; name: string; rolle: string; ausgangLeer: () => boolean },
	funk: Funk,
	messung: Messung,
	vorgabe: TelemetrieVorgabe
): Telemetrie {
	const start = Date.now();
	const telemetrie = new Telemetrie();
	telemetrie.verbinden({
		speicher: speicherImRam(),
		uhr: () => start + (Date.now() - start) * vorgabe.takt,
		versatz: () => 0,
		sichtbar: () => true,
		online: () => !funk.offline,
		ausgangLeer: geraet.ausgangLeer,
		person: () => geraet.name,
		name: () => `${geraet.name} (Lasttest)`,
		rolle: () => geraet.rolle,
		deviceId: () => geraet.deviceId,
		geraet: () => ({ app: 'lasttest', plattform: 'Lasttest', startbildschirm: true, fenster: '390x844', sprache: 'de' }),
		muster: (pfad) => pfad,
		neueId: randomUUID,
		zufall: Math.random,
		spaeter: (fn, ms) => void setTimeout(fn, ms),
		senden: async (meldung): Promise<SendeErgebnis> => {
			const beginn = Date.now();
			try {
				const a = await funk.anfrage<{ erledigt: string[]; offen: string[] }>('POST', '/telemetrie', { body: meldung, timeoutMs: 3000 });
				messung.zaehle('Telemetrie: KB gesendet', JSON.stringify(meldung).length / 1024);
				if (a.status !== 200) {
					messung.fehler('POST /telemetrie', `http_${a.status}`);
					return a.status === 400 || a.status === 413 ? 'abgelehnt' : null;
				}
				messung.wert('POST /telemetrie', Date.now() - beginn, a.bytes);
				messung.zaehle('Telemetrie: Pakete gesendet', meldung.pakete.length);
				messung.zaehle('Telemetrie: Pakete als gespeichert bestätigt', a.daten.erledigt.length);
				return a.daten;
			} catch {
				messung.fehler('POST /telemetrie', 'netz');
				return null;
			}
		}
	});
	telemetrie.einstellen(vorgabe.lauf);
	return telemetrie;
}
