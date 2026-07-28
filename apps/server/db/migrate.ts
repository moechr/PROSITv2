import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Schlanker Eigenbau-Runner statt eines externen Migrationsframeworks —
 * passt zur "Einfachheit statt Dauerpflege-Aufwand"-Linie aus dem
 * Tech-Stack-Kapitel. Trackt angewendete Dateien in schema_migrations,
 * wendet neue *.sql-Dateien aus diesem Ordner in Namensreihenfolge an,
 * jede in ihrer eigenen Transaktion.
 */

const migrationsDir = dirname(fileURLToPath(import.meta.url)) + '/migrations';

async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) {
		throw new Error('DATABASE_URL ist nicht gesetzt.');
	}

	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		await pool.query(
			`create table if not exists schema_migrations (
				filename text primary key,
				applied_at timestamptz not null default now()
			)`
		);

		const applied = new Set(
			(await pool.query<{ filename: string }>('select filename from schema_migrations')).rows.map(
				(r) => r.filename
			)
		);

		const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

		for (const file of files) {
			if (applied.has(file)) continue;

			const sql = await readFile(join(migrationsDir, file), 'utf8');
			const client = await pool.connect();
			try {
				await client.query('begin');
				await client.query(sql);
				await client.query('insert into schema_migrations (filename) values ($1)', [file]);
				await client.query('commit');
				console.log(`angewendet: ${file}`);
			} catch (err) {
				await client.query('rollback');
				throw new Error(`Migration ${file} fehlgeschlagen: ${(err as Error).message}`, { cause: err });
			} finally {
				client.release();
			}
		}
	} finally {
		await pool.end();
	}
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
