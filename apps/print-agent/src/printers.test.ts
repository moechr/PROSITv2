import { describe, expect, it } from 'vitest';
import {
	extractToolError,
	parseLinuxJobIds,
	parseLinuxPrinters,
	parseWindowsPrinters,
	windowsLeerenScript,
	windowsRawPrintScript
} from './printers.js';

/**
 * Die Ausgabe-Auswertung ist bewusst von der Ausführung getrennt: so lässt
 * sich prüfen, dass Namen mit Leerzeichen, Klammern und Umlauten heil
 * durchkommen -- der Name wird unverändert zum Drucken verwendet, ein
 * verstümmelter Name heißt "Drucker nicht gefunden".
 *
 * Die Beispiel-Ausgaben stammen aus einem echten Lauf auf diesem Rechner.
 */
describe('parseWindowsPrinters', () => {
	it('liest Name und Treiber, auch bei Leerzeichen/Klammern/Umlauten im Namen', () => {
		const stdout = [
			'EPSON TM-T88V ReceiptE4 (Kopie 1)\tEPSON TM-T88V ReceiptE4',
			'VirtGetränkebonDrucker\tEPSON EU-T482 ReceiptJ4',
			'Microsoft Print to PDF\tMicrosoft Print To PDF'
		].join('\r\n');

		expect(parseWindowsPrinters(stdout)).toEqual([
			{ name: 'EPSON TM-T88V ReceiptE4 (Kopie 1)', detail: 'EPSON TM-T88V ReceiptE4' },
			{ name: 'VirtGetränkebonDrucker', detail: 'EPSON EU-T482 ReceiptJ4' },
			{ name: 'Microsoft Print to PDF', detail: 'Microsoft Print To PDF' }
		]);
	});

	it('kommt ohne Treiberspalte und mit Leerzeilen zurecht', () => {
		expect(parseWindowsPrinters('Nur Name\r\n\r\n')).toEqual([{ name: 'Nur Name' }]);
	});

	it('liefert eine leere Liste, wenn gar kein Drucker eingerichtet ist', () => {
		expect(parseWindowsPrinters('')).toEqual([]);
	});
});

describe('parseLinuxPrinters', () => {
	it('liest den Druckernamen aus lpstat -p', () => {
		const stdout = [
			'printer EPSON_TM_T20 is idle.  enabled since Mo 10 Aug 2026 08:00:00 CEST',
			'printer Kuechendrucker is idle.  enabled since Mo 10 Aug 2026 08:00:00 CEST'
		].join('\n');

		const printers = parseLinuxPrinters(stdout);
		expect(printers.map((p) => p.name)).toEqual(['EPSON_TM_T20', 'Kuechendrucker']);
		expect(printers[0].detail).toContain('is idle');
	});

	it('ignoriert Zeilen, die keine Druckerzeile sind', () => {
		expect(parseLinuxPrinters('lpstat: No destinations added.\n')).toEqual([]);
	});
});

describe('windowsRawPrintScript', () => {
	it('bettet Druckername und Pfad als PowerShell-Literale ein', () => {
		const script = windowsRawPrintScript('EPSON TM-T88V', 'C:\\Temp\\job.bin');
		expect(script).toContain("'EPSON TM-T88V'");
		expect(script).toContain("'C:\\Temp\\job.bin'");
		// RAW ist der entscheidende Punkt: die ESC/POS-Bytes sollen unverändert
		// ans Gerät, nicht durch den Treiber gerendert werden.
		expect(script).toContain('di.pDatatype = "RAW"');
	});

	it('entschärft einfache Anführungszeichen im Druckernamen (PowerShell-Escape)', () => {
		// Ein Name wie "Ernie's Drucker" würde das Literal sonst vorzeitig
		// beenden -- in PowerShell wird ' durch '' maskiert.
		const script = windowsRawPrintScript("Ernie's Drucker", 'C:\\x.bin');
		expect(script).toContain("'Ernie''s Drucker'");
	});
});

describe('extractToolError', () => {
	it('holt die eigentliche Meldung aus PowerShells Stapelausgabe heraus', () => {
		// Gekürzt, aber im Aufbau echt (so kam es aus einem Lauf gegen einen
		// nicht existierenden Drucker zurück).
		const stderr = [
			'Ausnahme beim Aufrufen von "Send" mit 2 Argument(en):  "Drucker nicht gefunden: Gibt-Es-Nicht"',
			'In Zeile:42 Zeichen:1',
			'+ [PrositRawPrinter]::Send(...)',
			'+ ~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
			'    + CategoryInfo          : NotSpecified: (:) [], MethodInvocationException',
			'    + FullyQualifiedErrorId : Exception'
		].join('\r\n');

		expect(extractToolError({ stderr })).toContain('Drucker nicht gefunden');
		expect(extractToolError({ stderr })).not.toContain('FullyQualifiedErrorId');
	});

	it('nimmt die Fehlermeldung, wenn es gar keine stderr-Ausgabe gibt', () => {
		expect(extractToolError(new Error('spawn lp ENOENT'))).toBe('spawn lp ENOENT');
	});

	it('liefert auch bei völlig leerer Ausgabe etwas Lesbares', () => {
		expect(extractToolError({ stderr: '   ' })).toBeTruthy();
	});
});

describe('Warteschlange leeren', () => {
	it('nimmt nur Aufträge genau dieses Druckers', () => {
		const ausgabe = 'Theke-17 prosit 1024 Mo\nTheke-2-18 prosit 1024 Mo\nTheke2-19 prosit 1024 Mo\nTheke-20 prosit 1024 Mo\n';
		expect(parseLinuxJobIds(ausgabe, 'Theke')).toEqual(['17', '20']);
	});

	it('bettet den Windows-Druckernamen als Literal ein', () => {
		expect(windowsLeerenScript("Küche's $(x)")).toContain("-PrinterName 'Küche''s $(x)'");
	});
});
