import { browser } from '$app/environment';
import { apiBase } from './api';
import { friendlyError } from './friendlyError';

const BACKOFF_BASE_MS = 1500;
const BACKOFF_MAX_MS = 20000;

export interface Product {
	id: string;
	name: string;
	category: string;
	price: number;
	available: boolean;
	stationId: string | null;
}

export interface Table {
	id: string;
	label: string;
	tableNumber: number | null;
	billingMode: string;
}

export interface Room {
	id: string;
	label: string;
	tables: Table[];
}

export interface Station {
	id: string;
	name: string;
	printTiming: string;
}

/**
 * Ersetzt die statischen Fixtures aus data/mock.ts durch echte Daten vom
 * Server (Ebene 11: ein Server bedient ein laufendes Event, deshalb kein
 * Event-Picker — /menu, /sitzplan, /stations liefern immer "das aktuelle
 * Event"). Einmalig geladen beim App-Start, siehe routes/+layout.svelte.
 */
class Catalog {
	products = $state<Product[]>([]);
	rooms = $state<Room[]>([]);
	stations = $state<Station[]>([]);
	loaded = $state(false);
	error = $state<string | null>(null);

	private attempts = 0;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private listenersAttached = false;

	async init() {
		if (!browser) return;

		// Nur einmal anhängen, auch wenn init() erneut aufgerufen wird (z. B. bei
		// Root-Layout-Remounts) — sonst summieren sich Listener bei jedem Aufruf.
		if (!this.listenersAttached) {
			this.listenersAttached = true;
			window.addEventListener('online', () => this.retryNow());
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'visible') this.retryNow();
			});
		}

		if (this.loaded || this.retryTimer) return;
		await this.load();
	}

	private async load() {
		try {
			const [menu, sitzplan, stations] = await Promise.all([
				fetch(`${apiBase}/menu`).then((r) => r.json() as Promise<{ products: Product[] }>),
				fetch(`${apiBase}/sitzplan`).then((r) => r.json() as Promise<{ rooms: Room[] }>),
				fetch(`${apiBase}/stations`).then((r) => r.json() as Promise<{ stations: Station[] }>)
			]);
			this.products = menu.products;
			this.rooms = sitzplan.rooms;
			this.stations = stations.stations;
			this.error = null;
			this.loaded = true;
			this.attempts = 0;
			if (this.retryTimer) {
				clearTimeout(this.retryTimer);
				this.retryTimer = null;
			}
		} catch (err) {
			// Anders als beim Outbox-Retry (der bewusst nur bei Netzfehlern erneut
			// versucht, nie bei einer Server-Entscheidung) gibt es hier keine
			// vergleichbare "Ablehnung" — jeder Fehlschlag hier ist ein Netz-/
			// Ladeproblem, also wird immer erneut versucht.
			this.error = friendlyError(err, 'Katalog konnte nicht geladen werden');
			this.scheduleRetry();
		}
	}

	/** Backoff gegen Thundering-Herd, dazu online/visibilitychange als Sofort-Trigger — wie beim Outbox-Retry (Ebene 1/2). */
	private scheduleRetry() {
		const delay = Math.min(BACKOFF_BASE_MS * 2 ** this.attempts, BACKOFF_MAX_MS);
		this.attempts += 1;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			this.load();
		}, delay);
	}

	private retryNow() {
		if (this.loaded) return;
		if (this.retryTimer) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.attempts = 0;
		this.load();
	}

	get categories(): string[] {
		return [...new Set(this.products.map((p) => p.category))];
	}

	productById(productId: string): Product | undefined {
		return this.products.find((p) => p.id === productId);
	}

	stationLabel(stationId: string | null): string {
		if (!stationId) return '–';
		return this.stations.find((s) => s.id === stationId)?.name ?? stationId;
	}

	tableById(tableId: string): { table: Table; roomLabel: string } | undefined {
		for (const room of this.rooms) {
			const table = room.tables.find((t) => t.id === tableId);
			if (table) return { table, roomLabel: room.label };
		}
		return undefined;
	}
}

export const catalog = new Catalog();
