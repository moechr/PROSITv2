<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import ProductEditor from '$lib/components/admin/ProductEditor.svelte';
	import { artVon, stationsVorschlag, stecktIn } from '$lib/components/admin/produktArt';
	import {
		createCategory,
		createProduct,
		deleteCategory,
		deleteProduct,
		fetchProductsAdmin,
		moveCategory,
		moveProduct,
		orderCategories,
		orderProducts,
		renameCategory,
		sortProductsAlphabetically,
		updateProduct,
		type AdminProduct,
		type ProductInput
	} from '$lib/admin/api';
	import { catalog, LOW_STOCK_THRESHOLD, type Category } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import Anfasser from '$lib/components/admin/Anfasser.svelte';
	import { ZiehListe } from '$lib/ziehListe.svelte';
	import { onDestroy } from 'svelte';

	/**
	 * Speisekarten-Verwaltung (Ebene 11, aus dem OrderSprinter-Abgleich,
	 * siehe docs/architecture.md) -- eigene Admin-Sicht (`fetchProductsAdmin`,
	 * inkl. Zutaten-Basisprodukten) statt der schon vorhandenen, für die
	 * Bestellansicht gefilterten `catalog.products`. Kategorien kommen direkt
	 * aus `catalog.categories` (ein eigenes Objekt seit Ebene 11, siehe dort)
	 * -- andere verbundene Geräte bekommen eine Änderung hier ganz normal
	 * über das schon bestehende SSE-"menu"-Event mit, diese Seite selbst
	 * stößt nach jeder eigenen Aktion zusätzlich `catalog.refreshCatalog()`
	 * an, um nicht auf den Roundtrip warten zu müssen.
	 */
	let products = $state<AdminProduct[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	async function load() {
		try {
			products = await fetchProductsAdmin();
			error = null;
		} catch (err) {
			error = friendlyError(err, t('speisekarte.ladenFehler'));
		} finally {
			loading = false;
		}
	}
	load();

	/**
	 * Komponenten (is_pseudo) sind der Speisekarte nicht untergeordnet
	 * (hands-on gemeldet, 2026-08-08: "die Komponenten sind übergeordnet ...
	 * darf nichts mit der Speisekarte zu tun haben") -- eigene, flache Liste
	 * ohne Kategorie-Gruppierung statt in `groups` unten mitzulaufen. Server
	 * erzwingt inzwischen ohnehin `categoryId: null` für sie (menu.ts), hier
	 * zusätzlich komplett aus der kategorisierten Speisekarte ausgeschlossen.
	 */
	let components = $derived(products.filter((p) => p.isPseudo));
	let orderableProducts = $derived(products.filter((p) => !p.isPseudo));

	/**
	 * "Zuordnung offen" (hands-on gemeldet, 2026-08-08: "die produktzordnung
	 * ist noch etwas komisch... ein produkt ohne kategorie sollte noch
	 * separat auftauchen damit es zugeordnet werden kann") -- Produkte ohne
	 * Kategorie UND/ODER ohne Ausgabestelle landen jetzt in einer eigenen,
	 * auffälligen Übersicht ganz oben statt nur unauffällig als "Ohne
	 * Kategorie"-Gruppe am Ende der normal gruppierten Liste. Kein Drag&Drop
	 * dafür (bewusst, wie schon bei der Kategorie-Sortierung: "Auf/Ab statt
	 * vollem Drag&Drop" -- auf einem Handy/Tablet hinterm Tresen unzuverlässig
	 * und kollidiert mit dem Scrollen der Liste), stattdessen ein Dropdown
	 * direkt in der Zeile, das sofort beim Auswählen speichert -- gleiches
	 * "kein voller Dialog nötig"-Prinzip wie beim Bestands-Schnelleditor
	 * (Zahl antippen -> Zifferblock) weiter unten.
	 */
	let needsAssignment = $derived(orderableProducts.filter((p) => p.categoryId === null || p.stationId === null));

	interface Group {
		categoryId: string;
		items: AdminProduct[];
	}
	/**
	 * Reihenfolge nach `catalog.categories` (feste Sortierung, siehe dort).
	 * Produkte ganz ohne Kategorie laufen hier NICHT mehr mit (kein "Ohne
	 * Kategorie" am Ende) -- die tauchen jetzt ausschließlich oben in
	 * "Zuordnung offen" auf, damit sie nicht an zwei Stellen gleichzeitig
	 * (und damit potenziell übersehbar) gelistet sind.
	 */
	let groups = $derived.by((): Group[] => {
		const byCategory = new Map<string, AdminProduct[]>();
		for (const p of orderableProducts) {
			if (p.categoryId === null) continue;
			const list = byCategory.get(p.categoryId);
			if (list) list.push(p);
			else byCategory.set(p.categoryId, [p]);
		}
		const ordered: Group[] = [];
		for (const cat of catalog.categories) {
			const items = byCategory.get(cat.id);
			if (items) ordered.push({ categoryId: cat.id, items });
		}
		return ordered;
	});

	// Dropdown in der "Zuordnung offen"-Zeile speichert sofort, kein
	// Speichern-Button/Dialog -- gleiches Muster wie `confirmStock` unten.
	let assignBusy = $state(new Set<string>());

	async function quickAssign(product: AdminProduct, patch: { categoryId?: string | null; stationId?: string | null }) {
		const next = new Set(assignBusy);
		next.add(product.id);
		assignBusy = next;
		try {
			const { id, ...rest } = product;
			await updateProduct(id, { ...rest, ...patch });
			await load();
			await catalog.refreshCatalog();
		} catch (err) {
			error = friendlyError(err, t('drucker.zuordnungFehler'));
		} finally {
			const cleared = new Set(assignBusy);
			cleared.delete(product.id);
			assignBusy = cleared;
		}
	}

	/** An PROSITs eigene Bestandsschwelle angelehnt (siehe LOW_STOCK_THRESHOLD, schon anderswo für "nur noch N×" in der Bestellansicht genutzt). */
	function stockVariant(stock: number | null): 'unlimited' | 'ok' | 'low' | 'out' {
		if (stock === null) return 'unlimited';
		if (stock <= 0) return 'out';
		if (stock <= LOW_STOCK_THRESHOLD) return 'low';
		return 'ok';
	}

	let editing = $state<AdminProduct | 'new' | null>(null);
	let neuArt = $state<'komponente' | undefined>(undefined);
	/** Neuer Artikel aus einer geöffneten Kategorie heraus landet dort (Mockup 14.12.). */
	let neuKategorie = $state<string | null>(null);
	let editKey = $derived(editing === 'new' ? `neu-${neuArt ?? ''}-${neuKategorie ?? ''}` : (editing?.id ?? ''));

	function neu(art?: 'komponente') {
		neuArt = art;
		neuKategorie = art === undefined && aktuell.kind === 'kategorie' ? aktuell.id : null;
		editing = 'new';
	}

	function stationName(id: string | null): string | null {
		return id === null ? null : (catalog.stations.find((s) => s.id === id)?.name ?? null);
	}

	/**
	 * Bereiche nach dem Speisekarten-Mockup (2026-12-14): eine Kategorie,
	 * alle Zutaten oder "Zuordnung offen". Ohne Wahl die erste Kategorie.
	 */
	type Bereich = { kind: 'offen' } | { kind: 'kategorie'; id: string } | { kind: 'zutaten' };
	let bereich = $state<Bereich | null>(null);
	let aktuell = $derived.by((): Bereich => {
		const b = bereich;
		if (b && (b.kind !== 'kategorie' || catalog.categories.some((c) => c.id === b.id))) return b;
		const first = catalog.categories[0];
		return first ? { kind: 'kategorie', id: first.id } : { kind: 'zutaten' };
	});
	/** Nur auf dem Handy: Übersicht oder Liste. */
	let listOpen = $state(false);

	/**
	 * In "Zuordnung offen" bleiben erledigte Karten sichtbar, bis man den
	 * Bereich verlässt -- so lässt sich ein Vertipper gleich korrigieren.
	 */
	let offenIds = $state<string[]>([]);
	let offenListe = $derived(
		offenIds.map((id) => products.find((p) => p.id === id)).filter((p): p is AdminProduct => !!p)
	);

	function zeige(b: Bereich) {
		if (b.kind === 'offen') offenIds = needsAssignment.map((p) => p.id);
		bereich = b;
		listOpen = true;
		sortingCategory = null;
		renamingId = null;
		// Handy: die Liste ersetzt die Übersicht, also von oben anfangen.
		if (window.matchMedia('(max-width: 1023px)').matches) window.scrollTo({ top: 0 });
	}

	let listItems = $derived.by(() => {
		const b = aktuell;
		if (b.kind === 'kategorie') return orderableProducts.filter((p) => p.categoryId === b.id);
		if (b.kind === 'zutaten') return components;
		return [];
	});

	let listTitel = $derived.by(() => {
		const b = aktuell;
		if (b.kind === 'kategorie') return catalog.categoryLabel(b.id);
		if (b.kind === 'zutaten') return t('speisekarte.komponenten');
		return t('speisekarte.zuordnungOffen');
	});

	/** Fortschritt in „Zuordnung offen“, wie im Mockup oben rechts. */
	let offenFertig = $derived(offenListe.filter((p) => p.categoryId !== null && p.stationId !== null).length);

	function fehlt(p: AdminProduct): string | null {
		if (p.categoryId === null && p.stationId === null) return t('speisekarte.fehltBeides');
		if (p.categoryId === null) return t('speisekarte.fehltKategorie');
		if (p.stationId === null) return t('speisekarte.fehltStation');
		return null;
	}

	function anzahlIn(categoryId: string): number {
		return orderableProducts.filter((p) => p.categoryId === categoryId).length;
	}

	/** Ab 1280 px steht der Editor als Spalte rechts statt als Vollbild. */
	let wide = $state(false);
	$effect(() => {
		const mq = window.matchMedia('(min-width: 1280px)');
		wide = mq.matches;
		const onChange = () => (wide = mq.matches);
		mq.addEventListener('change', onChange);
		return () => mq.removeEventListener('change', onChange);
	});

	async function handleSave(input: ProductInput) {
		if (editing === 'new') {
			await createProduct(input);
		} else if (editing) {
			await updateProduct(editing.id, input);
		}
		await load();
	}

	/**
	 * Löschen sitzt im Bearbeiten-Dialog, nicht mehr als eigener Knopf in
	 * jeder Zeile (docs/konzept-verwaltung-mobil.md): auf dem Handy kostete
	 * er Platz, den der Name brauchte, und am Fest tippt man ihn so nicht
	 * mehr aus Versehen an. Der Fehler wird geworfen, damit der Dialog ihn
	 * anzeigen kann und offen bleibt.
	 */
	async function remove(product: AdminProduct): Promise<boolean> {
		if (!confirm(t('speisekarte.wirklichLoeschen', { name: product.name }))) return false;
		try {
			await deleteProduct(product.id);
		} catch (err) {
			throw new Error(friendlyError(err, t('speisekarte.produktLoeschenFehler')));
		}
		await load();
		return true;
	}

	/**
	 * Reihenfolge ändern als eigener Modus je Kategorie: Die Pfeile brauchte
	 * im Normalbetrieb niemand, sie kosteten aber auf jeder Zeile zwei
	 * Knopfbreiten -- auf dem Handy blieb für den Namen nichts übrig.
	 */
	let sortingCategory = $state<string | null>(null);
	let sortingCategories = $state(false);

	// Sortierung innerhalb einer Kategorie (Ebene 11, hands-on gemeldet,
	// 2026-08-08: "die sortierung der speisekarte sollte auch innerhalb einer
	// kategorie angepasst werden können. gerne auch mit einem button
	// alphabetisch sortieren") -- gleiches Auf/Ab-Muster wie bei den
	// Kategorien selbst oben, plus ein Bulk-Button pro Kategorie. Bewusst nur
	// für die kategorisierte Speisekarte, nicht für die Komponenten (die sind
	// der Speisekarte/den Kategorien absichtlich nicht untergeordnet, siehe
	// Kommentar bei `components` oben).
	let productBusy = $state(new Set<string>());
	let sortBusy = $state(new Set<string>());

	async function moveProductAction(id: string, direction: 'up' | 'down') {
		const next = new Set(productBusy);
		next.add(id);
		productBusy = next;
		try {
			await moveProduct(id, direction);
			await load();
		} catch (err) {
			error = friendlyError(err, t('speisekarte.produktVerschiebenFehler'));
		} finally {
			const cleared = new Set(productBusy);
			cleared.delete(id);
			productBusy = cleared;
		}
	}

	async function sortAlphabetical(categoryId: string | null) {
		const key = categoryId ?? 'none';
		const next = new Set(sortBusy);
		next.add(key);
		sortBusy = next;
		try {
			await sortProductsAlphabetically(categoryId);
			await load();
		} catch (err) {
			error = friendlyError(err, t('speisekarte.sortierenFehler'));
		} finally {
			const cleared = new Set(sortBusy);
			cleared.delete(key);
			sortBusy = cleared;
		}
	}

	/**
	 * Umsortieren am Anfasser, immer sichtbar (gewünscht 2026-12-22: hinter
	 * dem Knopf "Reihenfolge" fand es niemand). Die neue Folge steht sofort
	 * da; geht das Speichern schief, holt der Fehlerfall den Serverstand.
	 * Nacheinander gespeichert, damit bei schnellem Umsortieren die letzte
	 * Folge gewinnt.
	 */
	let ordnen: Promise<void> = Promise.resolve();

	const artikelZiehen = new ZiehListe((ids) => {
		const b = aktuell;
		if (b.kind !== 'kategorie') return;
		const rang = new Map(ids.map((id, i) => [id, i]));
		const sortiert = products.filter((p) => rang.has(p.id)).sort((x, y) => rang.get(x.id)! - rang.get(y.id)!);
		products = [...products.filter((p) => !rang.has(p.id)), ...sortiert];
		ordnen = ordnen.then(async () => {
			try {
				await orderProducts(b.id, ids);
				error = null;
			} catch (err) {
				await load();
				error = friendlyError(err, t('speisekarte.sortierenFehler'));
			}
		});
	});

	const kategorienZiehen = new ZiehListe((ids) => {
		catalog.categories = ids.map((id) => catalog.categories.find((c) => c.id === id)).filter((c): c is Category => !!c);
		ordnen = ordnen.then(async () => {
			try {
				await orderCategories(ids);
				categoryError = '';
			} catch (err) {
				categoryError = friendlyError(err, t('speisekarte.kategorieVerschiebenFehler'));
				await catalog.refreshCatalog();
			}
		});
	});

	onDestroy(() => {
		artikelZiehen.aufraeumen();
		kategorienZiehen.aufraeumen();
	});

	// Schneller Bestands-Editor (Zahl antippen, mit
	// dem ohnehin vorhandenen NumericKeypad statt eines vollen
	// Bearbeiten-Dialogs nur fürs Nachjustieren des Bestands während des
	// Fests) -- reine Ziffern, kein `formatDisplay` nötig (Bestand ist immer
	// eine ganze Zahl, anders als der Cent-Betrag im Zahldialog).
	let stockEditTarget = $state<AdminProduct | null>(null);
	let stockSaving = $state(false);
	let stockError = $state('');

	async function confirmStock(digits: string) {
		if (!stockEditTarget) return;
		stockSaving = true;
		stockError = '';
		try {
			const { id, ...rest } = stockEditTarget;
			await updateProduct(id, { ...rest, stock: parseInt(digits, 10) });
			stockEditTarget = null;
			await load();
		} catch (err) {
			stockError = friendlyError(err, t('speisekarte.bestandFehler'));
		} finally {
			stockSaving = false;
		}
	}

	// Kategorien-Verwaltung (hands-on gemeldet, 2026-08-08: "eigene
	// Kategorien-Tabelle mit fester Sortierung") -- Auf/Ab statt vollem
	// Drag&Drop, reicht für die bei einem Vereinsfest üblichen paar Kategorien.
	let categoryError = $state('');
	let newCategoryName = $state('');
	let addingCategory = $state(false);
	let renamingId = $state<string | null>(null);
	let renameText = $state('');
	let categoryBusy = $state(new Set<string>());

	async function addCategory() {
		const name = newCategoryName.trim();
		if (!name) return;
		try {
			await createCategory(name);
			newCategoryName = '';
			addingCategory = false;
			categoryError = '';
			await catalog.refreshCatalog();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieAnlegenFehler'));
		}
	}

	function startRename(cat: Category) {
		renamingId = cat.id;
		renameText = cat.name;
	}

	async function confirmRename(id: string) {
		const name = renameText.trim();
		if (!name) return;
		try {
			await renameCategory(id, name);
			renamingId = null;
			categoryError = '';
			await catalog.refreshCatalog();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieUmbenennenFehler'));
		}
	}

	async function move(id: string, direction: 'up' | 'down') {
		const next = new Set(categoryBusy);
		next.add(id);
		categoryBusy = next;
		try {
			await moveCategory(id, direction);
			await catalog.refreshCatalog();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieVerschiebenFehler'));
		} finally {
			const cleared = new Set(categoryBusy);
			cleared.delete(id);
			categoryBusy = cleared;
		}
	}

	async function removeCategory(cat: Category) {
		const affected = products.filter((p) => p.categoryId === cat.id).length;
		const warning =
			affected > 0
				? t('speisekarte.kategorieLoeschenFrage', { name: cat.name, anzahl: affected })
				: t('speisekarte.wirklichLoeschen', { name: cat.name });
		if (!confirm(warning)) return;
		try {
			await deleteCategory(cat.id);
			categoryError = '';
			await catalog.refreshCatalog();
			await load();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieLoeschenFehler'));
		}
	}
</script>

<svelte:head>
	<title>{t('speisekarte.seitentitel')}</title>
</svelte:head>

<!-- Aufbau nach dem Speisekarten-Mockup (2026-12-14): links die Bereiche,
     in der Mitte die Liste des gewählten Bereichs, rechts der Editor. Auf
     dem Handy dieselben Bereiche nacheinander: erst die Übersicht, dann die
     Liste, der Editor als Vollbild. Zutaten stehen damit nicht mehr mitten
     zwischen den Gerichten. -->
<div class="sk-head" class:list-open={listOpen}>
	<h2>{t('verwaltung.reiter.speisekarte')}</h2>
	<div class="sk-head-actions">
		<button class="add" onclick={() => neu()}>{t('speisekarte.neuesProdukt')}</button>
		<button class="add secondary" onclick={() => neu('komponente')}>{t('speisekarte.neueZutat')}</button>
	</div>
</div>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if loading}
	<Loading />
{:else}
	<div class="sk-grid" class:list-open={listOpen} class:has-editor={wide && aktuell.kind !== 'offen'}>
		<nav class="sk-nav" aria-label={t('speisekarte.bereiche')}>
			{#if needsAssignment.length > 0 || aktuell.kind === 'offen'}
				<button class="nav-item offen" class:active={aktuell.kind === 'offen'} onclick={() => zeige({ kind: 'offen' })}>
					<span class="nav-label">{t('speisekarte.zuordnungOffen')}</span>
					<span class="count warn">{needsAssignment.length}</span>
				</button>
			{/if}

			<div class="nav-group">
				<div class="nav-group-head">
					<h3>{t('speisekarte.kategorien')}</h3>
					{#if catalog.categories.length > 1}
						<button class="mode-toggle" class:active={sortingCategories} onclick={() => (sortingCategories = !sortingCategories)}>
							{sortingCategories ? t('speisekarte.reihenfolgeFertig') : t('speisekarte.reihenfolge')}
						</button>
					{/if}
				</div>
				{#if categoryError}
					<p class="error">{categoryError}</p>
				{/if}
				{#if catalog.categories.length === 0}
					<p class="muted small">{t('speisekarte.keineKategorien')}</p>
				{/if}
				<ul class="nav-list">
					{#each catalog.categories as cat, i (cat.id)}
						<li class="nav-row" class:zieht={kategorienZiehen.aktiv === cat.id} data-zieh-id={cat.id} style={kategorienZiehen.stil(cat.id)}>
							{#if catalog.categories.length > 1}
								<Anfasser liste={kategorienZiehen} id={cat.id} ids={catalog.categories.map((c) => c.id)} name={cat.name} />
							{/if}
							{#if sortingCategories}
								<span class="nav-label sorting">{cat.name}</span>
								<button
									class="icon-btn"
									disabled={i === 0 || categoryBusy.has(cat.id)}
									onclick={() => move(cat.id, 'up')}
									aria-label={t('speisekarte.nachOben', { name: cat.name })}
								>
									↑
								</button>
								<button
									class="icon-btn"
									disabled={i === catalog.categories.length - 1 || categoryBusy.has(cat.id)}
									onclick={() => move(cat.id, 'down')}
									aria-label={t('speisekarte.nachUnten', { name: cat.name })}
								>
									↓
								</button>
							{:else}
								<button
									class="nav-item"
									class:active={aktuell.kind === 'kategorie' && aktuell.id === cat.id}
									onclick={() => zeige({ kind: 'kategorie', id: cat.id })}
								>
									<span class="nav-label">{cat.name}</span>
									<span class="count">{anzahlIn(cat.id)}</span>
								</button>
							{/if}
						</li>
					{/each}
				</ul>
				{#if addingCategory}
					<form class="add-category" onsubmit={(e) => (e.preventDefault(), addCategory())}>
						<!-- svelte-ignore a11y_autofocus -->
						<input
							type="text"
							placeholder={t('speisekarte.neueKategorie')}
							aria-label={t('speisekarte.neueKategorie')}
							bind:value={newCategoryName}
							autofocus
						/>
						<div class="add-category-actions">
							<button type="submit" class="text-btn primary">{t('verwaltung.hinzufuegen')}</button>
							<button type="button" class="text-btn" onclick={() => ((addingCategory = false), (newCategoryName = ''))}>
								{t('allgemein.abbrechen')}
							</button>
						</div>
					</form>
				{:else}
					<button class="nav-add" onclick={() => (addingCategory = true)}>{t('speisekarte.plusKategorie')}</button>
				{/if}
			</div>

			<div class="nav-group">
				<div class="nav-group-head">
					<h3>{t('speisekarte.komponenten')}</h3>
				</div>
				<button class="nav-item" class:active={aktuell.kind === 'zutaten'} onclick={() => zeige({ kind: 'zutaten' })}>
					<span class="nav-label">{t('speisekarte.alleZutaten')}</span>
					<span class="count">{components.length}</span>
				</button>
				<p class="muted small">{t('speisekarte.komponentenHinweis')}</p>
			</div>
		</nav>

		<section class="sk-list" aria-label={listTitel}>
			<button class="back" onclick={() => (listOpen = false)}>‹ {t('speisekarte.uebersicht')}</button>

			{#if aktuell.kind === 'offen'}
				<div class="list-head">
					<h3>{t('speisekarte.zuordnungOffen')}</h3>
					{#if offenListe.length > 0}
						<div class="fortschritt" role="status">
							<span>{t('speisekarte.zugeordnetVon', { fertig: offenFertig, gesamt: offenListe.length })}</span>
							<span class="balken" aria-hidden="true"><span style:width="{Math.round((offenFertig / offenListe.length) * 100)}%"></span></span>
						</div>
					{/if}
				</div>
				<p class="hint">{t('speisekarte.zuordnungHinweis')}</p>
				{#if offenListe.length === 0}
					<p class="muted">{t('speisekarte.allesZugeordnet')}</p>
				{/if}
				<ul class="assign-list">
					{#each offenListe as product (product.id)}
						{@const fertig = product.categoryId !== null && product.stationId !== null}
						{@const vorschlag = stationsVorschlag(product, products)}
						<li class="assign-card" class:fertig>
							<div class="assign-title">
								<span class="name">{product.name}</span>
								<span class="price">{betrag(product.price)}</span>
								{#if fertig}
									<span class="done-badge">{t('speisekarte.zugeordnet')}</span>
								{:else}
									<span class="fehlt">{fehlt(product)}</span>
								{/if}
							</div>
							{#if vorschlag}
								<button
									class="vorschlag"
									disabled={assignBusy.has(product.id)}
									onclick={() => quickAssign(product, { stationId: vorschlag })}
								>
									{t('speisekarte.vorschlag', { name: stationName(vorschlag) ?? '' })}
								</button>
							{/if}
							<div class="chip-label">{t('speisekarte.kategorie')}</div>
							<div class="chips" role="group" aria-label={t('speisekarte.kategorieVon', { name: product.name })}>
								{#each catalog.categories as c (c.id)}
									<button
										class="chip"
										class:on={product.categoryId === c.id}
										aria-pressed={product.categoryId === c.id}
										disabled={assignBusy.has(product.id)}
										onclick={() => quickAssign(product, { categoryId: c.id })}
									>
										{c.name}
									</button>
								{/each}
							</div>
							<div class="chip-label">{t('ansicht.station')}</div>
							<div class="chips" role="group" aria-label={t('speisekarte.stationVon', { name: product.name })}>
								{#each catalog.stations as st (st.id)}
									<button
										class="chip"
										class:on={product.stationId === st.id}
										aria-pressed={product.stationId === st.id}
										disabled={assignBusy.has(product.id)}
										onclick={() => quickAssign(product, { stationId: st.id })}
									>
										{st.name}
									</button>
								{/each}
							</div>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="list-head">
					{#if aktuell.kind === 'kategorie' && renamingId === aktuell.id}
						{@const cat = catalog.categories.find((c) => c.id === renamingId)}
						{#if cat}
							<!-- Umbenennen und Löschen in einem: Löschen braucht man selten. -->
							<div class="rename-box">
								<input
									type="text"
									class="rename-input"
									bind:value={renameText}
									aria-label={t('speisekarte.umbenennen', { name: cat.name })}
									onkeydown={(e) => e.key === 'Enter' && confirmRename(cat.id)}
								/>
								<div class="rename-actions">
									<button class="text-btn primary" onclick={() => confirmRename(cat.id)}>{t('allgemein.uebernehmen')}</button>
									<button class="text-btn" onclick={() => (renamingId = null)}>{t('allgemein.abbrechen')}</button>
									<button class="text-btn danger" onclick={() => removeCategory(cat)}>{t('speisekarte.loeschen', { name: cat.name })}</button>
								</div>
							</div>
						{/if}
					{:else}
						<h3>{listTitel}</h3>
						<div class="sort-tools">
							{#if aktuell.kind === 'kategorie'}
								{@const catId = aktuell.id}
								{#if sortingCategory === catId}
									<button class="sort-alpha" disabled={sortBusy.has(catId)} onclick={() => sortAlphabetical(catId)}>
										{t('speisekarte.azSortieren')}
									</button>
								{/if}
								{#if listItems.length > 1}
									<button
										class="mode-toggle"
										class:active={sortingCategory === catId}
										onclick={() => (sortingCategory = sortingCategory === catId ? null : catId)}
									>
										{sortingCategory === catId ? t('speisekarte.reihenfolgeFertig') : t('speisekarte.reihenfolge')}
									</button>
								{/if}
								{#if sortingCategory !== catId}
									{@const cat = catalog.categories.find((c) => c.id === catId)}
									{#if cat}
										<button class="mode-toggle" onclick={() => startRename(cat)}>{t('speisekarte.kategorieUmbenennen')}</button>
									{/if}
								{/if}
							{/if}
						</div>
					{/if}
				</div>
				{#if aktuell.kind === 'zutaten'}
					<p class="hint">{t('speisekarte.zutatenHinweis')}</p>
				{:else if listItems.length > 0}
					<p class="hint">{t('speisekarte.listenHinweis', { anzahl: listItems.length })}</p>
				{/if}
				{#if listItems.length === 0}
					<p class="muted">{aktuell.kind === 'zutaten' ? t('speisekarte.keineKomponenten') : t('speisekarte.keineProdukte')}</p>
				{:else}
					<ul class="product-list">
						{#each listItems as product, i (product.id)}
							{@render productRow(
								product,
								aktuell.kind === 'kategorie' && sortingCategory === aktuell.id ? { index: i, total: listItems.length } : undefined
							)}
						{/each}
					</ul>
				{/if}
				<!-- Handy: Die Knöpfe oben sind bei offener Liste ausgeblendet, damit
				     „‹ Speisekarte“ zuoberst steht. Neu angelegt wird hier, in der
				     gerade offenen Kategorie. -->
				<button class="nav-add list-add" onclick={() => neu(aktuell.kind === 'zutaten' ? 'komponente' : undefined)}>
					{aktuell.kind === 'zutaten' ? t('speisekarte.neueZutat') : t('speisekarte.neuesProdukt')}
				</button>
			{/if}
		</section>

		{#if wide && aktuell.kind !== 'offen'}
			<aside class="sk-editor" aria-label={t('speisekarte.editor')}>
				{#if editing}
					{#key editKey}
						<ProductEditor
							inline
							product={editing === 'new' ? null : editing}
							{products}
							stations={catalog.stations}
							categories={catalog.categories}
							initialType={editing === 'new' ? neuArt : undefined}
							initialCategoryId={editing === 'new' ? neuKategorie : undefined}
							onSave={handleSave}
							onDelete={editing === 'new' ? undefined : () => remove(editing as AdminProduct)}
							onClose={() => (editing = null)}
						/>
					{/key}
				{:else}
					<p class="editor-empty">{t('speisekarte.editorLeer')}</p>
				{/if}
			</aside>
		{/if}
	</div>
{/if}

{#snippet productRow(product: AdminProduct, moveInfo?: { index: number; total: number })}
	{@const variant = stockVariant(product.stock)}
	<!-- Ein Gericht mit Zutaten hat KEINEN eigenen Bestand: gebucht und
	     zurückgebucht wird über die Blatt-Zutaten (bookOrder.ts,
	     `resolveLeafIngredientIds`). Eine Zahl an diesem Produkt bewirkt
	     schlicht nichts -- und ist damit schlimmer als keine, weil sie
	     Sicherheit vortäuscht. Real vorgefunden (2026-08-12): "Schnitzel mit
	     Pommes" stand auf 12, obwohl der Wert nie geprüft wurde. -->
	{@const stockUnused = product.ingredientIds.length > 0}
	{@const art = artVon(product)}
	{@const station = product.isPseudo ? null : stationName(product.stationId)}
	<!-- Zeile antippen = bearbeiten (docs/konzept-verwaltung-mobil.md). Rechts
	     bleibt nur, was man am Fest schnell braucht: der Bestand -- oder im
	     Modus "Reihenfolge" die Pfeile. Der Name bricht um statt abgeschnitten
	     zu werden; Preis und Hinweise stehen darunter. -->
	<li
		class="product-row"
		class:sorting={!!moveInfo}
		class:ziehbar={aktuell.kind === 'kategorie' && listItems.length > 1}
		class:zieht={artikelZiehen.aktiv === product.id}
		data-zieh-id={product.id}
		style={artikelZiehen.stil(product.id)}
		class:selected={editing !== null && editing !== 'new' && editing.id === product.id}
	>
		{#if aktuell.kind === 'kategorie' && listItems.length > 1}
			<Anfasser liste={artikelZiehen} id={product.id} ids={listItems.map((p) => p.id)} name={product.name} />
		{/if}
		<button class="row-main" onclick={() => (editing = product)} aria-label={t('tisch.zeileBearbeiten', { name: product.name })}>
			<!-- Zweizeilig: oben der Name in voller Breite, darunter Ausgabestelle
			     und Art; rechts der Preis (Mockup 14.12., Konzept Punkt 2). -->
			<span class="name-block">
				<span class="name">{product.name}</span>
				<span class="meta">
					{#if !product.isPseudo && product.stationId === null}
						<span class="no-station-badge" title={t('speisekarte.keineStationTitel')}>
							{t('speisekarte.keineStation')}
						</span>
					{:else if station}
						<span class="station">{station}</span>
					{/if}
					<!-- Die Art statt „aus Zutaten“: sagt dasselbe über den Bestand und
					     dazu, ob die Bedienung beim Bestellen auswählt. -->
					{#if art === 'kombigericht' || art === 'zusammenstellbar'}
						<span class="sub" title={t('speisekarte.ausZutatenTitel', { anzahl: product.ingredientIds.length })}>
							{art === 'kombigericht' ? t('speisekarte.artFest') : t('speisekarte.artWahl')}
						</span>
					{:else if product.isPseudo}
						{@const n = stecktIn(product.id, products).length}
						<span class="sub">{n === 0 ? t('speisekarte.inKeinemArtikel') : t('speisekarte.inArtikeln', { anzahl: n })}</span>
					{/if}
				</span>
			</span>
			<!-- Zutaten bestellt niemand direkt, ihr Preis sagt hier nichts. -->
			{#if !product.isPseudo}
				<span class="price">{betrag(product.price)}</span>
			{/if}
		</button>
		{#if moveInfo}
			<button
				class="icon-btn"
				disabled={moveInfo.index === 0 || productBusy.has(product.id)}
				onclick={() => moveProductAction(product.id, 'up')}
				aria-label={t('speisekarte.nachOben', { name: product.name })}
			>
				↑
			</button>
			<button
				class="icon-btn"
				disabled={moveInfo.index === moveInfo.total - 1 || productBusy.has(product.id)}
				onclick={() => moveProductAction(product.id, 'down')}
				aria-label={t('speisekarte.nachUnten', { name: product.name })}
			>
				↓
			</button>
		{:else if stockUnused}
			<!-- Platzhalter in Bestandsbreite, damit Preise untereinander stehen. -->
			<span class="stock-leer" aria-hidden="true"></span>
		{:else}
			<button
				class="stock-badge variant-{variant}"
				onclick={() => {
					stockEditTarget = product;
					stockError = '';
				}}
				aria-label={t('speisekarte.bestandVon', { name: product.name })}
			>
				{variant === 'unlimited' ? '∞' : product.stock}
			</button>
		{/if}
	</li>
{/snippet}

{#if editing && !wide}
	<ProductEditor
		product={editing === 'new' ? null : editing}
		initialType={editing === 'new' ? neuArt : undefined}
		initialCategoryId={editing === 'new' ? neuKategorie : undefined}
		{products}
		stations={catalog.stations}
		categories={catalog.categories}
		onSave={handleSave}
		onDelete={editing === 'new' ? undefined : () => remove(editing as AdminProduct)}
		onClose={() => (editing = null)}
	/>
{/if}

{#if stockEditTarget}
	<div class="modal-root" use:modal={{ onClose: stockSaving ? undefined : () => (stockEditTarget = null) }}>
	<div class="backdrop" use:scrollLock onclick={() => (stockEditTarget = null)} role="presentation"></div>
	<div class="keypad-sheet">
		<p class="keypad-title">{t('speisekarte.bestandVon', { name: stockEditTarget.name })}</p>
		{#if stockError}
			<p class="error">{stockError}</p>
		{/if}
		<NumericKeypad label={t('speisekarte.bestand')} maxLength={4} onConfirm={confirmStock} />
		<button class="keypad-close" disabled={stockSaving} onclick={() => (stockEditTarget = null)}>{t('allgemein.schliessen')}</button>
	</div>
	</div>
{/if}

<style>






	.no-station-badge {
		flex-shrink: 0;
		padding: 0.15em 0.5em;
		border-radius: 999px;
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.7rem;
		font-weight: 700;
		white-space: nowrap;
	}

	.head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
	}


	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	.add {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.sort-alpha {
		flex-shrink: 0;
		min-height: 1.9em;
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font-size: 0.75rem;
		font-weight: 600;
		cursor: pointer;
	}

	.sort-alpha:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}





	.cat-name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.row-chevron {
		color: var(--color-text-muted);
		font-size: 1.3rem;
		line-height: 1;
	}

	.rename-box {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2);
	}

	.rename-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.text-btn {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.text-btn.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.text-btn.danger {
		margin-left: auto;
		border-color: var(--color-crit);
		color: var(--color-crit);
	}

	.rename-input {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}







	.product-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.product-row {
		display: flex;
		align-items: stretch;
		gap: var(--space-2);
		padding: 0 var(--space-2) 0 0;
		overflow: hidden;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.product-row.zieht,
	.nav-row.zieht {
		box-shadow: 0 4px 14px rgb(0 0 0 / 25%);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}

	/* Neben dem Anfasser braucht der Name links keinen eigenen Abstand. */
	.product-row.ziehbar .row-main {
		padding-left: var(--space-1);
	}

	/* Die ganze linke Fläche ist der Bearbeiten-Knopf. */
	.row-main {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	/* Hover nur mit Maus: Auf dem iPhone blieb die Hervorhebung nach dem
	   Antippen an der Zeile hängen und endete als Kasten mitten in der Karte.
	   Zum Antippen reicht kurzes Aufhellen der ganzen linken Fläche. */
	@media (hover: hover) {
		.row-main:hover {
			background: var(--color-bg);
		}
	}

	.row-main:active {
		background: var(--color-bg);
	}

	.product-row > .stock-badge,
	.product-row > .icon-btn {
		align-self: center;
	}

	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		font-size: 0.85rem;
	}


	.price {
		flex-shrink: 0;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	/* Kein Knopf, sondern eine Auskunft: hier gibt es nichts einzustellen.
	   Bewusst als Text statt Zahl -- eine Zahl wuerde wieder so aussehen, als
	   koennte man sie pflegen. */
	.name-block {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.15em;
		min-width: 0;
	}

	.sub {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.meta > * + *::before {
		content: '·';
		margin-right: var(--space-2);
		color: var(--color-text-muted);
	}

	.station {
		color: var(--color-text-muted);
		font-size: 0.85rem;
		overflow-wrap: anywhere;
	}

	/* Gleiche Breite wie der Bestandsknopf. */
	.stock-leer {
		flex-shrink: 0;
		width: 3.2em;
	}

	.list-add {
		display: none;
	}

	/* Handy, Liste offen: „‹ Speisekarte“ steht zuoberst, die Knöpfe zum
	   Anlegen wandern unter die Liste. */
	@media (max-width: 1023px) {
		.sk-head.list-open {
			display: none;
		}

		.list-add {
			display: block;
			margin-top: var(--space-3);
		}
	}

	.fortschritt {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.balken {
		display: block;
		width: 10rem;
		height: 0.4rem;
		border-radius: 999px;
		background: var(--color-border);
		overflow: hidden;
	}

	.balken > span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: var(--color-ok);
	}

	.fehlt {
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--color-warn);
	}

	.vorschlag {
		min-height: var(--tap-min);
		margin-bottom: var(--space-1);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px dashed var(--color-accent);
		background: color-mix(in srgb, var(--color-accent) 8%, var(--color-surface));
		color: var(--color-accent);
		font: inherit;
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
	}


	.sort-tools {
		display: flex;
		gap: var(--space-2);
	}

	.mode-toggle {
		flex-shrink: 0;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}

	.mode-toggle.active {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	/* Schnellknopf fürs Fest: groß genug zum Treffen, auch wenn die Zahl
	   klein ist. */
	.stock-badge {
		flex-shrink: 0;
		min-width: 3.2em;
		min-height: 2.6em;
		padding: 0 0.6em;
		border-radius: 999px;
		border: none;
		font-weight: 700;
		font-size: 0.95rem;
		cursor: pointer;
	}

	.stock-badge.variant-unlimited {
		background: var(--color-bg);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
	}

	.stock-badge.variant-ok {
		background: var(--color-ok-bg);
		color: var(--color-ok);
	}

	.stock-badge.variant-low {
		background: var(--color-warn-bg);
		color: var(--color-warn);
	}

	.stock-badge.variant-out {
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}

	.icon-btn {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.icon-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 40;
	}

	.keypad-sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 41;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		/* Sonst hinter dem Home-Indicator-Streifen eines iPhones versteckt
		   (hands-on gemeldet, 2026-08-25). */
		padding-bottom: calc(var(--space-4) + var(--safe-bottom));
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
	}

	.keypad-title {
		margin: 0;
		text-align: center;
		font-weight: 700;
	}

	.keypad-close {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
	}
	.sk-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		margin-bottom: var(--space-4);
	}

	.sk-head h2 {
		margin: 0;
	}

	.sk-head-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.add.secondary {
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
	}

	/* Handy: Übersicht ODER Liste, nicht beides untereinander. */
	.sk-grid {
		display: block;
	}

	.sk-grid .sk-list,
	.sk-grid .back {
		display: none;
	}

	.sk-grid.list-open .sk-nav {
		display: none;
	}

	.sk-grid.list-open .sk-list {
		display: block;
	}

	.sk-grid.list-open .back {
		display: inline-flex;
	}

	/* Neben der Seitenleiste der Verwaltung: ab 1024 px Bereiche und Liste
	   nebeneinander, ab 1280 px zusätzlich der Editor. Darunter wie am Handy. */
	@media (min-width: 1024px) {
		.sk-grid {
			display: grid;
			grid-template-columns: 14rem minmax(0, 1fr);
			gap: var(--space-4);
			align-items: start;
		}

		.sk-grid .sk-nav,
		.sk-grid.list-open .sk-nav,
		.sk-grid .sk-list {
			display: block;
		}

		.sk-grid.list-open .back {
			display: none;
		}
	}

	@media (min-width: 1280px) {
		.sk-grid.has-editor {
			grid-template-columns: 14rem minmax(0, 1fr) 22rem;
		}
	}

	.sk-nav {
		display: flex;
		flex-direction: column;
	}

	.nav-group {
		margin-top: var(--space-4);
	}

	.nav-group-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}

	.nav-group-head h3,
	.list-head h3 {
		margin: 0;
		font-size: 0.8rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-text-muted);
	}

	.list-head h3 {
		font-size: 1rem;
		text-transform: none;
		letter-spacing: 0;
		color: var(--color-text);
	}

	.nav-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.nav-row {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	.nav-item {
		flex: 1;
		width: 100%;
		min-width: 0;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.nav-item.active {
		border-color: var(--color-accent);
		background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface));
	}

	/* Handy: In der Übersicht ist noch nichts geöffnet, also nichts markieren. */
	@media (max-width: 1023px) {
		.nav-item.active {
			border-color: var(--color-border);
			background: var(--color-surface);
		}
	}

	.nav-item.offen {
		border-color: var(--color-warn);
		background: var(--color-warn-bg);
	}

	.nav-label {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.nav-label.sorting {
		flex: 1;
		padding-left: var(--space-3);
		font-weight: 600;
	}

	.count {
		flex-shrink: 0;
		min-width: 1.8em;
		padding: 0.1em 0.5em;
		border-radius: 999px;
		background: var(--color-bg);
		color: var(--color-text-muted);
		font-size: 0.8rem;
		text-align: center;
	}

	.count.warn {
		background: var(--color-warn);
		color: var(--color-surface);
	}

	.nav-add {
		width: 100%;
		min-height: var(--tap-min);
		margin-top: var(--space-1);
		border-radius: var(--radius-sm);
		border: 1px dashed var(--color-border);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.add-category {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.add-category input {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.add-category-actions {
		display: flex;
		gap: var(--space-2);
	}

	.small {
		font-size: 0.8rem;
		margin: var(--space-2) 0 0;
	}

	.back {
		align-items: center;
		min-height: var(--tap-min);
		margin-bottom: var(--space-2);
		padding: 0 var(--space-2) 0 0;
		border: none;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.list-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.hint {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.product-row.selected {
		border-color: var(--color-accent);
		box-shadow: 0 0 0 1px var(--color-accent);
	}

	.sk-editor {
		position: sticky;
		top: var(--space-3);
	}

	.editor-empty {
		margin: 0;
		padding: var(--space-5) var(--space-4);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius);
		color: var(--color-text-muted);
		text-align: center;
	}

	.assign-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.assign-card {
		padding: var(--space-3);
		border: 1px solid var(--color-warn);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.assign-card.fertig {
		border-color: var(--color-border);
		opacity: 0.75;
	}

	.assign-title {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-3);
		margin-bottom: var(--space-2);
	}

	.done-badge {
		padding: 0.1em 0.6em;
		border-radius: 999px;
		background: var(--color-ok-bg);
		color: var(--color-ok);
		font-size: 0.75rem;
		font-weight: 700;
	}

	.chip-label {
		margin: var(--space-2) 0 var(--space-1);
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--color-text-muted);
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.chip {
		min-height: 2.6em;
		padding: 0 var(--space-3);
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.chip.on {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
	}
</style>
