import { describe, expect, it } from 'vitest';
import {
	compareByUrgency,
	compareOrdersByNewest,
	formatWaitTime,
	isOpen,
	overallStatus,
	shortLineId,
	waitMinutes,
	waitVariant,
	type LineStatus,
	type ServerLine,
	type ServerOrder
} from './orderStatus';

function line(status: LineStatus, orderedAt: number, extra: Partial<ServerLine> = {}): ServerLine {
	return {
		lineId: `l-${orderedAt}-${status}`,
		productId: 'p-1',
		name: 'Bier',
		qty: 1,
		price: 3.8,
		stationId: 'ausschank',
		status,
		orderedAt,
		releasedAt: orderedAt,
		...extra
	};
}

function order(id: string, createdAt: number, lines: ServerLine[]): ServerOrder {
	return { id, tableId: 't1', tableLabel: 'Tisch 1', waiterName: null, createdAt, lines };
}

describe('Bestellstatus', () => {
	it('zählt offen und in Arbeit als offen', () => {
		expect(isOpen(line('offen', 0))).toBe(true);
		expect(isOpen(line('in_arbeit', 0))).toBe(true);
		expect(isOpen(line('fertig', 0))).toBe(false);
		expect(isOpen(line('serviert', 0))).toBe(false);
	});

	describe('Dringlichkeit', () => {
		it('sortiert offene vor fertigen Positionen', () => {
			const sorted = [line('fertig', 100), line('offen', 900)].sort(compareByUrgency);
			expect(sorted[0].status).toBe('offen');
		});

		it('sortiert bei gleichem Status die ältere zuerst', () => {
			const sorted = [line('offen', 900), line('offen', 100)].sort(compareByUrgency);
			expect(sorted[0].orderedAt).toBe(100);
		});
	});

	describe('Gesamtstatus einer Bestellung', () => {
		it('ist der schwächste Status aller Positionen', () => {
			expect(overallStatus([line('serviert', 0), line('offen', 0)])).toBe('offen');
			expect(overallStatus([line('fertig', 0), line('in_arbeit', 0)])).toBe('in_arbeit');
		});

		it('ist fertig, wenn alles fertig ist', () => {
			expect(overallStatus([line('fertig', 0), line('fertig', 0)])).toBe('fertig');
		});

		it('behandelt eine leere Bestellung als abgeschlossen', () => {
			expect(overallStatus([])).toBe('serviert');
		});

		it('ignoriert stornierte Positionen bei der Ermittlung des dringendsten Status', () => {
			expect(overallStatus([line('storniert', 0), line('offen', 0)])).toBe('offen');
			expect(overallStatus([line('storniert', 0), line('serviert', 0)])).toBe('serviert');
		});

		it('zeigt storniert, wenn wirklich alle Positionen storniert sind — nicht fälschlich serviert', () => {
			expect(overallStatus([line('storniert', 0), line('storniert', 0)])).toBe('storniert');
		});
	});

	describe('Sortierung mehrerer Bestellungen (neueste zuerst)', () => {
		it('stellt die zuletzt aufgegebene Bestellung ganz oben, unabhängig vom Status', () => {
			const done = order('o-done', 900, [line('serviert', 900)]);
			const open = order('o-open', 100, [line('offen', 100)]);
			const sorted = [open, done].sort(compareOrdersByNewest);
			expect(sorted[0].id).toBe('o-done');
		});

		it('sortiert danach chronologisch absteigend weiter', () => {
			const newer = order('o-new', 900, [line('offen', 900)]);
			const older = order('o-old', 100, [line('offen', 100)]);
			const sorted = [older, newer].sort(compareOrdersByNewest);
			expect(sorted[0].id).toBe('o-new');
			expect(sorted[1].id).toBe('o-old');
		});
	});

	describe('Wartezeit', () => {
		const start = 1_000_000;

		it('läuft bei offenen Positionen mit', () => {
			expect(waitMinutes(line('offen', start), start + 5 * 60_000)).toBe(5);
		});

		it('friert bei fertigen Positionen auf die tatsächliche Dauer ein', () => {
			const finished = line('fertig', start, { finishedAt: start + 3 * 60_000 });
			// Auch eine Stunde später bleibt es bei 3 Minuten.
			expect(waitMinutes(finished, start + 60 * 60_000)).toBe(3);
		});

		it('wird nie negativ', () => {
			expect(waitMinutes(line('offen', start), start - 10_000)).toBe(0);
		});
	});

	describe('Wartezeit-Anzeige (formatWaitTime)', () => {
		it('zeigt unter einer Stunde in Minuten', () => {
			expect(formatWaitTime(0)).toBe('0 Min');
			expect(formatWaitTime(42)).toBe('42 Min');
			expect(formatWaitTime(59)).toBe('59 Min');
		});

		it('wechselt ab einer Stunde ins Stunden:Minuten-Format', () => {
			expect(formatWaitTime(60)).toBe('1:00 h');
			expect(formatWaitTime(65)).toBe('1:05 h');
			expect(formatWaitTime(125)).toBe('2:05 h');
			expect(formatWaitTime(179)).toBe('2:59 h');
		});

		it('fasst ab drei Stunden zusammen, statt Rauschen wie "1087:17 h" zu zeigen', () => {
			expect(formatWaitTime(180)).toBe('über 3 Std.');
			expect(formatWaitTime(65237)).toBe('über 3 Std.');
		});
	});

	describe('Wartezeit-Einfärbung (waitVariant)', () => {
		it('ist ok unter 5 Minuten', () => {
			expect(waitVariant(0)).toBe('ok');
			expect(waitVariant(4)).toBe('ok');
		});

		it('ist warn ab 5 Minuten', () => {
			expect(waitVariant(5)).toBe('warn');
			expect(waitVariant(14)).toBe('warn');
		});

		it('ist crit ab 15 Minuten', () => {
			expect(waitVariant(15)).toBe('crit');
			expect(waitVariant(90)).toBe('crit');
		});
	});

	describe('Kurzkennung (shortLineId)', () => {
		it('nimmt die letzten 4 Zeichen der lineId, groß geschrieben', () => {
			expect(shortLineId('550e8400-e29b-41d4-a716-446655440000')).toBe('0000');
			expect(shortLineId('550e8400-e29b-41d4-a716-4466554400ab')).toBe('00AB');
		});

		it('unterscheidet zwei unterschiedliche IDs im Regelfall', () => {
			expect(shortLineId('550e8400-e29b-41d4-a716-446655440001')).not.toBe(
				shortLineId('550e8400-e29b-41d4-a716-446655440002')
			);
		});
	});
});
