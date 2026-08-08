import { browser } from '$app/environment';
import { apiBase } from './api';
import { friendlyError } from './friendlyError';
import { subscribeToEvents } from './sse';

const LAST_READ_STORAGE_KEY = 'prosit-broadcast-last-read';

export interface BroadcastMessage {
	id: string;
	senderName: string;
	message: string;
	createdAt: number;
}

/**
 * Broadcast-Chat/Inbox (Ebene 11, Backlog-Idee hands-on gemeldet,
 * 2026-08-08): "einen broadcast chat einbauen um nachrichten an alle zu
 * senden. die haben dann eine inbox und können diese lesen." Keine
 * Empfänger-Auswahl (immer an alle Rollen), kein Server-seitiges
 * Gelesen/Ungelesen -- "gelesen" ist rein geräte-lokal über den Zeitstempel
 * der letzten geöffneten Inbox (`localStorage`, gleiches Muster wie
 * `billingSettings.svelte.ts`/`theme.svelte.ts`). Ein Gerät, das die Inbox
 * nie öffnet, zeigt also dauerhaft einen ungelesen-Badge, exakt die
 * gewünschte "nicht ignorierbar"-Eigenschaft.
 */
class Broadcast {
	messages = $state<BroadcastMessage[]>([]);
	error = $state<string | null>(null);
	private lastReadAt = $state(0);
	private listenersAttached = false;

	unreadCount = $derived(this.messages.filter((m) => m.createdAt > this.lastReadAt).length);

	init() {
		if (!browser) return;
		if (this.lastReadAt === 0) {
			this.lastReadAt = Number(localStorage.getItem(LAST_READ_STORAGE_KEY) ?? 0);
		}
		if (!this.listenersAttached) {
			this.listenersAttached = true;
			subscribeToEvents((event) => {
				if (event.type === 'broadcast') this.load();
			});
		}
	}

	async load() {
		try {
			const res = await fetch(`${apiBase}/broadcasts`);
			if (!res.ok) throw new Error(`${res.status}`);
			const data = (await res.json()) as { broadcasts: BroadcastMessage[] };
			this.messages = data.broadcasts;
			this.error = null;
		} catch (err) {
			this.error = friendlyError(err, 'Nachrichten konnten nicht geladen werden');
		}
	}

	async send(senderName: string, message: string): Promise<void> {
		const res = await fetch(`${apiBase}/broadcasts`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ senderName, message })
		});
		if (!res.ok) throw new Error(`Nachricht konnte nicht gesendet werden (${res.status})`);
		await this.load();
	}

	/** Inbox geöffnet/angesehen -- markiert alles bis jetzt als gelesen. Neue, danach eintreffende Nachrichten zählen wieder als ungelesen. */
	markRead() {
		this.lastReadAt = Date.now();
		if (browser) localStorage.setItem(LAST_READ_STORAGE_KEY, String(this.lastReadAt));
	}
}

export const broadcast = new Broadcast();
