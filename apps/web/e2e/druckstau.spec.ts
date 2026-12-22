import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Hängende Druckaufträge aus der Verwaltung löschen (Festtag-Tests
 * 2026-12-19). Den Druck-Agenten spielt der Test selbst über die API, der
 * Weg Verwaltung → Server → Agent → Verwaltung ist damit echt.
 */
const API = 'http://localhost:3000';

async function zurVerwaltung(page: Page): Promise<string> {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	const antwort = page.waitForResponse((r) => r.url().endsWith('/login') && r.request().method() === 'POST');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	const { token } = (await (await antwort).json()) as { token: string };
	await page.waitForURL('**/verwaltung');
	return token;
}

test('Warteschlange am Rechner: Anzahl sehen, leeren, Ergebnis sehen', async ({ page, request }) => {
	const token = await zurVerwaltung(page);
	const verwaltung = { headers: { authorization: `Bearer ${token}` } };
	const name = `Stau ${randomUUID().slice(0, 6)}`;
	const { id } = await (await request.post(`${API}/print-instances`, { ...verwaltung, data: { name } })).json();
	let agentId = '';
	try {
		await request.patch(`${API}/print-instances/${id}`, { ...verwaltung, data: { transport: 'agent', host: null, port: null } });
		const { code } = await (await request.post(`${API}/print-agents/pairing-code`, verwaltung)).json();
		const agent = await (await request.post(`${API}/print-agents/pair`, { data: { code, name: `Agent ${name}` } })).json();
		agentId = agent.agentId;
		const melden = async (meldung: object) =>
			(
				await request.post(`${API}/print-agents/me/queues`, {
					headers: { authorization: `Bearer ${agent.token}` },
					data: { queues: [{ printInstanceId: id, ...meldung }] }
				})
			).json();
		await melden({ jobs: 109 });

		await page.goto('/verwaltung#drucker');
		await page.reload();
		const karte = page.locator('li', { hasText: name }).filter({ has: page.getByRole('combobox') }).first();
		await expect(karte.getByText('109 im Rechner am Drucker')).toBeVisible();

		page.once('dialog', (d) => {
			expect(d.message()).toContain('109 Aufträge');
			void d.accept();
		});
		await karte.getByRole('button', { name: 'Warteschlange am Rechner leeren (109)' }).click();
		await expect(karte.getByText(/leert seine Warteschlange/)).toBeVisible();

		const { leeren } = await melden({ jobs: 109 });
		expect(leeren).toHaveLength(1);
		await melden({ jobs: 0, geleert: { auftrag: leeren[0].auftrag, entfernt: 109, uebrig: 0, fehler: null } });
		await expect(karte.getByText('Warteschlange am Rechner geleert (109 entfernt).')).toBeVisible({ timeout: 8000 });
		await expect(karte.getByRole('button', { name: /Warteschlange am Rechner leeren/ })).toHaveCount(0);
	} finally {
		if (agentId) await request.delete(`${API}/print-agents/${agentId}`, verwaltung);
		await request.delete(`${API}/print-instances/${id}`, verwaltung);
	}
});

test('Ungedruckte Bons löschen: Rückfrage mit Anzahl, Abbrechen lässt alles stehen', async ({ page, request }) => {
	const token = await zurVerwaltung(page);
	const verwaltung = { headers: { authorization: `Bearer ${token}` } };
	const name = `Stau ${randomUUID().slice(0, 6)}`;
	const { id } = await (await request.post(`${API}/print-instances`, { ...verwaltung, data: { name } })).json();
	try {
		// Echte Aufträge bräuchten eine Bestellung samt Ausgabestelle; das
		// Löschen selbst prüft der Servertest (druckstau.test.ts). Hier zählt,
		// dass die Oberfläche fragt und den Aufruf richtig schickt.
		let geloescht = false;
		await page.route('**/print-instances', async (route) => {
			if (route.request().method() !== 'GET') return route.continue();
			const antwort = await route.fetch();
			const daten = await antwort.json();
			for (const i of daten.printInstances) if (i.id === id && !geloescht) Object.assign(i, { pendingJobs: 4, expiredJobs: 3 });
			await route.fulfill({ response: antwort, json: daten });
		});
		const aufrufe: string[] = [];
		await page.route(`**/print-instances/${id}/jobs?*`, async (route) => {
			aufrufe.push(route.request().url());
			const antwort = await route.fetch();
			geloescht = true;
			await route.fulfill({ response: antwort });
		});

		await page.goto('/verwaltung#drucker');
		await page.reload();
		const knopf = page.getByRole('button', { name: 'Ungedruckte Bons löschen (7)' });
		page.once('dialog', (d) => void d.dismiss());
		await knopf.click();
		await expect(knopf).toBeEnabled();
		expect(aufrufe).toEqual([]);

		const vorher = Date.now();
		page.once('dialog', (d) => {
			expect(d.message()).toContain('7 ungedruckte Bons');
			void d.accept();
		});
		await knopf.click();
		await expect(knopf).toHaveCount(0);
		expect(aufrufe).toHaveLength(1);
		const bis = Number(new URL(aufrufe[0]).searchParams.get('bis'));
		expect(Math.abs(bis - vorher)).toBeLessThan(10_000);
	} finally {
		await request.delete(`${API}/print-instances/${id}`, verwaltung);
	}
});
