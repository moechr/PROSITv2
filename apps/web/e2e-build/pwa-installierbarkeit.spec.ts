import { expect, test } from '@playwright/test';
import { warteAufServiceWorker } from './pwa-helfer.js';

/**
 * "Zum Startbildschirm hinzufügen" ist der vorgesehene Weg auf die Geräte
 * (Ebene 9) -- ohne Icon bietet Chrome ihn gar nicht erst an.
 *
 * Das Manifest verwies auf icon-192.png und icon-512.png, die es im Repo
 * nie gab: beide 404 (2026-08-12 im echten Build entdeckt; im Dev-Server
 * wird überhaupt kein Manifest ausgeliefert, dort konnte das nicht
 * auffallen).
 */

/** Breite/Höhe direkt aus dem IHDR-Block der PNG-Datei -- ohne Bildbibliothek. */
function pngGroesse(daten: Buffer): { breite: number; hoehe: number } {
	const signatur = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	expect(daten.subarray(0, 8).equals(signatur), 'Datei ist kein PNG').toBe(true);
	return { breite: daten.readUInt32BE(16), hoehe: daten.readUInt32BE(20) };
}

test('Das Manifest ist erreichbar und alle darin verwiesenen Icons existieren wirklich', async ({ request }) => {
	const antwort = await request.get('/manifest.webmanifest');
	expect(antwort.status()).toBe(200);
	const manifest = JSON.parse(await antwort.text());

	expect(manifest.name).toBeTruthy();
	expect(manifest.start_url).toBeTruthy();
	expect(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'Manifest ohne Icons').toBe(true);

	for (const icon of manifest.icons as { src: string; sizes: string }[]) {
		const datei = await request.get(new URL(icon.src, 'http://localhost:4173/manifest.webmanifest').pathname);
		expect(datei.status(), `Icon ${icon.src} fehlt`).toBe(200);
		const [breite, hoehe] = icon.sizes.split('x').map(Number);
		expect(pngGroesse(await datei.body()), `Icon ${icon.src} hat nicht die angegebene Größe`).toEqual({
			breite,
			hoehe
		});
	}

	// Chromes Schwelle für das Installationsangebot.
	const groesstes = Math.max(...(manifest.icons as { sizes: string }[]).map((i) => Number(i.sizes.split('x')[0])));
	expect(groesstes, 'kein Icon ab 192 px -- Chrome bietet die Installation dann nicht an').toBeGreaterThanOrEqual(192);
});

test('iOS bekommt ein Startbildschirm-Icon (apple-touch-icon)', async ({ page, request }) => {
	// iOS liest die Manifest-Icons nicht. Ohne dieses Tag landet auf dem iPad
	// ein Screenshot der Seite als "Icon".
	await page.goto('/');
	const href = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
	expect(href, 'kein apple-touch-icon im HTML').toBeTruthy();
	expect((await request.get(href!)).status()).toBe(200);
});

test('Der Service Worker wird ausgeliefert und übernimmt die Seite', async ({ page }) => {
	await page.goto('/');
	await warteAufServiceWorker(page);
	// `ready` allein sagt nur "irgendein Worker ist aktiv" -- entscheidend ist,
	// dass er die laufende Seite auch kontrolliert (clientsClaim). Ohne das
	// griffe er erst beim übernächsten Start, und genau dazwischen liegt der
	// Fall, für den er da ist.
	const skript = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null);
	expect(skript).toContain('/sw.js');
});
