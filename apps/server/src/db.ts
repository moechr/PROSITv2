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
		// Eine ruhende Verbindung im Pool bricht weg, wenn die Datenbank neu
		// startet oder kurz nicht erreichbar ist. Der Pool meldet das als
		// 'error'-Ereignis -- und ohne Zuhörer beendet Node daraufhin den GANZEN
		// Prozess. Im Lasttest (2026-10-29) überlebte der Server so einen
		// 20-Sekunden-Ausfall der Datenbank nicht und blieb tot, obwohl die
		// Datenbank längst wieder lief. Der Pool verwirft die kaputte Verbindung
		// selbst und baut bei Bedarf eine neue auf; hier ist nur zu protokollieren.
		pool.on('error', (err) => console.error('[db] Ruhende Datenbankverbindung verloren:', err.message));
		// Dasselbe gilt für eine Verbindung, die eine Anfrage gerade ausgeliehen
		// hat: Der Pool hört dann nicht mehr auf ihr 'error'-Ereignis, und bricht
		// sie zwischen zwei Abfragen einer Transaktion weg, stirbt der Prozess
		// ebenso (zweiter Langlauf, 2026-10-29). Die Anfrage merkt es an ihrer
		// nächsten Abfrage, und beim Zurückgeben verwirft der Pool die
		// Verbindung; hier ist nur dafür zu sorgen, dass jemand zuhört. Nur für
		// ausgeliehene protokollieren -- ruhende meldet schon der Pool oben.
		pool.on('connect', (client) =>
			client.on('error', (err) => {
				if (client.listenerCount('error') === 1) console.error('[db] Ausgeliehene Datenbankverbindung verloren:', err.message);
			})
		);
	}
	return pool;
}

export async function closePool(): Promise<void> {
	if (pool) {
		await pool.end();
		pool = undefined;
	}
}
