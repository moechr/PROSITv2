import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	geraeteinfoLinux,
	parseLpstatGeraete,
	serialAusIeee1284,
	serialAusUri,
	usbDruckerSchnittstellen,
	usbPortFuer
} from './geraeteinfo.js';
import { parseWindowsPrintersDetailed } from './printers.js';

describe('parseLpstatGeraete', () => {
	it('liest englische und deutsche Ausgabe von lpstat -v', () => {
		const geraete = parseLpstatGeraete(
			[
				'device for EPSON_TM-T20_123456: usb://EPSON/TM-T20?serial=X0Y0000123456',
				'Gerät für Theke: socket://192.0.2.50:9100',
				'irgendwas anderes'
			].join('\n')
		);
		expect([...geraete]).toEqual([
			['EPSON_TM-T20_123456', 'usb://EPSON/TM-T20?serial=X0Y0000123456'],
			['Theke', 'socket://192.0.2.50:9100']
		]);
	});
});

describe('Seriennummer', () => {
	it('kommt ganz aus der CUPS-Adresse, nicht nur die sechs Stellen aus dem Namen', () => {
		expect(serialAusUri('usb://EPSON/TM-T20?serial=X0Y0000123456')).toBe('X0Y0000123456');
		expect(serialAusUri('usb://Star%20Micronics/TSP100?serial=A%2F1&interface=1')).toBe('A/1');
		expect(serialAusUri('socket://10.0.0.5:9100')).toBeNull();
	});

	it('liest die Nummer aus einer IEEE-1284-Kennung', () => {
		expect(serialAusIeee1284('MFG:EPSON;CMD:ESCPL2;MDL:TM-T20;CLS:PRINTER;SN:X0Y0000123456;')).toBe('X0Y0000123456');
		expect(serialAusIeee1284('MFG:Star;SERN:XYZ 1;')).toBe('XYZ 1');
		expect(serialAusIeee1284('MFG:Star;MDL:TSP100;')).toBeNull();
	});
});

describe('USB-Anschluss', () => {
	const dirs: string[] = [];
	afterEach(() => {
		for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
	});

	/** Baut ein Mini-sysfs: je Drucker ein Gerät und eine Schnittstelle der Klasse 07. */
	function sysfs(geraete: { port: string; ieee?: string; serial?: string; hersteller: string; produkt: string; klasse?: string }[]) {
		const wurzel = mkdtempSync(join(tmpdir(), 'prosit-sysfs-'));
		dirs.push(wurzel);
		for (const g of geraete) {
			mkdirSync(join(wurzel, g.port));
			writeFileSync(join(wurzel, g.port, 'manufacturer'), `${g.hersteller}\n`);
			writeFileSync(join(wurzel, g.port, 'product'), `${g.produkt}\n`);
			if (g.serial) writeFileSync(join(wurzel, g.port, 'serial'), `${g.serial}\n`);
			const schnittstelle = join(wurzel, `${g.port}:1.0`);
			mkdirSync(schnittstelle);
			writeFileSync(join(schnittstelle, 'bInterfaceClass'), `${g.klasse ?? '07'}\n`);
			if (g.ieee) writeFileSync(join(schnittstelle, 'ieee1284_id'), g.ieee);
		}
		return wurzel;
	}

	// Windows kennt keinen Doppelpunkt in Dateinamen -- sysfs gibt es dort ohnehin nicht.
	it.skipIf(process.platform === 'win32')('findet Drucker-Schnittstellen samt Seriennummer aus ieee1284_id und lässt andere Geräte aus', async () => {
		const wurzel = sysfs([
			{ port: '1-3.2', ieee: 'MFG:EPSON;MDL:TM-T20;SN:X0Y0000123456;', hersteller: 'EPSON', produkt: 'TM-T20' },
			{ port: '1-9', serial: 'abc', hersteller: 'Realtek', produkt: 'Bluetooth Radio', klasse: 'e0' }
		]);
		expect(await usbDruckerSchnittstellen(wurzel)).toEqual([
			{ port: '1-3.2', serial: 'X0Y0000123456', hersteller: 'EPSON', produkt: 'TM-T20' }
		]);
	});

	it('ordnet zwei gleiche Drucker über die Seriennummer ihrer Buchse zu', () => {
		const schnittstellen = [
			{ port: '1-3.1', serial: '111111111111111111', hersteller: 'EPSON', produkt: 'TM-T20' },
			{ port: '1-3.2', serial: 'X0Y0000123456', hersteller: 'EPSON', produkt: 'TM-T20' }
		];
		expect(usbPortFuer('usb://EPSON/TM-T20?serial=X0Y0000123456', schnittstellen)).toBe('1-3.2');
		expect(usbPortFuer('usb://EPSON/TM-T20?serial=111111111111111111', schnittstellen)).toBe('1-3.1');
	});

	it('nimmt Hersteller und Modell nur, wenn genau ein Drucker passt -- geraten wird nicht', () => {
		const einer = [{ port: '2-1', serial: null, hersteller: 'Star Micronics', produkt: 'TSP100' }];
		expect(usbPortFuer('usb://Star%20Micronics/TSP100', einer)).toBe('2-1');
		const zwei = [...einer, { port: '2-2', serial: null, hersteller: 'Star Micronics', produkt: 'TSP100' }];
		expect(usbPortFuer('usb://Star%20Micronics/TSP100', zwei)).toBeNull();
		expect(usbPortFuer('socket://10.0.0.5:9100', einer)).toBeNull();
	});

	it('fügt Adresse, Seriennummer und Anschluss je Warteschlange zusammen', () => {
		const info = geraeteinfoLinux(
			new Map([
				['EPSON_TM-T20_123456', 'usb://EPSON/TM-T20?serial=X0Y0000123456'],
				['Theke', 'socket://192.0.2.50:9100']
			]),
			[{ port: '1-3.2', serial: 'X0Y0000123456', hersteller: 'EPSON', produkt: 'TM-T20' }]
		);
		expect(info.get('EPSON_TM-T20_123456')).toEqual({
			uri: 'usb://EPSON/TM-T20?serial=X0Y0000123456',
			serial: 'X0Y0000123456',
			usbPort: '1-3.2'
		});
		expect(info.get('Theke')).toEqual({ uri: 'socket://192.0.2.50:9100', serial: null, usbPort: null });
	});

	it('liefert ohne sysfs (Windows, Container) eine leere Liste statt eines Fehlers', async () => {
		expect(await usbDruckerSchnittstellen(join(tmpdir(), 'gibt-es-nicht-' + Date.now()))).toEqual([]);
	});
});

describe('parseWindowsPrintersDetailed', () => {
	it('nimmt den Anschluss (USB001) als USB-Angabe', () => {
		expect(parseWindowsPrintersDetailed('EPSON TM-T20III Receipt\tEPSON TM-T20III Receipt5\tUSB001\r\nPDF\tMicrosoft Print To PDF\tPORTPROMPT:\r\n')).toEqual([
			{ name: 'EPSON TM-T20III Receipt', detail: 'EPSON TM-T20III Receipt5', serial: null, usbPort: 'USB001', uri: null },
			{ name: 'PDF', detail: 'Microsoft Print To PDF', serial: null, usbPort: 'PORTPROMPT:', uri: null }
		]);
	});
});
