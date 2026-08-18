import { expect, test, type APIRequestContext } from '@playwright/test';
import { bearerHeader } from './authHelper';

/**
 * Deckt den Arbeitsbon-Modus samt Storno-Bon ab (hands-on gewünscht,
 * 2026-08-12: "den modus braucht es doch wieder ... bei einer stornierung
 * durch den user soll ein storno bon gedruckt werden. anders kann ein
 * gedruckter bon nicht aus dem workflow geholt werden").
 *
 * Anders als die Unit-Tests in `enqueuePrintJob.test.ts`, die die Einreih-
 * Funktionen direkt aufrufen, prüft das hier die **Verdrahtung**: entsteht
 * der Arbeitsbon wirklich beim Bestellen (bookOrder) und der Storno-Bon
 * wirklich beim Stornieren (cancelLine) -- über die echten Routen.
 */

const API_BASE = 'http://localhost:3000';

async function station(request: APIRequestContext, name: string) {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	return stations.find((s: { name: string }) => s.name === name) as {
		id: string;
		name: string;
		bonMode: string;
		printInstanceId: string | null;
		releaseDelaySeconds: number;
	};
}

async function anyTableId(request: APIRequestContext): Promise<string> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	return rooms.flatMap((r: { tables: { id: string }[] }) => r.tables)[0].id;
}

async function jobsFor(request: APIRequestContext, instanceId: string) {
	const { jobs } = await request.get(`${API_BASE}/print-instances/${instanceId}/next-jobs`).then((r) => r.json());
	return jobs as { id: string; preview: string }[];
}

test('Arbeitsbon entsteht beim Bestellen, Storno-Bon beim Stornieren des gedruckten Bons', async ({ request }) => {
	const theke = await station(request, 'Theke');
	const instance = await request
		.post(`${API_BASE}/print-instances`, { data: { name: `e2e-arbeitsbon-${Date.now()}` } })
		.then((r) => r.json());

	try {
		// Arbeitsbon-Modus, kein Änderungsfenster -- der Zettel soll sofort raus.
		await request.patch(`${API_BASE}/stations/${theke.id}`, {
			data: { name: theke.name, bonMode: 'eingang', releaseDelaySeconds: 0 }
		});
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, { data: { printInstanceId: instance.id } });

		const products = await request.get(`${API_BASE}/products`).then((r) => r.json());
		const product = products.products.find((p: { name: string }) => p.name === 'Radler 0,5l');
		const lineId = crypto.randomUUID();

		expect(await jobsFor(request, instance.id), 'Drucker war nicht leer').toHaveLength(0);

		// NUR bestellen -- nichts abschließen.
		await request.post(`${API_BASE}/orders`, {
			headers: await bearerHeader(request),
			data: {
				id: crypto.randomUUID(),
				tableId: await anyTableId(request),
				waiterName: 'e2e',
				lines: [{ id: lineId, productId: product.id, name: product.name, price: product.price, qty: 1 }]
			}
		});

		const nachBestellung = await jobsFor(request, instance.id);
		expect(nachBestellung, 'Arbeitsbon kam beim Bestellen nicht').toHaveLength(1);
		expect(nachBestellung[0].preview).not.toContain('STORNO');

		// Druck bestätigen -- ab jetzt hängt der Zettel in der Küche und
		// verschwindet nicht mehr dadurch, dass jemand am Handy storniert.
		await request.delete(`${API_BASE}/print-jobs/${nachBestellung[0].id}`);
		expect(await jobsFor(request, instance.id)).toHaveLength(0);

		await request.post(`${API_BASE}/order-lines/${lineId}/cancel`);

		const nachStorno = await jobsFor(request, instance.id);
		expect(nachStorno, 'Storno-Bon kam nicht').toHaveLength(1);
		expect(nachStorno[0].preview, 'Storno ist auf dem Zettel nicht erkennbar').toContain('STORNO');
	} finally {
		await request.patch(`${API_BASE}/stations/${theke.id}`, {
			data: { name: theke.name, bonMode: theke.bonMode, releaseDelaySeconds: theke.releaseDelaySeconds }
		});
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, {
			data: { printInstanceId: theke.printInstanceId }
		});
		await request.delete(`${API_BASE}/print-instances/${instance.id}`);
	}
});

test('Storno im Änderungsfenster zieht den Bon zurück, statt einen Storno-Bon zu drucken', async ({ request }) => {
	// Sonst folgte auf jeden Storno in der Frist erst ein Bon und dann ein
	// Widerruf -- zwei Zettel für etwas, das nie jemand gesehen hat.
	const theke = await station(request, 'Theke');
	const instance = await request
		.post(`${API_BASE}/print-instances`, { data: { name: `e2e-fenster-${Date.now()}` } })
		.then((r) => r.json());

	try {
		await request.patch(`${API_BASE}/stations/${theke.id}`, {
			data: { name: theke.name, bonMode: 'eingang', releaseDelaySeconds: 300 }
		});
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, { data: { printInstanceId: instance.id } });

		const products = await request.get(`${API_BASE}/products`).then((r) => r.json());
		const product = products.products.find((p: { name: string }) => p.name === 'Radler 0,5l');
		const lineId = crypto.randomUUID();

		await request.post(`${API_BASE}/orders`, {
			headers: await bearerHeader(request),
			data: {
				id: crypto.randomUUID(),
				tableId: await anyTableId(request),
				waiterName: 'e2e',
				lines: [{ id: lineId, productId: product.id, name: product.name, price: product.price, qty: 1 }]
			}
		});

		// Der Auftrag existiert, darf aber noch nicht heraus.
		expect(await jobsFor(request, instance.id), 'Bon ging trotz Änderungsfenster raus').toHaveLength(0);

		await request.post(`${API_BASE}/order-lines/${lineId}/cancel`);
		expect(await jobsFor(request, instance.id), 'nach dem Storno liegt noch etwas an').toHaveLength(0);
	} finally {
		await request.patch(`${API_BASE}/stations/${theke.id}`, {
			data: { name: theke.name, bonMode: theke.bonMode, releaseDelaySeconds: theke.releaseDelaySeconds }
		});
		await request.patch(`${API_BASE}/stations/${theke.id}/print-instance`, {
			data: { printInstanceId: theke.printInstanceId }
		});
		await request.delete(`${API_BASE}/print-instances/${instance.id}`);
	}
});
