import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { geraeteinfoLinux, parseLpstatGeraete, usbDruckerSchnittstellen } from './geraeteinfo.js';

const run = promisify(execFile);

/**
 * Zugriff auf die lokal eingerichteten Drucker über das **Drucksystem des
 * Betriebssystems** statt direkt über USB (hands-on entschieden,
 * 2026-08-10).
 *
 * Der Vorteil ist die Installation: der Drucker wird ganz normal im System
 * eingerichtet -- mit dem Treiber des Herstellers, so wie jedes andere
 * Gerät auch -- und der Agent wählt ihn nur noch aus einer Liste. Keine
 * native Abhängigkeit, kein Treiberwechsel per Zadig unter Windows, keine
 * udev-Regeln unter Linux. Nebeneffekt: Netzwerkdrucker, die schon im
 * System hängen, funktionieren über denselben Weg mit.
 *
 * Gedruckt wird trotzdem **roh** (ESC/POS-Bytes unverändert an das Gerät),
 * nicht als gerendertes Dokument -- der Server liefert ja fertige Bytes.
 */

export interface LocalPrinter {
	/** Name, unter dem das Betriebssystem den Drucker kennt -- genau so beim Drucken zu übergeben. */
	name: string;
	/** Nur informativ für die Auswahl (Standarddrucker, Status o. Ä.). */
	detail?: string;
	/** Ganze Seriennummer (Linux: aus der CUPS-Adresse oder sysfs), zum Vergleich mit dem Typenschild. */
	serial?: string | null;
	/** USB-Anschluss (Linux: sysfs-Pfad wie "1-3.2"; Windows: Port wie "USB001"). */
	usbPort?: string | null;
	/** Geräteadresse des Drucksystems, etwa usb://EPSON/TM-T20?serial=… */
	uri?: string | null;
}

/**
 * Windows: `Get-Printer` liefert eine Zeile je Drucker. Bewusst mit
 * `-NoProfile`, damit ein langsames oder kaputtes Benutzerprofil den Agenten
 * nicht ausbremst, und mit einem Trennzeichen statt fester Spaltenbreiten --
 * die Namen enthalten oft Leerzeichen ("EPSON TM-T20III Receipt").
 */
export function parseWindowsPrinters(stdout: string): LocalPrinter[] {
	return stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [name, ...rest] = line.split('\t');
			const detail = rest.join(' ').trim();
			return detail ? { name: name.trim(), detail } : { name: name.trim() };
		})
		.filter((p) => p.name.length > 0);
}

/**
 * Linux: `lpstat -p` schreibt Zeilen der Form
 *   "printer EPSON_TM_T20 is idle.  enabled since ..."
 * Der Name ist das zweite Wort; alles ab "is" ist Status.
 */
export function parseLinuxPrinters(stdout: string): LocalPrinter[] {
	const printers: LocalPrinter[] = [];
	for (const rawLine of stdout.split(/\r?\n/)) {
		const line = rawLine.trim();
		const match = /^(?:printer|Drucker)\s+(\S+)\s+(.*)$/.exec(line);
		if (!match) continue;
		printers.push({ name: match[1], detail: match[2].replace(/\.$/, '').trim() || undefined });
	}
	return printers;
}

export async function listPrinters(): Promise<LocalPrinter[]> {
	if (process.platform === 'win32') {
		const { stdout } = await run(
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				// UTF-8 erzwingen, sonst kommt die Ausgabe in der Konsolen-Codepage
				// (real gesehen: "VirtGetr?nkebonDrucker" statt
				// "VirtGetränkebonDrucker"). Ein verstümmelter Name ist hier kein
				// Schönheitsfehler: er wird unverändert zum Drucken verwendet, der
				// Drucker wäre also schlicht nicht auffindbar.
				'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
					"Get-Printer | ForEach-Object { $_.Name + \"`t\" + $_.DriverName }"
			],
			{ windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' }
		);
		return parseWindowsPrinters(stdout);
	}

	const { stdout } = await run('lpstat', ['-p'], { maxBuffer: 1024 * 1024 });
	return parseLinuxPrinters(stdout);
}

/** Windows: Name, Treiber und Anschluss je Zeile, getrennt durch Tabulatoren. */
export function parseWindowsPrintersDetailed(stdout: string): LocalPrinter[] {
	return stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [name, treiber, anschluss] = line.split('\t').map((s) => (s ?? '').trim());
			return {
				name: name ?? '',
				...(treiber ? { detail: treiber } : {}),
				serial: null,
				usbPort: anschluss || null,
				uri: null
			};
		})
		.filter((p) => p.name.length > 0);
}

/**
 * Wie `listPrinters`, zusätzlich mit Seriennummer und USB-Anschluss, damit
 * man in der Verwaltung zwei gleiche Drucker auseinanderhalten kann
 * („Erkennen“, siehe erkennen.ts). Fehlt eine Angabe, bleibt sie leer -- die
 * Liste selbst darf daran nicht scheitern.
 */
export async function listPrintersDetailed(): Promise<LocalPrinter[]> {
	if (process.platform === 'win32') {
		const { stdout } = await run(
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
					"Get-Printer | ForEach-Object { $_.Name + \"`t\" + $_.DriverName + \"`t\" + $_.PortName }"
			],
			{ windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' }
		);
		return parseWindowsPrintersDetailed(stdout);
	}

	const drucker = await listPrinters();
	// LC_ALL=C: Die Ausgabe wird geparst, nicht angezeigt -- mit deutscher
	// Einstellung hieße es "Gerät für …".
	const geraete = await run('lpstat', ['-v'], { maxBuffer: 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } })
		.then((r) => parseLpstatGeraete(r.stdout))
		.catch(() => new Map<string, string>());
	const info = geraeteinfoLinux(geraete, await usbDruckerSchnittstellen().catch(() => []));
	return drucker.map((p) => ({ ...p, serial: null, usbPort: null, uri: null, ...info.get(p.name) }));
}

/**
 * Schickt rohe Bytes an einen lokal eingerichteten Drucker.
 *
 * **Windows** hat dafür keinen Kommandozeilenweg: `Out-Printer` rendert Text
 * (macht aus ESC/POS-Steuerzeichen also Buchstabensalat), `print` ebenso, und
 * `copy /b \\host\freigabe` setzt voraus, dass der Drucker freigegeben ist.
 * Deshalb hier der direkte Weg über die Spooler-API (winspool.drv:
 * OpenPrinter/StartDocPrinter mit Datentyp "RAW"/WritePrinter), eingebunden
 * per P/Invoke aus PowerShell heraus. Das ist genau das, was ein
 * Windows-Druckertreiber intern auch tut -- ohne Adminrechte, ohne Freigabe
 * und ohne native npm-Abhängigkeit.
 *
 * **Linux** kann das direkt: `lp -o raw` reicht die Datei unverändert durch.
 */
export async function printRaw(printerName: string, bytes: Buffer): Promise<void> {
	const dir = await mkdtemp(join(tmpdir(), 'prosit-print-'));
	const file = join(dir, 'job.bin');
	try {
		await writeFile(file, bytes);
		try {
			if (process.platform === 'win32') {
				await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsRawPrintScript(printerName, file)], {
					windowsHide: true,
					maxBuffer: 1024 * 1024
				});
				return;
			}
			await run('lp', ['-d', printerName, '-o', 'raw', file], { maxBuffer: 1024 * 1024 });
		} catch (err) {
			throw new Error(`Druck auf "${printerName}" fehlgeschlagen: ${extractToolError(err)}`);
		}
	} finally {
		await rm(dir, { recursive: true, force: true }).catch(() => {});
	}
}

/** Verbindungsaufbau + Schreiben zusammen. Ein stummer Drucker darf die Schleife nicht blockieren. */
const TCP_TIMEOUT_MS = 5_000;

/**
 * Schickt die Bytes über einen rohen TCP-Socket (ESC/POS über Port 9100,
 * "RAW"/JetDirect).
 *
 * Abgrenzung zum serverseitigen Spooler (`transport = 'network'`), der
 * dasselbe Protokoll spricht: der ist der einfachere Weg und braucht gar
 * keinen Agenten -- aber er setzt voraus, dass der **Server** den Drucker
 * erreicht. Steht der Drucker in einem Netz, an das nur dieser Rechner kommt
 * (getrenntes WLAN im Zelt, Router ohne Route dorthin), geht nur dieser Weg.
 *
 * Zweiter Grund, aus dem es das gibt: zum Ausprobieren gegen den
 * ESC/POS-Emulator braucht es so keinen im System eingerichteten Drucker --
 * und damit keine Administratorrechte (hands-on, 2026-08-10: "konnte nur
 * einen drucker unter windows mit dem emulator installieren").
 *
 * Fehlerbegriff bewusst identisch zum Server-Spooler: sind die Bytes einmal
 * rausgeschrieben, gilt der Druck als erfolgt -- auch wenn die Gegenstelle
 * die Verbindung offen lässt. Etliche Bondrucker schicken nach dem Empfang
 * kein zeitnahes FIN; würde erst 'close' zählen, liefen sie in die
 * Zeitüberschreitung und der Bon käme ein zweites Mal heraus.
 */
export function sendRawTcp(host: string, port: number, bytes: Buffer, timeoutMs = TCP_TIMEOUT_MS): Promise<void> {
	return new Promise((resolve, reject) => {
		let settled = false;
		let flushed = false;
		const socket = createConnection({ host, port });
		const done = (err?: Error) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			if (err) reject(new Error(`Druck an ${host}:${port} fehlgeschlagen: ${err.message}`));
			else resolve();
		};

		socket.setTimeout(timeoutMs);
		socket.once('error', done);
		socket.once('timeout', () => (flushed ? done() : done(new Error(`Zeitüberschreitung nach ${timeoutMs} ms`))));
		socket.once('close', (hadError) => {
			if (!hadError) done();
		});
		socket.once('connect', () => {
			// Antwort des Geräts wegwerfen -- aber LESEN. Ohne das bleibt die
			// Leseseite angehalten, ungelesene Bytes stauen sich im Puffer, und
			// 'end'/'close' treten nie ein: der Socket läuft stattdessen in die
			// Zeitüberschreitung. Gemessen (2026-08-11): 5010 ms je Bon gegen
			// eine Gegenstelle, die etwas zurückschickt, gegenüber 1 ms gegen
			// eine stumme. Der Bon war dabei sofort da -- nur die Bestätigung
			// kam 5 Sekunden später, und der nächste Bon startete erst danach.
			socket.resume();
			socket.end(bytes, () => {
				flushed = true;
			});
		});
	});
}

/**
 * Zerlegt `host:port` aus einem `tcp:`-Druckziel. Der Port ist Pflicht: ein
 * stillschweigend angenommener 9100 wäre bei einem Vertipper der Unterschied
 * zwischen "druckt nicht" und "druckt woanders".
 */
export function parseTcpTarget(value: string): { host: string; port: number } {
	const at = value.lastIndexOf(':');
	const host = at > 0 ? value.slice(0, at) : '';
	const port = at > 0 ? Number.parseInt(value.slice(at + 1), 10) : Number.NaN;
	if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`Druckziel "tcp:${value}" ist unvollständig -- erwartet wird "tcp:<Adresse>:<Port>", z. B. tcp:127.0.0.1:9100.`);
	}
	return { host, port };
}

/**
 * Holt die eine brauchbare Zeile aus der Fehlerausgabe eines
 * Kommandozeilenwerkzeugs. PowerShell wirft bei einer Ausnahme mehrere
 * Bildschirmseiten Stapelverlauf aus (real gesehen), `lp` schreibt eine
 * knappe Zeile -- ungefiltert landete beides im Agent-Log und über
 * `last_error` bis in die Verwaltung, wo die eigentliche Aussage ("Drucker
 * nicht gefunden") zwischen Zeilenrauschen verschwindet.
 */
export function extractToolError(err: unknown): string {
	const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
	const source = stderr || String((err as Error).message ?? err);
	// PowerShell stellt die eigentliche Meldung voran und hängt "+ CategoryInfo
	// ..."/"+ FullyQualifiedErrorId ..." an -- alles ab dort ist Beiwerk.
	const meaningful = source
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith('+') && !line.startsWith('at '));
	return meaningful[0] ?? source.split(/\r?\n/)[0] ?? 'unbekannter Fehler';
}

/**
 * Als eigene Funktion (statt inline) gehalten, damit der Aufbau im Test
 * überprüfbar ist, ohne wirklich zu drucken. Die Pfad-/Namensangaben werden
 * als PowerShell-Literale eingebettet -- einfache Anführungszeichen werden
 * dafür verdoppelt, das ist dort die Escape-Regel.
 */
export function windowsRawPrintScript(printerName: string, filePath: string): string {
	const psLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;
	return `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public static class PrositRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype; }
  [DllImport("winspool.Drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFO di);
  [DllImport("winspool.Drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
  public static void Send(string printerName, byte[] bytes) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) throw new Exception("Drucker nicht gefunden: " + printerName);
    try {
      DOCINFO di = new DOCINFO(); di.pDocName = "PROSIT Bon"; di.pDatatype = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) throw new Exception("StartDocPrinter fehlgeschlagen");
      try {
        if (!StartPagePrinter(hPrinter)) throw new Exception("StartPagePrinter fehlgeschlagen");
        IntPtr buf = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, buf, bytes.Length);
          int written;
          if (!WritePrinter(hPrinter, buf, bytes.Length, out written)) throw new Exception("WritePrinter fehlgeschlagen");
        } finally { Marshal.FreeCoTaskMem(buf); }
        EndPagePrinter(hPrinter);
      } finally { EndDocPrinter(hPrinter); }
    } finally { ClosePrinter(hPrinter); }
  }
}
"@
[PrositRawPrinter]::Send(${psLiteral(printerName)}, [System.IO.File]::ReadAllBytes(${psLiteral(filePath)}))
`.trim();
}

/**
 * Zustand eines Druckers im Drucksystem des Betriebssystems (hands-on
 * gefragt, 2026-08-10: "kann die windows/linux warteschlange auch überwacht
 * werden?").
 *
 * Der Grund, warum das wichtig ist: `printRaw()` gilt als erfolgreich,
 * sobald das Drucksystem den Auftrag ANGENOMMEN hat -- nicht, wenn Papier
 * herauskam. Ist der Drucker aus, ohne Papier oder klemmt, nimmt der Spooler
 * den Job trotzdem an, PROSIT verbucht ihn als gedruckt, und der Bon fehlt
 * still. Real auf diesem Rechner vorgefunden: ein Testdruck von Stunden
 * zuvor hing unbemerkt mit Fehlerzustand in der Warteschlange.
 *
 * Hier wird deshalb die andere Seite abgefragt: wie viele Aufträge stehen
 * noch an, und meldet das Gerät einen Fehler.
 */
export type QueueState = 'ok' | 'error' | 'unbekannt';

export interface PrinterQueueStatus {
	name: string;
	state: QueueState;
	/** Wartende Aufträge im Drucksystem -- staut sich das, kommt nichts heraus. */
	jobs: number;
	/** Klartext, soweit das System einen liefert ("Papier leer", "disabled since ..."). */
	detail: string | null;
}

/**
 * Windows: `Get-Printer` liefert Status und Auftragszahl. `PrinterStatus`
 * ist ein Aufzählungswert -- alles außer "Normal"/"Idle" gilt hier als
 * Fehler, denn im Festbetrieb ist jede Abweichung einen Blick wert.
 */
export function parseWindowsQueue(stdout: string): PrinterQueueStatus[] {
	return stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [name, status, jobs] = line.split('\t');
			const normalized = (status ?? '').trim().toLowerCase();
			const healthy = normalized === 'normal' || normalized === 'idle' || normalized === '';
			return {
				name: (name ?? '').trim(),
				state: (healthy ? 'ok' : 'error') as QueueState,
				jobs: Number.parseInt(jobs ?? '0', 10) || 0,
				detail: healthy ? null : (status ?? '').trim()
			};
		})
		.filter((p) => p.name.length > 0);
}

/**
 * Linux/CUPS: `lpstat -p` meldet "is idle"/"is printing" oder "disabled
 * since <Zeit> -" samt Grund in der Folgezeile. Die Auftragszahl kommt aus
 * `lpstat -o` (eine Zeile je Auftrag).
 */
export function parseLinuxQueue(statusOut: string, jobsOut: string): PrinterQueueStatus[] {
	const jobsByPrinter = new Map<string, number>();
	for (const rawLine of jobsOut.split(/\r?\n/)) {
		// "Drucker-42   benutzer   1024   Mo 10 Aug 2026 08:00:00"
		const match = /^(\S+?)-\d+\s/.exec(rawLine.trim());
		if (match) jobsByPrinter.set(match[1], (jobsByPrinter.get(match[1]) ?? 0) + 1);
	}

	const printers: PrinterQueueStatus[] = [];
	for (const rawLine of statusOut.split(/\r?\n/)) {
		const line = rawLine.trim();
		const match = /^(?:printer|Drucker)\s+(\S+)\s+(.*)$/.exec(line);
		if (!match) continue;
		const rest = match[2];
		const broken = /disabled|deaktiviert/i.test(rest);
		printers.push({
			name: match[1],
			state: broken ? 'error' : 'ok',
			jobs: jobsByPrinter.get(match[1]) ?? 0,
			detail: broken ? rest.replace(/\.$/, '').trim() : null
		});
	}
	return printers;
}

/** Fragt den Zustand aller lokal eingerichteten Drucker ab. */
export async function queueStatus(): Promise<PrinterQueueStatus[]> {
	if (process.platform === 'win32') {
		const { stdout } = await run(
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
					"Get-Printer | ForEach-Object { $_.Name + \"`t\" + $_.PrinterStatus + \"`t\" + $_.JobCount }"
			],
			{ windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' }
		);
		return parseWindowsQueue(stdout);
	}

	const [status, jobs] = await Promise.all([
		run('lpstat', ['-p'], { maxBuffer: 1024 * 1024 }).then((r) => r.stdout).catch(() => ''),
		run('lpstat', ['-o'], { maxBuffer: 1024 * 1024 }).then((r) => r.stdout).catch(() => '')
	]);
	return parseLinuxQueue(status, jobs);
}

/**
 * Auftragsnummern eines Druckers aus `lpstat -o` ("Drucker-42 benutzer ...").
 *
 * Bewusst nur die Nummer: `cancel` hält "Drucker-2" für einen DRUCKER, wenn es
 * einen dieses Namens gibt (CUPS nennt den zweiten gleichen gern so), und
 * bräche dann dessen Auftrag ab -- gefunden im Test gegen echtes CUPS.
 */
export function parseLinuxJobIds(jobsOut: string, printerName: string): string[] {
	const ids: string[] = [];
	for (const line of jobsOut.split(/\r?\n/)) {
		const kennung = line.trim().split(/\s+/)[0] ?? '';
		const nummer = kennung.slice(printerName.length + 1);
		// Nicht nur auf den Anfang prüfen: "Theke" darf "Theke-2-17" nicht erwischen.
		if (kennung.startsWith(`${printerName}-`) && /^\d+$/.test(nummer)) ids.push(nummer);
	}
	return ids;
}

/** Wie `windowsRawPrintScript` eigene Funktion, damit der Aufbau ohne Drucker prüfbar ist. */
export function windowsLeerenScript(printerName: string): string {
	const name = `'${printerName.replace(/'/g, "''")}'`;
	// Ein Auftrag, der sich nicht löschen lässt, soll die übrigen nicht
	// aufhalten -- der Fehler kommt danach.
	return [
		"$ErrorActionPreference = 'Stop'",
		'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
		'$fehler = $null',
		`foreach ($job in @(Get-PrintJob -PrinterName ${name})) {`,
		'  try { Remove-PrintJob -InputObject $job } catch { $fehler = $_ }',
		'}',
		'if ($fehler) { throw $fehler }'
	].join('\n');
}

/**
 * Leert die Warteschlange eines Druckers im Betriebssystem.
 *
 * Linux bewusst Auftrag für Auftrag statt `cancel -a`: Das Leeren einer ganzen
 * Warteschlange erlaubt CUPS nur Verwaltern, die EIGENEN Aufträge darf jeder
 * abbrechen. Die Bons hat dieser Agent selbst abgeschickt, er kommt also ohne
 * sudo aus. Unter Windows gilt dasselbe für den Ersteller eines Auftrags.
 */
export async function leereWarteschlange(printerName: string): Promise<void> {
	try {
		if (process.platform === 'win32') {
			await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsLeerenScript(printerName)], {
				windowsHide: true,
				maxBuffer: 1024 * 1024,
				encoding: 'utf8'
			});
			return;
		}
		const { stdout } = await run('lpstat', ['-o', printerName], { maxBuffer: 1024 * 1024 });
		// Einzeln: `cancel` hört beim ersten Fehlschlag auf, und ein schon
		// fertiger oder fremder Auftrag soll die übrigen nicht aufhalten.
		let fehler: unknown = null;
		for (const nummer of parseLinuxJobIds(stdout, printerName)) {
			await run('cancel', [nummer], { maxBuffer: 1024 * 1024 }).catch((err: unknown) => (fehler = err));
		}
		if (fehler) throw fehler;
	} catch (err) {
		throw new Error(extractToolError(err));
	}
}
