import { expect, test, type Page } from './fixtures';

/**
 * Backlog-Idee, hands-on gemeldet (2026-08-08): "als weitere komponente des
 * tools könnte man einen boadcast chat einbauen um nachrichten an alle zu
 * senden. die haben dann eine inbox und können diese lesen." Echter Klicker
 * über zwei getrennte Browser-Kontexte (= zwei Geräte), damit sowohl das
 * Senden als auch die geräte-lokale Ungelesen-Markierung beim Empfänger
 * abgedeckt sind.
 */

async function loginAsBedienung(page: Page, name: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: name });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

test('Broadcast-Nachricht kommt auf einem zweiten Gerät an und markiert sich dort als ungelesen', async ({ browser }) => {
	const message = `Pommes sind aus (${Date.now()})`;

	const senderCtx = await browser.newContext();
	const sender = await senderCtx.newPage();
	await loginAsBedienung(sender, 'Christoph');

	await sender.getByRole('button', { name: 'Menü' }).click();
	// `.messages-row` statt eines Rollen-/Namens-Locators (hands-on-Regression
	// gefunden, 2026-08-08): seit dem neuen direkten Nachrichten-Icon in der
	// Bedienung (MessagesButton.svelte, "immer ganz links") gibt es zwei
	// Buttons mit "Nachrichten" im zugänglichen Namen gleichzeitig sichtbar --
	// die CSS-Klasse bleibt eindeutig. (SettingsSheet.svelte, 2026-09-01:
	// alle drei Menüzeilen teilen sich jetzt `.menu-row`, `.messages-row`
	// bleibt die zusätzliche, eindeutige Kennung nur der Nachrichten-Zeile.)
	await sender.locator('.messages-row').click();
	await sender.getByLabel('Nachricht', { exact: true }).fill(message);
	await sender.getByRole('button', { name: 'Senden' }).click();
	await expect(sender.getByText(message)).toBeVisible();
	await sender.getByRole('button', { name: 'Nachrichten schließen' }).click();

	// Zweiter Kontext = eigenes Gerät (eigenes localStorage, "noch nie
	// geöffnet") -- muss die Nachricht per SSE nachladen und als ungelesen
	// markieren, ohne dass irgendetwas manuell aktualisiert wird.
	const receiverCtx = await browser.newContext();
	const receiver = await receiverCtx.newPage();
	await loginAsBedienung(receiver, 'Hermine');

	const menuButton = receiver.getByRole('button', { name: 'Menü' });
	await expect(menuButton.locator('.unread-dot')).toBeVisible({ timeout: 10000 });

	await menuButton.click();
	const messagesEntry = receiver.locator('.messages-row');
	await expect(messagesEntry.locator('.badge')).toBeVisible();
	await messagesEntry.click();
	// Der Dev-Fest-Seed sammelt über wiederholte Testläufe weitere
	// "Christoph"-Nachrichten an -- auf die konkrete, eindeutige Nachricht
	// scopen statt global nach dem Absendernamen zu suchen.
	const ownMessage = receiver.locator('.message', { hasText: message });
	await expect(ownMessage).toBeVisible();
	await expect(ownMessage.locator('.sender')).toHaveText('Christoph');
	await receiver.getByRole('button', { name: 'Nachrichten schließen' }).click();

	// Inbox war offen -> als gelesen markiert, der Punkt auf dem Menü-Icon
	// verschwindet wieder, ohne dass die Nachricht selbst verschwunden ist.
	await expect(menuButton.locator('.unread-dot')).not.toBeVisible();

	await senderCtx.close();
	await receiverCtx.close();
});
