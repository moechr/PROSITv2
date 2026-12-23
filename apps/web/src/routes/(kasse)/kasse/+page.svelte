<script lang="ts">
	import { betrag, eingabeBetrag, t } from '$lib/i18n/index.svelte';
	import { onMount } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import BanknoteSuggestions from '$lib/components/BanknoteSuggestions.svelte';
	import LineEditor from '$lib/components/LineEditor.svelte';
	import MessagesButton from '$lib/components/MessagesButton.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import ProduktSchnellsuche from '$lib/components/ProduktSchnellsuche.svelte';
	import Spinner from '$lib/components/Spinner.svelte';
	import { createSlowFlag } from '$lib/pendingActions.svelte';
	import { addUnit, applyLineChanges, cartCount, cartTotal, removeLine, type CartLine } from '$lib/cart';
	import { apiBase } from '$lib/api';
	import { authHeaders, persistStaffPreferences } from '$lib/auth';
	import { catalog, isLowStock } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { newId } from '$lib/id';
	import { gemessen } from '$lib/telemetrie';
	import { cancelLine, fetchTableBill, payTable } from '$lib/orderstate/api';
	import { session } from '$lib/session.svelte';
	import { submitOrder } from '$lib/api';

	/**
	 * Direktverkauf/Bon-Verkauf (Ebene 11, hands-on gemeldet, 2026-08-08:
	 * "dann soll es auch einen direktverkaufsmöglichkeit geben. dies aber
	 * nur, wenn es in der konfig aktiviert wird... Der kunde erhält einen
	 * Bon, den gibt er an der ausgabe ab") -- eine zentrale Kasse: Artikel
	 * wählen, sofort kassieren, Bon mit fortlaufender Nummer. Der Gast läuft
	 * damit zu den zuständigen Ausgabestellen (siehe die Prioritäts-Badge
	 * dort, StationOpenOrders.svelte) -- kein separater Einlöse-Schritt
	 * nötig, das Abholen IST der ganz normale "fertig machen"-Vorgang, den
	 * es dort schon gibt.
	 *
	 * Bewusst NICHT über die Outbox (Ebene 1/2, offline-first/optimistisch)
	 * -- ein Direktverkauf braucht eine echte, synchrone Serverbestätigung
	 * BEVOR kassiert wird (Bon-Nummer + tatsächlich verfügbare Ware), nicht
	 * "wird schon ankommen". `submitOrder` (apps/web/src/lib/api.ts) ist
	 * genau der direkte, synchrone Baustein, den die Outbox selbst intern
	 * auch verwendet -- hier nur ohne den Offline-Wrapper drumherum.
	 * Ebenso `payTable` direkt (dieselbe Funktion wie PaymentDialog.svelte),
	 * kein neuer Zahlungs-Endpunkt nötig: ein Direktverkauf ist serverseitig
	 * einfach eine ganz normale Tisch-Bestellung, die sofort komplett
	 * bezahlt wird (siehe routes/direktverkauf.ts für die Bon-Nummer-Vergabe).
	 *
	 * Eigener Screen statt Teil der mobilen Bedienung-Ansicht (Ebene 11,
	 * hands-on gemeldet, 2026-08-09: "die direktkasse sollte ein eigener
	 * screen werden ... eher auch nur auf desktops/tablets zu verwenden" --
	 * Vorbild OrderSprinter-Handbuch Kapitel 1.3.9 "Vorauswahl Desktop-
	 * /Mobilbedienung": eine Desktopansicht fasst Bestell- und Kassenansicht
	 * in EINER Ansicht zusammen, die sich auf größeren Touch-Bildschirmen
	 * schneller bedienen lässt). Deshalb Zwei-Spalten-Layout statt der
	 * bisherigen Einzelspalten-Schritt-für-Schritt-Vollbilder: links ein
	 * breites Produktraster, rechts ein DAUERHAFT sichtbarer Bon (kein
	 * Vollbild-Wechsel zum Kassieren mehr nötig) -- eigene Routengruppe
	 * `(kasse)` statt `(bedienung)`, siehe dortiges +layout.svelte.
	 */
	let cart = $state<CartLine[]>([]);

	/** Menge je Produkt-ID im Warenkorb -- für den Mengenzähler an der Kachel, hier UND in der Schnellsuche (ProduktSchnellsuche.svelte), gleiche Rechnung wie das bisherige `inCartQty` je Zeile, nur einmal für alle statt pro Kachel neu gefiltert. */
	let cartQuantities = $derived.by(() => {
		const map = new Map<string, number>();
		for (const line of cart) map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
		return map;
	});

	/**
	 * Alle Kategorien gleichzeitig als eigene Spalten statt Tabs mit
	 * Umschalten (hands-on gemeldet, 2026-08-09: "die kategorien dürfen
	 * ruhig auch direkt spaltenweise mit allen elementen dargestellt
	 * werden") -- auf einem breiten Tablet-/Desktop-Bildschirm (das
	 * eigentliche Ziel dieses Screens) ist dafür ohnehin Platz, ein
	 * Tab-Umweg würde nur unnötig Zeit kosten.
	 */
	let categoriesWithProducts = $derived(
		catalog.categories
			.filter((c) => catalog.products.some((p) => p.categoryId === c.id))
			.map((c) => ({ id: c.id, name: c.name, products: catalog.products.filter((p) => p.categoryId === c.id) }))
	);

	function addToCart(product: { id: string; name: string; price: number; available: boolean }) {
		if (!product.available) return;
		cart = addUnit(cart, product);
	}

	/**
	 * Kategorie-Kacheln oder Buchstaben-Schnellsuche (Migration 0045, hands-on
	 * gewünscht 2026-09-02, "Bedienung und Kasse gleich mit") -- exakt
	 * dasselbe Zwei-Ebenen-Muster wie in tables/[id]/+page.svelte
	 * (`produktModus`/`produktModusSetzen()` dort, ausführlich begründet).
	 */
	let produktModus = $derived(session.productPickerMode ?? catalog.eventSettings.productPickerMode);
	function produktModusSetzen(modus: 'kacheln' | 'suche') {
		session.productPickerMode = modus;
		persistStaffPreferences();
	}

	/** Stepper in der Bon-Spalte für die Menge -- wiederverwendet dieselbe, bereits getestete Zeilen-Logik wie der Warenkorb-Editor (LineEditor.svelte), nicht neu erfunden. `qty` auf 0 entfernt die Zeile automatisch (siehe applyLineChanges). */
	function stepLine(line: CartLine, delta: number) {
		cart = applyLineChanges(cart, line.lineId, { qty: line.qty + delta, note: line.note ?? '', priceOverride: line.priceOverride ?? null }, 'all');
	}
	function removeCartLine(lineId: string) {
		cart = removeLine(cart, lineId);
	}

	/**
	 * Sonderwunsch-Option (hands-on gemeldet, 2026-08-09: "option für
	 * sonderwunsch soll es auch geben") -- wiederverwendet denselben
	 * LineEditor wie die reguläre Tisch-Bestellung (tables/[id]/+page.svelte),
	 * statt eine eigene, schmalere Notiz-Eingabe nachzubauen: liefert Menge/
	 * Sonderwunsch/Preis-Override in einem Aufwasch, alles über
	 * `applyLineChanges` -- derselbe Baustein wie oben beim Stepper.
	 */
	let editingLineId = $state<string | null>(null);
	let editingLine = $derived(cart.find((l) => l.lineId === editingLineId));
	function applyEdit(changes: { qty: number; note: string; priceOverride: number | null }, scope: 'one' | 'all') {
		if (!editingLineId) return;
		cart = applyLineChanges(cart, editingLineId, changes, scope);
		editingLineId = null;
	}

	let total = $derived(cartTotal(cart));
	let count = $derived(cartCount(cart));

	// ── Kassieren ────────────────────────────────────────────────────────
	// 'idle' = Bon wird noch befüllt, 'checkout' = Ticket angelegt/wird
	// bezahlt, 'done' = bezahlt. Betrifft NUR den Inhalt der rechten Spalte
	// -- das Produktraster links bleibt in jedem Schritt sichtbar (anders
	// als die frühere Vollbild-Kette), sofort bereit für den nächsten
	// Verkauf ohne zurückspringen zu müssen.
	type Step = 'idle' | 'checkout' | 'done';
	let step = $state<Step>('idle');
	let booking = $state(false);
	let bookError = $state('');
	let soldOutNames = $state<string[]>([]);
	let ticketLabel = $state('');
	let ticketTableId = $state('');
	let bookedLines = $state<{ lineId: string; qty: number }[]>([]);
	let paymentId = '';

	let givenText = $state('');
	let paying = $state(false);
	let payError = $state('');
	let stornoLaufend = $state(false);
	let stornoFehler = $state('');

	/**
	 * Beide Schritte an der POS-Kasse gehen bewusst direkt (ohne Outbox) an den
	 * Server -- der Gast steht davor und wartet. Bei langsamer Verbindung soll
	 * deshalb sichtbar sein, dass etwas läuft, und ab 3s auch, dass es länger
	 * dauert als gewöhnlich (hands-on gemeldet, 2026-08-10).
	 */
	const slowBooking = createSlowFlag();
	const slowPaying = createSlowFlag();

	function centsToAmountText(digits: string): string {
		const cents = parseInt(digits, 10) || 0;
		return (cents / 100).toFixed(2);
	}
	function formatGivenDigits(digits: string): string {
		return eingabeBetrag(centsToAmountText(digits));
	}
	let givenAmount = $derived.by(() => {
		const parsed = parseFloat(givenText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	});
	let change = $derived(givenAmount !== null ? Math.max(0, Math.round((givenAmount - total) * 100) / 100) : 0);

	async function startCheckout() {
		if (cart.length === 0) return;
		step = 'checkout';
		booking = true;
		bookError = '';
		soldOutNames = [];
		slowBooking.start();
		try {
			const ticketUrl = `${apiBase}/direktverkauf/ticket`;
			const ticketRes = await gemessen('POST', ticketUrl, () => fetch(ticketUrl, { method: 'POST', headers: authHeaders() }));
			if (!ticketRes.ok) {
				const body = (await ticketRes.json().catch(() => null)) as { message?: string } | null;
				throw new Error(body?.message ?? `${t('kasse.bonFehler')} (${ticketRes.status})`);
			}
			const ticket = (await ticketRes.json()) as { tableId: string; ticketLabel: string };
			ticketTableId = ticket.tableId;
			ticketLabel = ticket.ticketLabel;

			const lines = cart.map((l) => ({
				lineId: newId(),
				productId: l.productId,
				name: l.name,
				price: l.basePrice,
				qty: l.qty,
				note: l.note,
				result: 'ausstehend' as const
			}));
			const result = await submitOrder(newId(), lines, {
				context: { tableId: ticket.tableId, tableLabel: ticket.ticketLabel, waiterName: session.currentUser }
			});

			const soldOutIds = new Set(result.lineResults.filter((r) => r.result === 'ausverkauft').map((r) => r.lineId));
			soldOutNames = lines.filter((l) => soldOutIds.has(l.lineId)).map((l) => l.name);

			if (soldOutIds.size === lines.length) {
				bookedLines = [];
				bookError = t('kasse.allesAusverkauft');
			} else {
				// NICHT die ursprünglich gesendeten Mengen für payTable
				// wiederverwenden (real gefunden, 2026-08-09: "Ungültige Menge
				// für Position ... (noch offen: 1)") -- eine Warenkorb-Zeile mit
				// Menge > 1 wird serverseitig in mehrere einzelne order_lines
				// aufgesplittet (bookOrder.ts: "jede bestellte Einheit ist eine
				// eigene Zeile"), nur die erste behält die hier bekannte lineId,
				// alle weiteren bekommen eine dem Client unbekannte neue ID. Die
				// Bestell-Antwort (`result.lineResults`) berichtet weiterhin nur
				// ein Ergebnis pro ursprünglicher Warenkorb-Zeile, nicht pro
				// tatsächlicher Einheit -- die zu bezahlenden Zeilen/Mengen
				// deshalb autoritativ per fetchTableBill abfragen (derselbe
				// Baustein wie PaymentDialog.svelte), nicht aus dem lokalen
				// Warenkorb-Stand herleiten.
				const bill = await fetchTableBill(ticket.tableId);
				bookedLines = bill.lines.map((l) => ({ lineId: l.lineId, qty: l.openQty }));
				// Eine ID je Bon, nicht je Tipp: Ein erneuter Versuch nach einer
				// Zeitüberschreitung bucht so nicht doppelt (siehe payTable()).
				paymentId = newId();
			}
		} catch (err) {
			bookError = friendlyError(err, t('kasse.bonFehler'));
		} finally {
			booking = false;
			slowBooking.stop();
		}
	}

	async function confirmPayment() {
		if (bookedLines.length === 0) return;
		if (catalog.eventSettings.confirmBeforePayment) {
			if (!window.confirm(t('kasse.jetztKassieren', { betrag: betrag(total) }))) return;
		}
		paying = true;
		payError = '';
		slowPaying.start();
		try {
			await payTable(paymentId, ticketTableId, bookedLines, 0);
			// Bezahlt heißt: nichts mehr offen, was "Neuer Verkauf" stornieren
			// müsste. Ohne das stornierte newSale() die gerade BEZAHLTEN
			// Positionen (cancelLine sperrt nur servierte) -- die Küche sah ein
			// Storno, der Bestand kam zurück, der Umsatz fehlte in der Auswertung.
			bookedLines = [];
			step = 'done';
		} catch (err) {
			payError = friendlyError(err, t('kasse.kassierenFehler'));
		} finally {
			paying = false;
			slowPaying.stop();
		}
	}

	/**
	 * Echter Bug, hands-on gefunden (2026-08-29): "wie kann es sein, dass ein
	 * DV nicht abkassiert wurde? bei DV wird ja immer abkassiert." Ursache:
	 * "Abbrechen" während des Kassierens setzte bisher NUR den lokalen
	 * Zustand zurück (cart/step/ticketTableId etc.) -- die bereits gebuchten
	 * Zeilen blieben serverseitig stehen: gebucht, aber nie bezahlt, für
	 * immer. Ein Direktverkauf ist serverseitig nichts Besonderes (siehe
	 * direktverkauf.ts: "eine ganz normale Tisch-Bestellung, die der Client
	 * direkt im Anschluss vollständig bezahlt") -- diese Zusicherung galt
	 * bisher nur so lange, wie niemand auf "Abbrechen" tippte.
	 *
	 * Fix: erst wirklich stornieren (derselbe Weg wie überall sonst in der
	 * App, `cancelLine`/POST .../cancel), dann erst den lokalen Zustand
	 * zurücksetzen. `allSettled` statt `all`: schlägt eine Zeile fehl, bleibt
	 * sie in `bookedLines` stehen (Zustand also NICHT verloren) und lässt
	 * sich erneut versuchen, ohne die bereits erfolgreich stornierten
	 * nochmal anzufassen.
	 */
	async function newSale() {
		if (bookedLines.length > 0) {
			stornoLaufend = true;
			stornoFehler = '';
			const ergebnisse = await Promise.allSettled(bookedLines.map((l) => cancelLine(l.lineId)));
			const fehlgeschlagen = bookedLines.filter((_, i) => ergebnisse[i].status === 'rejected');
			bookedLines = fehlgeschlagen;
			stornoLaufend = false;
			if (fehlgeschlagen.length > 0) {
				stornoFehler = t('kasse.stornoFehler', { anzahl: fehlgeschlagen.length });
				return;
			}
		}
		cart = [];
		step = 'idle';
		bookError = '';
		soldOutNames = [];
		ticketLabel = '';
		ticketTableId = '';
		bookedLines = [];
		givenText = '';
		stornoFehler = '';
	}

	/**
	 * Zweite Absicherung gegen denselben Bug (s. Kommentar bei `newSale`):
	 * neben dem kaputten "Abbrechen" konnte auch ein Wegnavigieren oder
	 * Schließen mitten in der Kassierphase eine gebuchte, unbezahlte
	 * Direktverkauf-Position zurücklassen -- ohne jede Warnung. Gleiches
	 * Muster wie SpeicherLeiste.svelte: `beforeNavigate` für Klicks
	 * innerhalb der App, `beforeunload` für Tab schließen/neu laden (dort
	 * bestimmt der Browser Text/Aussehen der Rückfrage, nicht wir).
	 */
	let offeneBuchung = $derived(step === 'checkout' && bookedLines.length > 0);
	beforeNavigate((navigation) => {
		if (!offeneBuchung) return;
		if (
			!confirm(
				t('kasse.verlassen', { bon: ticketLabel })
			)
		) {
			navigation.cancel();
		}
	});
	onMount(() => {
		const warnen = (e: BeforeUnloadEvent) => {
			if (!offeneBuchung) return;
			e.preventDefault();
		};
		window.addEventListener('beforeunload', warnen);
		return () => window.removeEventListener('beforeunload', warnen);
	});
</script>

<svelte:head>
	<title>{t('kasse.seitentitel')}</title>
</svelte:head>

<div class="kasse-layout">
	<section class="products">
		<header class="topbar">
			<AppMenuButton />
			<MessagesButton />
			<button class="back" onclick={() => goto('/tables')} aria-label={t('allgemein.zurueck')}>&#8617;</button>
			<h1>{t('ansicht.kasse')}</h1>
			<!-- Kompakter Umschalter statt der vorherigen breiten Kissen-Fläche
			     (hands-on gemeldet, per Screenshot aus der Bedienung: "der
			     Umschalter oben als toggle Button in den Header?" -- hier
			     gleichgezogen, gleiches Icon/Verhalten wie in
			     tables/[id]/+page.svelte). Kein eigener CategoryTabs-Umbau nötig --
			     die Kasse zeigt ohnehin schon alle Kategorien gleichzeitig als
			     Spalten, keine Reiter zum Ausblenden. -->
			<button
				class="suche-toggle"
				class:active={produktModus === 'suche'}
				onclick={() => produktModusSetzen(produktModus === 'suche' ? 'kacheln' : 'suche')}
				aria-pressed={produktModus === 'suche'}
				aria-label={produktModus === 'suche' ? t('tisch.kachelnAnzeigen') : t('tisch.sucheAnzeigen')}
			>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<circle cx="11" cy="11" r="7" />
					<line x1="21" y1="21" x2="16.65" y2="16.65" />
				</svg>
			</button>
		</header>

		{#if produktModus === 'suche'}
			<!-- Buchstaben-Schnellsuche statt Kategorie-Spalten (Migration 0045) --
			     ALLE Produkte statt nach Kategorien aufgeteilt, derselbe Grund wie
			     in tables/[id]/+page.svelte. -->
			<div class="categories">
				<ProduktSchnellsuche products={catalog.products} onSelect={addToCart} {cartQuantities} />
			</div>
		{:else}
			<div class="categories">
				{#each categoriesWithProducts as category (category.id)}
					<section class="category-column">
						<h2>{category.name}</h2>
						<div class="tiles">
							{#each category.products as product (product.id)}
								{@const inCartQty = cartQuantities.get(product.id) ?? 0}
								<button
									class="product-tile"
									disabled={!product.available}
									aria-label={!product.available
										? `${product.name} ${t('produkt.aus')}`
										: isLowStock(product)
											? `${product.name} ${t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}`
											: product.name}
									onclick={() => addToCart(product)}
								>
									{#if inCartQty > 0}
										<span class="qty-badge">{inCartQty}</span>
									{/if}
									<span class="title">{product.name}</span>
									{#if !product.available}
										<span class="subtitle">{t('produkt.aus')}</span>
									{:else if isLowStock(product)}
										<span class="subtitle low-stock">{t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}</span>
									{/if}
									<span class="price">{betrag(product.price)}</span>
								</button>
							{/each}
						</div>
					</section>
				{/each}
			</div>
		{/if}
	</section>

	<aside class="ticket">
		{#if step === 'idle'}
			<h2>{t('kasse.bon')}</h2>
			{#if cart.length === 0}
				<p class="empty">{t('kasse.keineArtikel')}</p>
			{:else}
				<div class="lines">
					{#each cart as line (line.lineId)}
						<div class="ticket-line">
							<div class="top-row">
								<span class="name">{line.name}</span>
								<div class="line-actions">
									<!-- aria-label bewusst OHNE "Sonderwunsch" (nicht "... bearbeiten
								     (Sonderwunsch)") -- LineEditor.svelte öffnet ein eigenes,
								     per <label> "Sonderwunsch" benanntes Textfeld direkt daneben;
								     stünde das Wort auch hier im Label, würde `getByLabel('Sonderwunsch')`
								     beide träfen (Namenskollision, dieselbe Fallenklasse wie schon
								     an anderer Stelle im Projekt real gefunden). Gleicher Name wie
								     das identische Bearbeiten-Icon in tables/[id]/+page.svelte. -->
								<button class="edit" onclick={() => (editingLineId = line.lineId)} aria-label={t('tisch.zeileBearbeiten', { name: line.name })}>
										<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<path d="M12 20h9" />
											<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
										</svg>
									</button>
									<button class="remove" onclick={() => removeCartLine(line.lineId)} aria-label={t('tisch.zeileEntfernen', { name: line.name })}>&times;</button>
								</div>
							</div>
							{#if line.note}
								<span class="note">{line.note}</span>
							{/if}
							<div class="bottom-row">
								<div class="stepper">
									<button class="step" onclick={() => stepLine(line, -1)} aria-label={t('kasse.weniger', { name: line.name })}>&minus;</button>
									<span class="value">{line.qty}</span>
									<button class="step" onclick={() => stepLine(line, 1)} aria-label={t('kasse.mehr', { name: line.name })}>+</button>
								</div>
								<span class="line-total">{betrag(line.qty * (line.priceOverride ?? line.basePrice))}</span>
							</div>
						</div>
					{/each}
				</div>
				<p class="total">{t('kasse.summe', { betrag: eingabeBetrag(total) })}</p>
				<button class="primary" onclick={startCheckout}>{t('kasse.kassierenAnzahl', { anzahl: count })}</button>
			{/if}
		{:else if step === 'checkout'}
			<h2>{t('kasse.kassieren')}</h2>
			{#if booking}
				<p class="hint pending-hint">
					<Spinner size={15} />
					{slowBooking.value ? t('kasse.bonWirdAngelegtLangsam') : t('kasse.bonWirdAngelegt')}
				</p>
			{:else if bookError}
				<p class="error">{bookError}</p>
				<button class="secondary" onclick={newSale}>{t('kasse.neuerVerkauf')}</button>
			{:else}
				<p class="ticket-hint">{t('kasse.bon')} <strong>{ticketLabel}</strong></p>
				{#if soldOutNames.length > 0}
					<p class="error">{t('kasse.ausverkauftNichtImBon', { namen: soldOutNames.join(', ') })}</p>
				{/if}
				<p class="total">{t('bezahlen.zuZahlen', { betrag: eingabeBetrag(total) })}</p>

				{#if givenAmount !== null && givenAmount >= total}
					<p class="change">{t('bezahlen.rueckgeld', { betrag: eingabeBetrag(change) })}</p>
				{/if}

				{#if payError}
					<p class="error">{payError}</p>
				{/if}
				{#if stornoFehler}
					<p class="error">{stornoFehler}</p>
				{/if}

				<button class="primary" onclick={confirmPayment} disabled={paying || stornoLaufend}>
					{#if paying}
						<Spinner size={15} />
						{slowPaying.value ? t('bezahlen.wirdGebuchtLangsam') : t('kasse.wirdGebucht')}
					{:else}
						{t('bezahlen.alsBezahltMarkieren')}
					{/if}
				</button>
				<button class="secondary" onclick={newSale} disabled={paying || stornoLaufend}>
					{#if stornoLaufend}
						<Spinner size={15} />
						{t('kasse.wirdStorniert')}
					{:else}
						{t('allgemein.abbrechen')}
					{/if}
				</button>

				<!-- Direkt eingebettet statt als Overlay (hands-on gemeldet,
				     2026-08-10: "das zahlenfeld so integrieren, dass man beim
				     abkassieren direkt einen 'gegeben' betrag eintippen kann.
				     nicht das zahlenfeld als overlay") -- immer sichtbar, sobald
				     ein Bon zum Kassieren bereitsteht, kein zusätzlicher Tap zum
				     Öffnen mehr nötig. Schein-Schnellauswahl davor (hands-on
				     gemeldet, 2026-08-10: "die euro schein schnelltippeingabe soll
				     auch in die POS Kasse mit rein") -- dieselbe Komponente wie im
				     Zahldialog. -->
				<BanknoteSuggestions {total} onSelect={(amount) => (givenText = amount.toFixed(2))} />
				<NumericKeypad
					label={t('kasse.erhaltenOptional')}
					maxLength={6}
					allowDecimal
					formatDisplay={formatGivenDigits}
					onConfirm={(digits) => (givenText = centsToAmountText(digits))}
				/>
			{/if}
		{:else}
			<div class="done">
				<h2>{t('kasse.bonNr', { bon: ticketLabel })}</h2>
				<p class="hint">{t('kasse.bezahltAbholen')}</p>
				<button class="primary" onclick={newSale}>{t('kasse.neuerVerkauf')}</button>
			</div>
		{/if}
	</aside>
</div>

{#if editingLine}
	<LineEditor
		line={editingLine}
		mayChangePrice={catalog.eventSettings.priceOverrideEnabled}
		onApply={applyEdit}
		onRemove={() => {
			cart = removeLine(cart, editingLine.lineId);
			editingLineId = null;
		}}
		onClose={() => (editingLineId = null)}
	/>
{/if}

<style>
	/* Zwei feste Spalten auf breiten Bildschirmen (Tablet/Desktop, das
	   eigentliche Ziel dieses Screens) -- bricht auf schmalen Viewports
	   (Handy) auf eine gestapelte Spalte um, damit der Screen trotzdem
	   technisch funktioniert, auch wenn er dafür nicht optimiert ist. */
	.kasse-layout {
		display: grid;
		/* Bon-Spalte breiter als zuvor (hands-on gemeldet, 2026-08-09: "der bon
		   soll ausreichend breit sein, wenn längere artikeltexte eingegeben
		   werden") -- `minmax` statt einer festen Breite, damit sie sich auf
		   einem sehr breiten Bildschirm noch etwas strecken kann, aber nie
		   schmaler als 24rem wird. */
		grid-template-columns: 1fr minmax(24rem, 30rem);
		align-items: start;
		min-height: 100vh;
	}

	@media (max-width: 800px) {
		.kasse-layout {
			grid-template-columns: 1fr;
		}
	}

	.products {
		min-width: 0;
	}

	.topbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
		/* Menü-Icon sitzt hier drin (AppMenuButton) -- ohne den Zuschlag
		   liefe es auf einem iPhone unter Kerbe/Dynamic Island (hands-on
		   gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand, nicht nur
		   unten). */
		padding-top: calc(var(--space-4) + var(--safe-top));
	}

	.back {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 1.2rem;
		cursor: pointer;
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
		flex: 1;
	}

	/* Umschalter Kacheln/Suche -- kompaktes Icon statt einer breiten
	   Kissen-Fläche (hands-on gemeldet), gleiche Optik wie der bestehende
	   `.back`-Knopf daneben (neutral, nur bei aktiver Suche akzentfarben). */
	.suche-toggle {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.suche-toggle.active {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	/* Jede Kategorie eine eigene Spalte, alle gleichzeitig sichtbar statt per
	   Tab umzuschalten (hands-on gemeldet, 2026-08-09: "die kategorien dürfen
	   ruhig auch direkt spaltenweise mit allen elementen dargestellt
	   werden"). Waagerecht scrollbar statt umzubrechen -- bei vielen
	   Kategorien bleibt so jede Spalte für sich lesbar, statt eine sehr lange,
	   umgebrochene Fläche zu ergeben. */
	.categories {
		display: flex;
		align-items: flex-start;
		gap: var(--space-4);
		padding: var(--space-2) var(--space-4) var(--space-6);
		overflow-x: auto;
	}

	.category-column {
		flex: 1 1 16rem;
		min-width: 14rem;
	}

	.category-column h2 {
		margin: 0 0 var(--space-2);
		font-size: 1rem;
		color: var(--color-text-muted);
		position: sticky;
		top: 0;
		background: var(--color-bg);
		padding: var(--space-1) 0;
	}

	.tiles {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.product-tile {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-1);
		min-height: 5.5rem;
		padding: var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		text-align: left;
		cursor: pointer;
	}

	.product-tile:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.title {
		font-weight: 600;
	}

	.subtitle {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.subtitle.low-stock {
		color: var(--color-warn);
	}

	.price {
		margin-top: auto;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.qty-badge {
		position: absolute;
		top: var(--space-2);
		right: var(--space-2);
		min-width: 1.8em;
		height: 1.8em;
		padding: 0 0.4em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		font-size: 0.85rem;
	}

	/* Feste, immer sichtbare Bon-Spalte -- kein eigener Bildschirm-Schritt
	   mehr, der das Produktraster ersetzt (Ebene 11, hands-on gemeldet,
	   2026-08-09). `sticky` statt `position: fixed`, damit sie beim Scrollen
	   des (potenziell langen) Produktrasters mitläuft. */
	.ticket {
		position: sticky;
		top: 0;
		align-self: start;
		height: 100vh;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		border-left: 1px solid var(--color-border);
		background: var(--color-surface);
	}

	@media (max-width: 800px) {
		.ticket {
			position: static;
			height: auto;
			border-left: none;
			border-top: 1px solid var(--color-border);
		}
	}

	.ticket h2 {
		margin: 0;
		font-size: 1.1rem;
	}

	.empty {
		color: var(--color-text-muted);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* Flex statt fester Grid-Zeilen (nicht mehr grid-row: 1/2 o. Ä.) -- der
	   Sonderwunsch-Hinweis erscheint nur bedingt (`{#if line.note}`), feste
	   Zeilenindizes würden dadurch je nach Zeile unterschiedlich verschieben. */
	.ticket-line {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--color-border);
	}

	.ticket-line .top-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.ticket-line .name {
		font-weight: 600;
		/* Bewusst KEIN text-overflow: ellipsis mehr (hands-on gemeldet,
		   2026-08-09: "der bon soll ausreichend breit sein, wenn längere
		   artikeltexte eingegeben werden") -- darf umbrechen statt
		   abgeschnitten zu werden, die Spalte ist jetzt breit genug dafür. */
		overflow-wrap: break-word;
	}

	.ticket-line .note {
		font-size: 0.8rem;
		color: var(--color-text-muted);
		font-style: italic;
	}

	.ticket-line .bottom-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.line-actions {
		flex-shrink: 0;
		display: flex;
		gap: var(--space-2);
	}

	/* 2.75rem = 44px, Apples Mindestgröße für Trefferflächen (vorher 1.8rem
	   = 29px, HIG-Abgleich 2026-11-17) -- gilt ebenso für `.step` unten. */
	.line-actions .edit,
	.line-actions .remove {
		width: 2.75rem;
		height: 2.75rem;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text-muted);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}

	.ticket-line .stepper {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.ticket-line .step {
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		font-size: 1.1rem;
		font-weight: 700;
		cursor: pointer;
	}

	.ticket-line .value {
		min-width: 1.5ch;
		text-align: center;
		font-weight: 700;
	}

	.ticket-line .line-total {
		font-size: 0.85rem;
		color: var(--color-text-muted);
		white-space: nowrap;
	}

	.total {
		font-size: 1.2rem;
		font-weight: 700;
	}

	.hint {
		color: var(--color-text-muted);
	}

	/* Spinner und Text auf einer Linie -- der Spinner ist inline-block, ohne
	   flex säße er sonst auf der Grundlinie statt mittig zum Text. */
	.pending-hint {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.ticket-hint {
		font-size: 1.05rem;
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.change {
		color: var(--color-ok, var(--color-accent));
		font-weight: 600;
	}

	.primary {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		font-size: 1.05rem;
		cursor: pointer;
	}

	.primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.secondary {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		font-weight: 600;
		cursor: pointer;
	}

	.done {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: var(--space-3);
		padding-top: 20vh;
	}

</style>
