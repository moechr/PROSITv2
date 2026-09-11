import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-11): "Was soll ich mit
 * dem nicht gedruckt icon anfangen? ein retry wird mir nicht möglich sein?"
 *
 * Die Frage war berechtigt. Eine Position kann fertig sein, ohne dass je ein
 * Bon herauskam -- weil zu dem Zeitpunkt kein Drucker zugeordnet war oder der
 * Auftrag zu alt wurde. Beides löst sich NIE von selbst auf, und der
 * bisherige "Bon drucken"-Weg hilft dort nicht: der schließt die Position ab
 * und scheitert bei einer bereits abgeschlossenen.
 *
 * Geprüft wird deshalb der Ausweg selbst -- am Server, weil dort entschieden
 * wird, ob wirklich ein neuer Druckauftrag entsteht.
 */

const API_BASE = 'http://localhost:3000';

/** Ein echter Tisch aus dem Sitzplan -- `/tables/overview` liefert die Daten unter `overview`, nicht als flache Map. */
async function anyTableId(request: APIRequestContext): Promise<string> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const table = rooms.flatMap((r: { tables: { id: string }[] }) => r.tables)[0];
	expect(table, 'Test braucht mindestens einen Tisch').toBeTruthy();
	return table.id;
}

async function stationOf(request: APIRequestContext, name: string) {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	const station = stations.find((s: { name: string }) => s.name === name);
	expect(station, `Ausgabestelle "${name}" fehlt`).toBeTruthy();
	return station as { id: string; name: string; printInstanceId: string | null };
}

test('Nachdruck einer abgeschlossenen Position erzeugt einen neuen Druckauftrag, ohne den Status zu ändern', async ({
	request
}) => {
	const theke = await stationOf(request, 'Theke');
	const originalPrinter = theke.printInstanceId;

	const instance = await request
		.post(`${API_BASE}/print-instances`, { data: { name: `e2e-nachdruck-${Date.now()}` } })
		.then((r) => r.json());

	try {
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, { data: { printInstanceId: instance.id } });

		// Eine frische Position anlegen und abschließen -- danach ist sie
		// 'fertig' und hat genau einen Druckauftrag.
		const tableId = await anyTableId(request);
		const products = await request.get(`${API_BASE}/products`).then((r) => r.json());
		const product = products.products.find((p: { name: string }) => p.name === 'Radler 0,5l');

		const orderId = crypto.randomUUID();
		const lineId = crypto.randomUUID();
		await request.post(`${API_BASE}/orders`, {
			data: {
				id: orderId,
				tableId,
				waiterName: 'e2e',
				lines: [{ id: lineId, productId: product.id, name: product.name, price: product.price, qty: 1 }]
			}
		});
		await request.post(`${API_BASE}/order-lines/${lineId}/print`, { data: { scope: 'all' } });

		// Den Zettel vom Abschließen als gedruckt bestätigen, wie es der
		// Druck-Agent täte. Seit 2026-09-06 gibt es bewusst KEINEN zweiten
		// Auftrag, solange der erste noch wartet (hands-on: "es werden aber die
		// bons wiederholt gedruckt", siehe enqueueReprint) -- ohne diese
		// Bestätigung prüfte der Test den Ungeduld-Fall statt des Nachdrucks
		// und scheiterte seitdem an genau diesem gewollten Schutz (2026-09-11
		// bemerkt, gegen den unveränderten Server nachgestellt).
		const ersterZettel = await request
			.get(`${API_BASE}/print-instances/${instance.id}/next-jobs`)
			.then((r) => r.json())
			.then((b) => b.jobs as { id: string }[]);
		for (const job of ersterZettel) await request.delete(`${API_BASE}/print-jobs/${job.id}`);

		const jobsBefore = await request
			.get(`${API_BASE}/print-instances/${instance.id}/next-jobs`)
			.then((r) => r.json())
			.then((b) => b.jobs.length);

		// Der eigentliche Punkt: erneut einreihen, ohne den Status anzufassen.
		const res = await request.post(`${API_BASE}/order-lines/${lineId}/reprint`);
		expect(res.ok(), await res.text()).toBe(true);
		expect((await res.json()).enqueued).toBe(1);

		const jobsAfter = await request
			.get(`${API_BASE}/print-instances/${instance.id}/next-jobs`)
			.then((r) => r.json())
			.then((b) => b.jobs.length);
		expect(jobsAfter).toBe(jobsBefore + 1);

		// Und die Position bleibt abgeschlossen -- der Nachdruck holt sie nicht
		// zurück in die Arbeit.
		// `/open-lines` liefert ein Array, kein Objekt mit `lines`.
		const openLines: { line: { lineId: string; status: string } }[] = await request
			.get(`${API_BASE}/stations/${theke.id}/open-lines`)
			.then((r) => r.json());
		const wiederOffen = openLines.some((l) => l.line.lineId === lineId && l.line.status !== 'fertig');
		expect(wiederOffen).toBe(false);
	} finally {
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, { data: { printInstanceId: originalPrinter } });
		await request.delete(`${API_BASE}/print-instances/${instance.id}`);
	}
});

test('Nachdruck sagt klar Bescheid, wenn gar kein Drucker zuständig ist', async ({ request }) => {
	const theke = await stationOf(request, 'Theke');
	const originalPrinter = theke.printInstanceId;

	try {
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, { data: { printInstanceId: null } });

		const tableId = await anyTableId(request);
		const products = await request.get(`${API_BASE}/products`).then((r) => r.json());
		const product = products.products.find((p: { name: string }) => p.name === 'Radler 0,5l');

		const lineId = crypto.randomUUID();
		await request.post(`${API_BASE}/orders`, {
			data: {
				id: crypto.randomUUID(),
				tableId,
				waiterName: 'e2e',
				lines: [{ id: lineId, productId: product.id, name: product.name, price: product.price, qty: 1 }]
			}
		});
		await request.post(`${API_BASE}/order-lines/${lineId}/print`, { data: { scope: 'all' } });

		// Ohne Rückmeldung würde man vor dem Drucker stehen und warten -- die
		// Antwort muss den Grund nennen.
		const res = await request.post(`${API_BASE}/order-lines/${lineId}/reprint`);
		expect(res.status()).toBe(409);
		expect((await res.json()).message).toMatch(/kein Drucker/i);
	} finally {
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, { data: { printInstanceId: originalPrinter } });
	}
});
