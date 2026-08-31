import { expect, test } from './fixtures';

/**
 * Deckt Export/Import der Event-Konfiguration ab (Ebene 11, hands-on
 * gemeldet, 2026-08-08: "der import/export von speisekarten sollte auch
 * möglich sein... generell ein datenformat für backups definieren"). Der
 * echte Erfolgspfad (Import ersetzt tatsächlich alles) ist bereits serverseitig
 * über einen isolierten Test-Event abgedeckt (apps/server/src/backup/
 * backup.test.ts) -- hier nur, was sich sinnvoll gegen die geteilte,
 * NIE zurückgesetzte Dev-DB testen lässt, ohne deren echte Bestellhistorie
 * zu riskieren: der Download selbst, und dass der serverseitige
 * "hat schon Bestellungen"-Schutz beim Import-Versuch tatsächlich greift
 * (Dev-Fest hat durch die ganze Session reichlich Bestellhistorie).
 */

const API_BASE = 'http://localhost:3000';

test('Sicherung: Export lädt eine gültige Konfigurationsdatei herunter, Import wird bei bestehender Bestellhistorie abgelehnt', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Sicherung' }).click();
	await page.waitForURL('**/verwaltung/sicherung');

	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Exportieren' }).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toMatch(/^prosit-event-config-.+\.json$/);

	const stream = await download.createReadStream();
	const chunks: Buffer[] = [];
	for await (const chunk of stream!) chunks.push(chunk as Buffer);
	const exported = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
	expect(exported.format).toBe('prosit-event-config');
	expect(Array.isArray(exported.products)).toBe(true);
	expect(exported.products.length).toBeGreaterThan(0);

	// Import-Versuch mit genau dieser Datei gegen dasselbe (schon lange
	// bebuchte) Dev-Fest -- der Server muss das hart ablehnen, ohne dass
	// irgendetwas an den echten Daten verändert wird.
	page.once('dialog', (dialog) => dialog.accept());
	await page.setInputFiles('input[type="file"]', {
		name: 'export.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(exported))
	});
	await page.getByRole('button', { name: 'Importieren (ersetzt alles)' }).click();
	await expect(page.getByText(/hat bereits Bestellungen/)).toBeVisible({ timeout: 10000 });

	// Bestellhistorie unangetastet -- derselbe Endpunkt liefert immer noch dieselbe Produktzahl.
	const stillThere = await page.request.get(`${API_BASE}/products`).then((r) => r.json());
	expect(stillThere.products.length).toBe(exported.products.length);
});

/**
 * Vollständige DB-Sicherung per `pg_dump` (backup/databaseDump.ts) --
 * dieser Dev-/CI-Host hat keinen PostgreSQL-Client installiert (Postgres
 * läuft nur containerisiert), deckt hier also bewusst nur den erwarteten,
 * geprüften Fehlerpfad ab ("pg_dump fehlt" -- klare Meldung statt kaputter
 * Download). Der Erfolgspfad (echter Dump, korrekt gestreamt) wurde separat
 * manuell in einem node:20-alpine-Container mit installiertem
 * `postgresql17-client` gegen den echten Postgres-Container verifiziert --
 * genau die Umgebung, die apps/server/Dockerfile für die echten
 * Deployments auch tatsächlich bereitstellt.
 */
test('Sicherung: vollständige DB-Sicherung zeigt eine klare Fehlermeldung, wenn pg_dump auf dem Server fehlt', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Sicherung' }).click();
	await page.waitForURL('**/verwaltung/sicherung');

	await page.getByRole('button', { name: 'Datenbank-Sicherung herunterladen' }).click();
	await expect(page.getByText(/pg_dump ist auf diesem System nicht installiert/)).toBeVisible({ timeout: 10000 });
});

/**
 * Wiederherstellung über den Browser (hands-on gewünscht, 2026-08-18) --
 * siehe apps/server/src/backup/databaseRestore.ts. Wie beim Konfigurations-
 * Import oben lässt sich der ECHTE Erfolgspfad nicht gegen die geteilte,
 * langjährig bebuchte Dev-DB testen (der Server lehnt jeden Restore-Versuch
 * hier zurecht ab). Deckt deshalb den Sicherheits-Schutz selbst ab: Der
 * bloße Versuch, gegen ein System mit Bestellhistorie wiederherzustellen,
 * muss hart scheitern -- unabhängig vom Dateiinhalt, die Prüfung läuft VOR
 * dem eigentlichen Wiederherstellen.
 */
test('Sicherung: Datenbank-Wiederherstellung wird bei bestehender Bestellhistorie abgelehnt, bevor irgendetwas ausgeführt wird', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Sicherung' }).click();
	await page.waitForURL('**/verwaltung/sicherung');

	page.once('dialog', (dialog) => dialog.accept());
	await page.setInputFiles('input[aria-label="Datenbank-Sicherungsdatei"]', {
		name: 'fake-backup.sql',
		mimeType: 'application/sql',
		buffer: Buffer.from('-- kein echter Dump, nur für den Ablehnungspfad')
	});
	await page.getByRole('button', { name: 'Wiederherstellen (ersetzt alles)' }).click();
	await expect(page.getByText(/bereits Bestellungen/)).toBeVisible({ timeout: 10000 });
});

/**
 * Transaktionsprotokoll (hands-on nachgefragt, 2026-08-18, als Reaktion auf
 * das reine Server-Log: "sollten da nicht eher die transaktionen der
 * kellner und stationen geloggt werden?") -- siehe
 * apps/server/src/logging/actionLog.ts. Bestellt hier selbst eine Position
 * und prüft die LETZTE Zeile des heruntergeladenen Protokolls (nicht nur
 * "kommt irgendwo vor" -- das Protokoll läuft über die ganze, lange
 * Testsitzung mit, "Radler 0,5l"/"bestellt" stünden darin ohnehin schon).
 * Playwright läuft hier mit genau einem Worker (siehe playwright.config.ts),
 * kein anderer Test kann also dazwischenschreiben.
 */
test('Sicherung: Transaktionsprotokoll enthält eine Zeile für eine tatsächlich aufgegebene Bestellung', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: /Tisch 1(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Radler 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 15000 });

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Sicherung' }).click();
	await page.waitForURL('**/verwaltung/sicherung');

	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Transaktionsprotokoll herunterladen' }).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toMatch(/^prosit-action-log-.+\.log$/);

	const stream = await download.createReadStream();
	const chunks: Buffer[] = [];
	for await (const chunk of stream!) chunks.push(chunk as Buffer);
	const content = Buffer.concat(chunks).toString('utf-8');
	const lines = content.trim().split('\n').filter(Boolean);
	expect(lines.length).toBeGreaterThan(0);
	expect(lines[lines.length - 1]).toContain('bestellt');
	expect(lines[lines.length - 1]).toContain('Radler 0,5l');
});

/**
 * Debug-Log für den Feldbetrieb (hands-on vorgemerkt, 2026-08-17) -- siehe
 * apps/server/src/logging/fileLog.ts. Geprüft wird der Download selbst und
 * dass tatsächlich echte Log-Zeilen drinstehen (nicht nur eine leere
 * Datei) -- der Server hat beim Testlauf längst geloggt (jede Anfrage
 * dieses Tests selbst eingeschlossen).
 */
test('Sicherung: Server-Log lädt eine nichtleere Datei mit echten Log-Zeilen', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Sicherung' }).click();
	await page.waitForURL('**/verwaltung/sicherung');

	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Server-Log herunterladen' }).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toMatch(/^prosit-server-log-.+\.log$/);

	const stream = await download.createReadStream();
	const chunks: Buffer[] = [];
	for await (const chunk of stream!) chunks.push(chunk as Buffer);
	const content = Buffer.concat(chunks).toString('utf-8');
	const lines = content.trim().split('\n').filter(Boolean);
	expect(lines.length).toBeGreaterThan(0);
	// Jede Zeile ist eine eigenständige JSON-Log-Zeile (Pino-Format).
	expect(() => JSON.parse(lines[0])).not.toThrow();
	expect(() => JSON.parse(lines[lines.length - 1])).not.toThrow();
});
