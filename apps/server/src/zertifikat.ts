import net from 'node:net';
import tls from 'node:tls';

/**
 * Wie lange ist das TLS-Zertifikat noch gültig, unter dem die Geräte diesen
 * Server erreichen?
 *
 * **Warum das nötig wurde** (Code-Review 2026-10-29): Das Zertifikat kommt
 * von Let's Encrypt (90 Tage, Tendenz kürzer) und wird nur erneuert, solange
 * der Rechner läuft UND Internet hat. Ein Festserver steht zwischen zwei
 * Festen meist ausgeschaltet im Schrank -- und am nächsten Festtag, im Zelt
 * ohne Internet, ist das Zertifikat dann abgelaufen und lässt sich nicht
 * mehr erneuern. Dann scheitert JEDER Aufruf der App am TLS-Handshake: Die
 * Geräte sehen nur "offline", die Outbox füllt sich, nichts deutet auf die
 * eigentliche Ursache. Auffallen muss das deshalb VORHER, beim Einrichten,
 * solange noch Zeit und Internet für eine Erneuerung da sind.
 *
 * Der Server sieht die Zertifikatsdatei selbst nicht (sie liegt bei Caddy,
 * je nach Aufbau im Container, auf dem Host oder in Caddys eigenem Speicher).
 * Deshalb fragt er von außen, genau wie ein Gerät: TLS-Handshake gegen die
 * Adresse, unter der die Geräte ihn erreichen, und das Ablaufdatum aus dem
 * Zertifikat, das dabei zurückkommt. `rejectUnauthorized: false`, weil auch
 * ein schon abgelaufenes Zertifikat gelesen werden soll.
 *
 * Konfiguration:
 * - `CERT_CHECK_URL` -- die Adresse der Geräte, z. B. `https://prosit.moehome.de`
 *   (Name für SNI und Port). Ohne Angabe gilt `WEB_BASE_URL`. Ohne beides
 *   oder bei `http://` gibt es keine Auskunft (`null`) -- und damit keine
 *   Warnung, nicht eine falsche.
 * - `CERT_CHECK_CONNECT` -- optional `host:port`, wohin die Verbindung
 *   tatsächlich geht, wenn der Name aus dem Container heraus nicht auflösbar
 *   ist oder auf den eigenen Caddy statt auf die VIP zeigen soll (HA:
 *   `caddy-a:443`, siehe docker-compose.ha.yml).
 */

export interface ZertifikatStand {
	/** ISO-Zeitpunkt, bis zu dem das Zertifikat gilt. */
	gueltigBis: string;
	/** Volle Tage bis dahin, abgerundet; negativ = schon abgelaufen. */
	restTage: number;
}

export interface PruefZiel {
	/** Wohin verbunden wird. */
	host: string;
	port: number;
	/** SNI -- bei einer nackten IP keiner (dafür gibt es ohnehin kein öffentliches Zertifikat). */
	servername: string | undefined;
}

/** Aus der Umgebung abgeleitet -- als reine Funktion, damit ohne Netz prüfbar. */
export function pruefZielAus(env: Record<string, string | undefined>): PruefZiel | null {
	const roh = env.CERT_CHECK_URL || env.WEB_BASE_URL;
	if (!roh) return null;
	let url: URL;
	try {
		url = new URL(roh);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:') return null;

	const name = url.hostname.replace(/^\[|\]$/g, '');
	let host = name;
	let port = url.port ? Number(url.port) : 443;
	if (env.CERT_CHECK_CONNECT) {
		const [h, p] = env.CERT_CHECK_CONNECT.split(':');
		if (h) host = h;
		if (p) port = Number(p);
	}
	return { host, port, servername: net.isIP(name) ? undefined : name };
}

/**
 * Ein Zertifikat aus Caddys eigener Zertifizierungsstelle (`tls internal`,
 * Standard des Festservers ohne Domain, siehe infra/Caddyfile.fest) gilt nur
 * 12 Stunden -- und erneuert sich ebenso oft von selbst, ganz ohne Internet.
 * Genau die Gefahr, vor der diese Prüfung warnt (Erneuerung braucht Internet),
 * besteht dort nicht. Ohne diese Ausnahme stünde in der Verwaltung dauerhaft
 * "Zertifikat läuft ab" (gefunden beim ersten Durchstich des Fest-Stacks,
 * 2026-12-04) -- und eine Warnung, die immer da ist, liest niemand mehr.
 */
export function erneuertSichSelbst(ausstellerCN: string | string[] | undefined): boolean {
	const cn = Array.isArray(ausstellerCN) ? ausstellerCN.join(' ') : (ausstellerCN ?? '');
	return cn.startsWith('Caddy Local Authority');
}

export function restTageAus(gueltigBis: Date, now = Date.now()): number {
	return Math.floor((gueltigBis.getTime() - now) / 86_400_000);
}

function handshake(ziel: PruefZiel): Promise<Date | null> {
	return new Promise((resolve, reject) => {
		const socket = tls.connect({
			host: ziel.host,
			port: ziel.port,
			servername: ziel.servername,
			rejectUnauthorized: false,
			timeout: 5000
		});
		socket.once('secureConnect', () => {
			const zert = socket.getPeerCertificate();
			socket.end();
			if (erneuertSichSelbst(zert?.issuer?.CN)) return resolve(null);
			const bis = zert?.valid_to ? new Date(zert.valid_to) : null;
			if (!bis || Number.isNaN(bis.getTime())) reject(new Error('Zertifikat ohne lesbares Ablaufdatum'));
			else resolve(bis);
		});
		socket.once('timeout', () => {
			socket.destroy();
			reject(new Error('Zeitüberschreitung beim TLS-Handshake'));
		});
		socket.once('error', reject);
	});
}

/**
 * Gepuffert: /health wird von jedem Gerät alle 30 s abgefragt, das
 * Ablaufdatum ändert sich höchstens bei einer Erneuerung. Ein Fehlschlag
 * wird kürzer gepuffert, damit ein gerade erst hochgefahrener Caddy nicht
 * eine Stunde lang "unbekannt" bleibt.
 */
const PUFFER_OK_MS = 60 * 60 * 1000;
const PUFFER_FEHLER_MS = 5 * 60 * 1000;

let stand: ZertifikatStand | null = null;
let gueltigBis: Date | null = null;
let naechstePruefung = 0;
let laeuft = false;

/**
 * Liefert sofort den zuletzt bekannten Stand und stößt bei Bedarf im
 * Hintergrund eine neue Prüfung an -- /health soll nie auf einen
 * TLS-Handshake warten (der bei einem nicht erreichbaren Ziel bis zu 5 s
 * dauert).
 */
export function zertifikatStand(now = Date.now()): ZertifikatStand | null {
	if (now >= naechstePruefung && !laeuft) {
		const ziel = pruefZielAus(process.env);
		if (ziel) {
			laeuft = true;
			handshake(ziel)
				.then((bis) => {
					gueltigBis = bis;
					naechstePruefung = Date.now() + PUFFER_OK_MS;
				})
				.catch(() => {
					gueltigBis = null;
					naechstePruefung = Date.now() + PUFFER_FEHLER_MS;
				})
				.finally(() => {
					laeuft = false;
				});
		} else {
			naechstePruefung = Number.POSITIVE_INFINITY;
		}
	}
	// Resttage bei jeder Abfrage neu gerechnet, nicht beim Handshake -- sonst
	// stünde nach einer Stunde Puffer eine veraltete Zahl da.
	stand = gueltigBis ? { gueltigBis: gueltigBis.toISOString(), restTage: restTageAus(gueltigBis, now) } : null;
	return stand;
}

/** Nur für Tests. */
export function zertifikatPufferLeeren(): void {
	stand = null;
	gueltigBis = null;
	naechstePruefung = 0;
	laeuft = false;
}
