import { readdir, readFile, readlink } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

/**
 * Woran man einen USB-Drucker am Gerät wiedererkennt (Merkliste "USB-Drucker
 * beim Einbinden eindeutig erkennen").
 *
 * `prosit-usb-drucker` nennt die Warteschlange nach Hersteller, Modell und den
 * letzten sechs Stellen der Seriennummer. Bei zwei gleichen Druckern hilft das
 * nur, wenn man die ganze Nummer mit dem Typenschild vergleichen kann -- oder
 * weiß, in welcher Buchse er steckt. Beides liefert diese Datei, soweit das
 * System es hergibt. Alles hier ist Anzeigehilfe: Fehlt etwas, bleibt das
 * Feld leer, der Druck hängt nie daran.
 */

export interface Geraeteinfo {
	/** Geräteadresse aus CUPS, z. B. `usb://EPSON/TM-T20?serial=5434…`. */
	uri: string | null;
	/** Ganze Seriennummer, soweit bekannt. */
	serial: string | null;
	/** USB-Anschluss als Pfad im USB-Baum, z. B. `1-3.2` (Bus 1, Buchse 3, am Hub Buchse 2). */
	usbPort: string | null;
}

/**
 * `LC_ALL=C lpstat -v`: "device for EPSON_TM-T20_123456: usb://EPSON/TM-T20?serial=X0Y0000123456".
 * Die deutsche Form ("Gerät für …:") wird auch erkannt, falls die Sprache
 * doch durchschlägt.
 */
export function parseLpstatGeraete(stdout: string): Map<string, string> {
	const geraete = new Map<string, string>();
	for (const rawLine of stdout.split(/\r?\n/)) {
		const match = /^(?:device for|Gerät für)\s+(\S+?):\s+(\S+)\s*$/.exec(rawLine.trim());
		if (match) geraete.set(match[1], match[2]);
	}
	return geraete;
}

/** Seriennummer aus einer CUPS-USB-Adresse (`?serial=…`). */
export function serialAusUri(uri: string): string | null {
	const match = /[?&]serial=([^&]+)/.exec(uri);
	if (!match) return null;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return match[1];
	}
}

/** Hersteller und Modell aus `usb://Hersteller/Modell?…`, URL-dekodiert. */
export function herstellerModellAusUri(uri: string): { hersteller: string; modell: string } | null {
	const match = /^usb:\/\/([^/?]+)\/([^?]+)/.exec(uri);
	if (!match) return null;
	const dekodiert = (s: string) => {
		try {
			return decodeURIComponent(s);
		} catch {
			return s;
		}
	};
	return { hersteller: dekodiert(match[1]), modell: dekodiert(match[2]) };
}

/** Ein Drucker-Interface im USB-Baum, so wie sysfs es zeigt. */
export interface UsbDruckerSchnittstelle {
	/** Pfad im USB-Baum ohne Interface-Teil, z. B. `1-3.2`. */
	port: string;
	/** Seriennummer aus der IEEE-1284-Kennung (die nimmt auch CUPS) oder aus dem USB-Deskriptor. */
	serial: string | null;
	hersteller: string | null;
	produkt: string | null;
}

/** `SN:X0Y0000123456;` bzw. `SERN:…;` aus einer IEEE-1284-Gerätekennung. */
export function serialAusIeee1284(kennung: string): string | null {
	const match = /(?:^|;)\s*(?:SN|SERN|SERIALNUMBER):([^;]+)/i.exec(kennung);
	return match ? match[1].trim() : null;
}

async function lies(pfad: string): Promise<string | null> {
	try {
		return (await readFile(pfad, 'utf8')).trim() || null;
	} catch {
		return null;
	}
}

/**
 * Sucht im sysfs alle USB-Schnittstellen der Klasse 07 (Drucker). `wurzel`
 * ist nur für Tests umstellbar.
 *
 * Die Seriennummer kommt bevorzugt aus `ieee1284_id` (legt der Treiber usblp
 * an): Manche Bondrucker, darunter der EPSON TM-T20, haben keine
 * Seriennummer im USB-Deskriptor, nur in dieser Kennung -- und genau daraus
 * baut CUPS auch `?serial=`.
 */
export async function usbDruckerSchnittstellen(wurzel = '/sys/bus/usb/devices'): Promise<UsbDruckerSchnittstelle[]> {
	let eintraege: string[];
	try {
		eintraege = await readdir(wurzel);
	} catch {
		return [];
	}
	const gefunden: UsbDruckerSchnittstelle[] = [];
	for (const eintrag of eintraege) {
		// Schnittstellen heißen "<port>:<konfiguration>.<nummer>", Geräte nur "<port>".
		if (!eintrag.includes(':')) continue;
		const schnittstelle = join(wurzel, eintrag);
		if ((await lies(join(schnittstelle, 'bInterfaceClass'))) !== '07') continue;
		const port = eintrag.split(':')[0];
		// Das Gerät ist der Elternordner der Schnittstelle. Im echten sysfs ist
		// der Eintrag ein Link; aufgelöst liegt das Gerät eine Ebene höher.
		let geraet = join(wurzel, port);
		try {
			const ziel = await readlink(schnittstelle);
			geraet = resolve(wurzel, ziel, '..');
		} catch {
			// kein Link (Test-Verzeichnis) -- dann liegt das Gerät unter seinem Port-Namen daneben
		}
		let ieee: string | null = null;
		try {
			for (const misc of await readdir(join(schnittstelle, 'usbmisc'))) {
				ieee ??= await lies(join(schnittstelle, 'usbmisc', misc, 'device', 'ieee1284_id'));
			}
		} catch {
			// kein usblp gebunden
		}
		ieee ??= await lies(join(schnittstelle, 'ieee1284_id'));
		gefunden.push({
			port: basename(port),
			serial: (ieee ? serialAusIeee1284(ieee) : null) ?? (await lies(join(geraet, 'serial'))),
			hersteller: await lies(join(geraet, 'manufacturer')),
			produkt: await lies(join(geraet, 'product'))
		});
	}
	return gefunden.sort((a, b) => a.port.localeCompare(b.port));
}

/**
 * Ordnet einer CUPS-Geräteadresse ihren USB-Anschluss zu. Erst über die
 * Seriennummer (eindeutig), sonst über Hersteller und Modell -- aber nur,
 * wenn genau EIN Drucker passt. Ein geratener Anschluss wäre schlimmer als
 * keiner: Man stünde vor der falschen Buchse.
 */
export function usbPortFuer(uri: string, schnittstellen: UsbDruckerSchnittstelle[]): string | null {
	if (!uri.startsWith('usb://')) return null;
	const serial = serialAusUri(uri);
	if (serial) {
		const treffer = schnittstellen.filter((s) => s.serial === serial);
		if (treffer.length === 1) return treffer[0].port;
	}
	const hm = herstellerModellAusUri(uri);
	if (!hm) return null;
	const klein = (s: string | null) => (s ?? '').toLowerCase();
	const passend = schnittstellen.filter(
		(s) =>
			(!s.serial || !serial || s.serial === serial) &&
			klein(s.hersteller).includes(hm.hersteller.toLowerCase()) &&
			klein(s.produkt).replace(/\s+/g, '').includes(hm.modell.toLowerCase().replace(/\s+/g, ''))
	);
	return passend.length === 1 ? passend[0].port : null;
}

/** Fügt die Angaben für alle Warteschlangen zusammen (Linux). */
export function geraeteinfoLinux(
	geraete: Map<string, string>,
	schnittstellen: UsbDruckerSchnittstelle[]
): Map<string, Geraeteinfo> {
	const info = new Map<string, Geraeteinfo>();
	for (const [name, uri] of geraete) {
		info.set(name, { uri, serial: serialAusUri(uri), usbPort: usbPortFuer(uri, schnittstellen) });
	}
	return info;
}
