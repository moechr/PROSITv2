import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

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
