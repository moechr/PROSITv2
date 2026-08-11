import { describe, expect, it, vi } from 'vitest';
import { commitAndPublish, discardPendingEvents, eventBus, publishAfterCommit } from './bus.js';

/**
 * Deckt den Kern eines per HAR belegten Fehlers ab (2026-08-11, gedrosselte
 * 3G-Verbindung): die Domänenfunktionen meldeten ihre Änderung mitten in der
 * offenen Transaktion. Jeder Client lud daraufhin einen Stand, in dem die
 * gerade ausgelöste Änderung noch gar nicht enthalten sein KONNTE -- die
 * abgeschlossene Position blieb sekundenlang als offen stehen.
 *
 * Auf einer schnellen Verbindung gewann meist der Commit das Rennen; deshalb
 * hier ein Test, der die Reihenfolge prüft statt auf Timing zu hoffen.
 */
describe('Ereignisse erst nach dem Commit', () => {
	/** Merkt sich die Reihenfolge von commit und publish. */
	function tracker() {
		const ablauf: string[] = [];
		const client = {
			query: async (sql: string) => {
				ablauf.push(sql);
				return undefined;
			}
		};
		const spy = vi.spyOn(eventBus, 'publish').mockImplementation((e) => {
			ablauf.push(`publish:${e.type}`);
		});
		return { ablauf, client, spy };
	}

	it('verschickt erst NACH dem Commit, nie davor', async () => {
		const { ablauf, client, spy } = tracker();
		try {
			publishAfterCommit(client, { type: 'orders' });
			expect(ablauf, 'vor dem Commit darf nichts rausgehen').toEqual([]);

			await commitAndPublish(client);
			expect(ablauf).toEqual(['commit', 'publish:orders']);
		} finally {
			spy.mockRestore();
		}
	});

	it('fasst mehrfach gemeldete Änderungen zu einem Ereignis zusammen', async () => {
		// Eine Batch-Aktion über N Zeilen meldet N-mal dasselbe "orders" -- die
		// Clients laden ohnehin komplett neu, ein Ereignis genügt allen.
		const { ablauf, client, spy } = tracker();
		try {
			for (let i = 0; i < 20; i++) publishAfterCommit(client, { type: 'orders' });
			publishAfterCommit(client, { type: 'menu' });
			await commitAndPublish(client);
			expect(ablauf).toEqual(['commit', 'publish:orders', 'publish:menu']);
		} finally {
			spy.mockRestore();
		}
	});

	it('verschickt nach einem Rollback gar nichts -- es ist ja nichts passiert', async () => {
		const { ablauf, client, spy } = tracker();
		try {
			publishAfterCommit(client, { type: 'orders' });
			discardPendingEvents(client);
			await commitAndPublish(client);
			expect(ablauf).toEqual(['commit']);
		} finally {
			spy.mockRestore();
		}
	});

	it('hält nichts über die Transaktion hinaus fest', async () => {
		// Sonst bekäme die nächste Anfrage auf derselben (aus dem Pool
		// wiederverwendeten) Verbindung fremde Ereignisse mit.
		const { ablauf, client, spy } = tracker();
		try {
			publishAfterCommit(client, { type: 'orders' });
			await commitAndPublish(client);
			ablauf.length = 0;
			await commitAndPublish(client);
			expect(ablauf).toEqual(['commit']);
		} finally {
			spy.mockRestore();
		}
	});
});
