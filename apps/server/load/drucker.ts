/**
 * Virtuelle Bondrucker für den Lasttest -- beide Wege, auf denen ein Bon im
 * Zelt aus dem Drucker kommt (Ebene 8):
 *
 * - **Netzwerkdrucker** (`transport = 'network'`): Der Server schickt die
 *   ESC/POS-Bytes selbst per TCP, wie an Port 9100 eines echten Bondruckers.
 *   Hier ein kleiner TCP-Server im Generator; jede Verbindung ist ein Bon.
 * - **Druck-Agent** (`transport = 'agent'`): Ein Programm an der Station holt
 *   die Aufträge per Long-Poll ab und quittiert jeden mit DELETE, wie
 *   apps/print-agent. Gekoppelt wird über einen Kopplungscode wie im Betrieb.
 *
 * Gemessen wird die Zeit von der Fertigmeldung an der Station bis zum Bon am
 * Drucker. Zugeordnet wird der Reihe nach: Der Server druckt je Drucker in
 * der Reihenfolge, in der die Aufträge entstanden sind.
 *
 * Ausschalten (`ausschalten(sek)`): Der Netzwerkdrucker trennt jede
 * Verbindung sofort, der Agent holt nichts mehr ab -- wie ein Drucker ohne
 * Strom oder ein Agent-Rechner, der neu startet.
 */

import net from 'node:net';
import { Funk, Netzfehler, schlafen } from './funk.js';
import type { Messung } from './messung.js';

export type DruckerArt = 'netz' | 'agent';

export class VirtuellerDrucker {
	/** Zeitpunkte der Fertigmeldungen, deren Bon noch nicht da ist. */
	private warteschlange: number[] = [];
	private ausBis = 0;
	erhalten = 0;
	erwartet = 0;
	doppelt = 0;
	ausgeschaltet = 0;
	letzterFehler: { text: string; am: number } | null = null;

	constructor(
		readonly name: string,
		readonly art: DruckerArt,
		readonly instanzId: string,
		protected readonly messung: Messung
	) {}

	get aus(): boolean {
		return Date.now() < this.ausBis;
	}

	get ausstehend(): number {
		return this.warteschlange.length;
	}

	ausschalten(sek: number): void {
		this.ausBis = Math.max(this.ausBis, Date.now() + sek * 1000);
		this.ausgeschaltet++;
	}

	/** Die Station hat `anzahl` Positionen mit Bon abgeschlossen. */
	fertigGemeldet(anzahl: number): void {
		const jetzt = Date.now();
		for (let i = 0; i < anzahl; i++) this.warteschlange.push(jetzt);
		this.erwartet += anzahl;
	}

	protected bonAngekommen(): void {
		this.erhalten++;
		const seit = this.warteschlange.shift();
		if (seit !== undefined) {
			this.messung.wert('Fertigmeldung → Bon am Drucker', Date.now() - seit);
			this.messung.wert(`Fertigmeldung → Bon (${this.art === 'netz' ? 'Netzwerkdrucker' : 'Agent'})`, Date.now() - seit);
		}
		this.messung.zaehle(`Bons gedruckt (${this.art === 'netz' ? 'Netzwerkdrucker' : 'Agent'})`);
	}

	async stoppen(): Promise<void> {}
}

export class NetzDrucker extends VirtuellerDrucker {
	private server: net.Server | null = null;
	port = 0;

	/** Startet den TCP-Server. `bindung` 127.0.0.1, wenn der Server auf demselben Rechner läuft. */
	async starten(bindung: string): Promise<number> {
		this.server = net.createServer((socket) => {
			socket.on('error', () => {});
			if (this.aus) {
				socket.destroy();
				return;
			}
			let bytes = 0;
			socket.on('data', (teil) => (bytes += teil.length));
			socket.on('end', () => {
				if (bytes > 0) this.bonAngekommen();
				socket.end();
			});
		});
		await new Promise<void>((ok, fehler) => {
			this.server!.once('error', fehler);
			this.server!.listen(0, bindung, () => ok());
		});
		this.port = (this.server.address() as net.AddressInfo).port;
		return this.port;
	}

	override async stoppen(): Promise<void> {
		await new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()));
	}
}

export class AgentDrucker extends VirtuellerDrucker {
	private gesehen = new Set<string>();
	private laeuft = true;

	constructor(
		name: string,
		instanzId: string,
		messung: Messung,
		private readonly funk: Funk,
		private readonly token: string
	) {
		super(name, 'agent', instanzId, messung);
	}

	/** Holt ab wie apps/print-agent: Long-Poll 25 s, dann jeden Auftrag einzeln quittieren. */
	async starten(): Promise<void> {
		while (this.laeuft) {
			if (this.aus) {
				await schlafen(500);
				continue;
			}
			const beginn = Date.now();
			try {
				const a = await this.funk.anfrage<{ jobs: { id: string }[] }>('GET', `/print-instances/${this.instanzId}/next-jobs?wait=25000`, {
					token: this.token,
					timeoutMs: 35_000
				});
				this.messung.wert('Agent: Abholen (Long-Poll)', Date.now() - beginn, a.bytes);
				for (const job of a.status === 200 ? a.daten.jobs : []) {
					if (this.gesehen.has(job.id)) this.doppelt++;
					else {
						this.gesehen.add(job.id);
						this.bonAngekommen();
					}
					await this.quittieren(job.id);
				}
			} catch (err) {
				this.messung.fehler('Agent: Abholen (Long-Poll)', err instanceof Netzfehler ? err.art : 'unbekannt');
				this.letzterFehler = { text: `Abholen: ${err instanceof Netzfehler ? err.art : 'unbekannt'}`, am: Date.now() };
				await schlafen(2000);
			}
		}
	}

	private async quittieren(jobId: string): Promise<void> {
		for (let versuch = 0; versuch < 5 && this.laeuft; versuch++) {
			try {
				const a = await this.funk.anfrage('DELETE', `/print-jobs/${jobId}`, { token: this.token });
				if (a.status < 500) return;
			} catch {
				// unten erneut
			}
			await schlafen(1000);
		}
		this.messung.zaehle('Agent: Quittung aufgegeben');
	}

	override async stoppen(): Promise<void> {
		this.laeuft = false;
	}
}
