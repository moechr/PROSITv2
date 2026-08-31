import net from 'node:net';
import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Deckt den serverseitigen Druck-Spooler ab (Ebene 8,
 * Druckserver-Architektur, hands-on gefragt 2026-08-10: "es kann entweder
 * der server selbst als spooler für den drucker sein (vorallem
 * netzwerkdrucker)").
 *
 * Der Test startet einen **Fake-Drucker**: ein TCP-Server, der genau das tut,
 * was ein Netzwerk-Bondrucker auf Port 9100 tut -- Verbindung annehmen, Bytes
 * schlucken, nichts zurücksenden. Damit ist der komplette Weg prüfbar --
 * Verkauf an der POS-Kasse -> Job -> Spooler -> echte TCP-Bytes -- ohne
 * Hardware.
 *
 * Wichtigster Unterschied zum 'manual'-Modus (siehe
 * pos-kasse-abholscheine.spec.ts): hier bestätigt NIEMAND den Job von Hand,
 * er muss von selbst aus der Warteschlange verschwinden.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT_A = 'Radler 0,5l';

let createdInstanceIds: string[] = [];

async function setEventPatch(request: APIRequestContext, patch: Record<string, unknown>) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, ...patch } });
}

async function createPrintInstance(request: APIRequestContext, name: string): Promise<string> {
	const res = await request.post(`${API_BASE}/print-instances`, { data: { name } });
	const id = (await res.json()).id;
	createdInstanceIds.push(id);
	return id;
}

/**
 * Der Fake-Drucker lauscht auf 127.0.0.1 -- der Server läuft im selben
 * Testlauf auf demselben Rechner, das genügt. `waitForData` wartet explizit
 * auf empfangene Bytes, statt sich auf ein Timing zu verlassen.
 */
async function startFakePrinter() {
	const chunks: Buffer[] = [];
	let onData: (() => void) | null = null;
	const server = net.createServer((socket) => {
		socket.on('data', (chunk) => {
			chunks.push(chunk);
			onData?.();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const port = (server.address() as net.AddressInfo).port;
	return {
		port,
		waitForData: (timeoutMs = 15000) =>
			new Promise<Buffer>((resolve, reject) => {
				if (chunks.length > 0) return resolve(Buffer.concat(chunks));
				const timer = setTimeout(() => reject(new Error('Fake-Drucker hat nichts empfangen')), timeoutMs);
				onData = () => {
					clearTimeout(timer);
					resolve(Buffer.concat(chunks));
				};
			}),
		close: () => new Promise<void>((resolve) => server.close(() => resolve()))
	};
}

test.afterEach(async ({ request }) => {
	await setEventPatch(request, { direktverkaufEnabled: false, posKasseReceiptMode: 'aus', posKassePrintInstanceId: null });
	for (const id of createdInstanceIds) await request.delete(`${API_BASE}/print-instances/${id}`).catch(() => {});
	createdInstanceIds = [];
});

test('Netzwerkdrucker: der Server druckt den Abholschein von selbst, ohne manuelles Bestätigen', async ({
	page,
	request
}) => {
	const printer = await startFakePrinter();
	try {
		const instanceId = await createPrintInstance(request, 'Netzwerk-Testdrucker (e2e)');
		await request.patch(`${API_BASE}/print-instances/${instanceId}`, {
			data: { transport: 'network', host: '127.0.0.1', port: printer.port }
		});
		await setEventPatch(request, {
			direktverkaufEnabled: true,
			posKasseReceiptMode: 'einzelbon',
			posKassePrintInstanceId: instanceId
		});

		// Verkauf an der POS-Kasse -- derselbe Weg wie in direktverkauf.spec.ts.
		await page.goto('/');
		await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL('**/tables');
		await page.getByRole('button', { name: 'Menü' }).click();
		await page.getByRole('link', { name: 'POS-Kasse', exact: true }).click();
		await page.waitForURL('**/kasse');
		await page.getByRole('button', { name: PRODUCT_A, exact: true }).click();
		await page.getByRole('button', { name: /^Kassieren/ }).click();
		await page.locator('.ticket-hint').waitFor({ timeout: 10000 });
		await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
		await expect(page.getByRole('heading', { name: /^Bon Nr\./ })).toBeVisible({ timeout: 10000 });

		// Der Drucker hat die Bytes tatsächlich bekommen -- ohne dass irgendwo
		// "als gedruckt bestätigen" geklickt wurde.
		const received = await printer.waitForData();
		expect(received.toString('latin1')).toContain(PRODUCT_A);

		// ...und die Warteschlange ist daraufhin von selbst leer.
		await expect
			.poll(
				async () => {
					const jobs = await request
						.get(`${API_BASE}/print-instances/${instanceId}/next-jobs`)
						.then((r) => r.json());
					return jobs.jobs.length;
				},
				{ timeout: 10000 }
			)
			.toBe(0);

		// Lebenszeichen ist gesetzt, kein Fehler hängen geblieben.
		const instances = await request.get(`${API_BASE}/print-instances`).then((r) => r.json());
		const instance = instances.printInstances.find((i: { id: string }) => i.id === instanceId);
		expect(instance.lastSeenAt).not.toBeNull();
		expect(instance.lastError).toBeNull();
	} finally {
		await printer.close();
	}
});

test('Netzwerkdrucker aus: Job bleibt erhalten und der Fehler steht in der Verwaltung', async ({ page, request }) => {
	// Ein Port, auf dem garantiert nichts lauscht -- simuliert einen
	// ausgeschalteten oder falsch konfigurierten Drucker.
	const printer = await startFakePrinter();
	const deadPort = printer.port;
	await printer.close();

	const instanceId = await createPrintInstance(request, 'Toter-Testdrucker (e2e)');
	await request.patch(`${API_BASE}/print-instances/${instanceId}`, {
		data: { transport: 'network', host: '127.0.0.1', port: deadPort }
	});
	await setEventPatch(request, {
		direktverkaufEnabled: true,
		posKasseReceiptMode: 'einzelbon',
		posKassePrintInstanceId: instanceId
	});

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'POS-Kasse', exact: true }).click();
	await page.waitForURL('**/kasse');
	await page.getByRole('button', { name: PRODUCT_A, exact: true }).click();
	await page.getByRole('button', { name: /^Kassieren/ }).click();
	await page.locator('.ticket-hint').waitFor({ timeout: 10000 });
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: /^Bon Nr\./ })).toBeVisible({ timeout: 10000 });

	// Der Fehler taucht auf -- und der Job ist NICHT verloren, sondern wartet
	// weiter (ein ausgeschalteter Drucker soll nachdrucken, sobald er da ist).
	await expect
		.poll(
			async () => {
				const instances = await request.get(`${API_BASE}/print-instances`).then((r) => r.json());
				return instances.printInstances.find((i: { id: string }) => i.id === instanceId)?.lastError ?? null;
			},
			{ timeout: 10000 }
		)
		.not.toBeNull();

	const jobs = await request.get(`${API_BASE}/print-instances/${instanceId}/next-jobs`).then((r) => r.json());
	expect(jobs.jobs.length).toBe(1);

	// Und die Verwaltung zeigt den Fehler auch an.
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Drucker' }).click();
	const row = page.locator('.instance-item', {
		has: page.locator('.instance-row', { hasText: 'Toter-Testdrucker (e2e)' })
	});
	await expect(row.locator('.status-error')).toBeVisible({ timeout: 8000 });
});
