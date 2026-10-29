import pg from 'pg';

let pool: pg.Pool | undefined;

/** Lazy statt Modul-Top-Level, damit Tests einen anderen DATABASE_URL setzen können, bevor der Pool entsteht. */
export function getPool(): pg.Pool {
	if (!pool) {
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) {
			throw new Error('DATABASE_URL ist nicht gesetzt.');
		}
		// Wartefrist auf eine freie Verbindung: Ohne sie wartet eine Anfrage bei
		// erschöpftem Pool für immer, und der Server steht, ohne dass ein Fehler
		// auftaucht (Lasttest 2026-10-29, siehe routes/orders.ts). Mit Frist
		// scheitert sie nach 10 s mit 500 -- die Outbox wiederholt, und im Log
		// steht, dass etwas klemmt.
		pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
	}
	return pool;
}

export async function closePool(): Promise<void> {
	if (pool) {
		await pool.end();
		pool = undefined;
	}
}
