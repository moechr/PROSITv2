import pg from 'pg';

let pool: pg.Pool | undefined;

/** Lazy statt Modul-Top-Level, damit Tests einen anderen DATABASE_URL setzen können, bevor der Pool entsteht. */
export function getPool(): pg.Pool {
	if (!pool) {
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) {
			throw new Error('DATABASE_URL ist nicht gesetzt.');
		}
		pool = new pg.Pool({ connectionString: databaseUrl });
	}
	return pool;
}

export async function closePool(): Promise<void> {
	if (pool) {
		await pool.end();
		pool = undefined;
	}
}
