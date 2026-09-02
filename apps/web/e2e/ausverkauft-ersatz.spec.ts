import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Deckt den Ausweg aus "ausverkauft" ab (hands-on gewünscht, 2026-08-13):
 * "die ausverkauft meldung sollte anstelle entfernen und ok noch eine bessere
 * option der resolution des problems haben ... Storno des einzelnen artikels
 * soll möglich sein und ein ersatzartikel soll - wenn möglich - der selben
 * bestellung zugeordnet werden können."
 *
 * Der Kern ist das Wort **derselben**: als zweite Bestellung wäre der Ersatz
 * für die Ausgabe ein zweiter Vorgang für denselben Tisch und der Bezug zum
 * Ersetzten wäre weg. Der Test prüft deshalb am Server nach, an welcher
 * Bestellung der Ersatz hängt -- nicht nur, dass die Oberfläche etwas
 * anzeigt.
 */

const API_BASE = 'http://localhost:3000';
const AUSVERKAUFT = 'Pizza Salami';
const ERSATZ = 'Bier 0,5l';
/** Position, die durchgeht -- ohne sie wäre die Bestellung serverseitig unsichtbar. */
const ANKER = 'Wasser 0,5l';

interface AdminProduct {
	id: string;
	name: string;
	categoryId: string | null;
	price: number;
	stock: number | null;
	isPseudo: boolean;
	stationId: string | null;
	ingredientIds: string[];
}

async function produkt(request: APIRequestContext, name: string): Promise<AdminProduct> {
	const { products } = await request.get(`${API_BASE}/products`).then((r) => r.json());
	const gefunden = (products as AdminProduct[]).find((p) => p.name === name);
	expect(gefunden, `Produkt "${name}" fehlt im Seed`).toBeTruthy();
	return gefunden!;
}

async function setzeBestand(request: APIRequestContext, p: AdminProduct, stock: number | null) {
	const { id, ...rest } = p;
	await request.patch(`${API_BASE}/products/${id}`, { data: { ...rest, stock } });
}

let bestandVorher: AdminProduct | null = null;

test.beforeEach(async ({ request }) => {
	bestandVorher = await produkt(request, AUSVERKAUFT);
	// Genau ein Stück: die Kachel ist bestellbar, der Bestand aber sofort
	// erschöpfbar. Der Seed-Bestand ist geteilter Zustand -- selbst
	// herstellen statt darauf hoffen (dieselbe Lehre wie beim
	// Änderungsfenster der Theke).
	await setzeBestand(request, bestandVorher, 1);
});

test.afterEach(async ({ request }) => {
	if (bestandVorher) await setzeBestand(request, bestandVorher, bestandVorher.stock);
});

/**
 * Bildet den echten Ablauf nach: die Bedienung tippt den Artikel, während er
 * noch da ist -- weg ist er erst, wenn der Server die Bestellung bucht (ein
 * anderer Tisch war schneller). Ein von vornherein ausverkaufter Artikel
 * lässt sich gar nicht erst antippen (die Kachel ist gesperrt), damit ließe
 * sich dieser Fall überhaupt nicht herstellen.
 */
async function bestelleUndLassEsAusgehen(
	page: import('@playwright/test').Page,
	request: APIRequestContext,
	produktName: string
) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: 'Stammtisch' }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Eine zweite, unkritische Position dazu: sie wird gebucht und macht die
	// Bestellung serverseitig überhaupt sichtbar (ausverkaufte Positionen
	// blendet /waiters/:name/orders bewusst aus). Zugleich der realistische
	// Fall -- abgelehnt wird fast nie die ganze Bestellung, sondern eine
	// Position daraus.
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`^${ANKER}`) }).click();

	await page.getByRole('tab', { name: 'Pizzen', exact: true }).click();
	// Kein `exact`: bei knappem Bestand trägt die Kachel den Zusatz "nur noch
	// 1×" im Namen -- und knapp ist er hier absichtlich.
	await page.getByRole('button', { name: new RegExp(`^${produktName}`) }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();

	// Jetzt ist er weg -- der Warenkorb weiß davon noch nichts.
	await setzeBestand(request, await produkt(request, produktName), 0);

	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('heading', { name: 'Leider ausverkauft' })).toBeVisible({ timeout: 15000 });
}

interface WaiterOrder {
	id: string;
	lines: { name: string }[];
}

async function bestellungenVon(request: APIRequestContext): Promise<WaiterOrder[]> {
	return request.get(`${API_BASE}/waiters/Christoph/orders`).then((r) => r.json());
}

test('Ausverkauft: Ersatz landet in DERSELBEN Bestellung, nicht in einer zweiten', async ({ page, request }) => {
	await bestelleUndLassEsAusgehen(page, request, AUSVERKAUFT);

	const vorher = await bestellungenVon(request);
	const bestellung = vorher[0];
	expect(bestellung?.lines.map((l) => l.name), 'Ankerposition fehlt').toContain(ANKER);

	// Das Popup im Moment der Ablehnung bietet jetzt den Ausweg an. Gezielt
	// im Alert gesucht: Seit die Karte "Gerade abgeschickt" denselben
	// Knopf ebenfalls anbietet (siehe unten), gibt es ihn zweimal auf der
	// Seite.
	const alert = page.getByRole('alertdialog', { name: 'Leider ausverkauft' });
	await alert.getByRole('button', { name: 'Ersatz wählen' }).click();

	// Innerhalb des Auswahlfensters suchen: dieselben Artikelnamen stehen auch
	// auf der Seite dahinter.
	const auswahl = page.getByRole('region', { name: 'Ersatzartikel wählen' });
	await auswahl.getByLabel('Artikel suchen').fill(ERSATZ);
	await auswahl.getByRole('button', { name: new RegExp(`^${ERSATZ}`) }).click();

	// Auf das SCHLIESSEN DER AUSWAHL warten, nicht auf das Verschwinden der
	// Meldung: die tritt schon beim Öffnen der Auswahl beiseite, ein Test
	// darauf wäre auch grün, wenn nie etwas gebucht wurde (hier
	// hineingelaufen).
	await expect(auswahl).toHaveCount(0, { timeout: 15000 });
	await expect(page.getByRole('heading', { name: 'Leider ausverkauft' })).toHaveCount(0);

	// Der Nachweis am Server: DIESELBE Bestellung trägt den Ersatz, und es ist
	// keine zweite dazugekommen.
	const nachher = await bestellungenVon(request);
	expect(nachher.length, 'Es ist eine zweite Bestellung entstanden').toBe(vorher.length);
	const dieselbe = nachher.find((o) => o.id === bestellung.id);
	expect(dieselbe, 'Ursprüngliche Bestellung nicht mehr auffindbar').toBeTruthy();
	expect(
		dieselbe!.lines.map((l) => l.name),
		'Der Ersatz hängt nicht an derselben Bestellung'
	).toContain(ERSATZ);
});

test('Auch der Ersatz kann ausverkauft sein -- dann bleibt die Aufgabe offen', async ({ page, request }) => {
	// Zweites Produkt ebenfalls leeren: die Ehrlichkeit an dieser Stelle ist
	// der Grund, warum der Ersatz über dieselbe Buchungslogik läuft.
	const zweites = await produkt(request, 'Pizza Margherita');
	await setzeBestand(request, zweites, 0);
	try {
		await bestelleUndLassEsAusgehen(page, request, AUSVERKAUFT);
		await page.getByRole('alertdialog', { name: 'Leider ausverkauft' }).getByRole('button', { name: 'Ersatz wählen' }).click();
		const auswahl = page.getByRole('region', { name: 'Ersatzartikel wählen' });
		await auswahl.getByLabel('Artikel suchen').fill('Pizza Margherita');

		// Ausverkauftes bleibt sichtbar, ist aber nicht wählbar -- es zu
		// verstecken sähe aus, als gäbe es den Artikel gar nicht.
		await expect(auswahl.getByRole('button', { name: /^Pizza Margherita/ })).toBeDisabled();
	} finally {
		await setzeBestand(request, zweites, zweites.stock);
	}
});

test('Meine Bestellungen warnt deutlich, dass die Bestellung überarbeitet werden muss', async ({ page, request }) => {
	await bestelleUndLassEsAusgehen(page, request, AUSVERKAUFT);
	// Bewusst NICHT lösen -- genau der Fall, für den die Warnung da ist.
	await page.getByRole('button', { name: 'Später entscheiden' }).click();

	// Kein Bottom-Nav mehr -- der Weg zum tischübergreifenden Verlauf führt
	// jetzt über den Status-Knopf dieses Tisches (siehe
	// tables/[id]/+page.svelte).
	await page.getByRole('button', { name: 'Status öffnen' }).click();
	await page.getByRole('link', { name: 'Alle Bestellungen ansehen' }).click();
	await page.waitForURL(/\/my-orders/);

	await expect(page.getByText(/muss überarbeitet werden/)).toBeVisible({ timeout: 10000 });
	await expect(page.getByRole('button', { name: 'Ersatz wählen' })).toBeVisible();
	// Und der ausdrückliche Verzicht bleibt möglich.
	await expect(page.getByRole('button', { name: 'ersatzlos' })).toBeVisible();
});

test('Nach "Später entscheiden" bleibt "Ersatz wählen" auf derselben Seite verfügbar', async ({ page, request }) => {
	// Hands-on überdacht, 2026-08-16: "das dialogfeld beim ausverkauften
	// artikel ist noch sehr komisch ... generell überdenke ... was gibt es
	// überhaupt für optionen in dem fall und wie kann das problem
	// anwenderfreundlich behoben werden."
	//
	// Ein Nachstellen des Falls zeigte keinen Navigationsfehler -- derselbe
	// Weg blieb offen. Gefunden wurde stattdessen eine echte Unstimmigkeit:
	// Der Alert bot "Ersatz wählen" UND "Entfernen" an, die Karte "Gerade
	// abgeschickt" darunter nur "Entfernen". Nach "Später entscheiden" sah es
	// so aus, als sei der Ersatz-Weg verschwunden, obwohl er es nicht war.
	await bestelleUndLassEsAusgehen(page, request, AUSVERKAUFT);
	await page.getByRole('button', { name: 'Später entscheiden' }).click();

	// Keine Navigation -- immer noch dieselbe Tischseite.
	await expect(page.getByRole('heading', { name: 'Leider ausverkauft' })).toHaveCount(0);
	await expect(page.locator('h1.table-line')).toContainText('Stammtisch');

	// Und "Ersatz wählen" steht jetzt in der Karte "Gerade abgeschickt" --
	// derselbe Weg, den der Alert eben angeboten hatte, nicht nur "Entfernen".
	const karte = page.locator('.order', { hasText: AUSVERKAUFT });
	await expect(karte.getByRole('button', { name: 'Ersatz wählen' })).toBeVisible();
	await expect(karte.getByRole('button', { name: 'Entfernen' })).toBeVisible();
});
