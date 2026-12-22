<script lang="ts">
	import Seitenkopf from '$lib/components/admin/Seitenkopf.svelte';
	import FeldKopf from '$lib/components/admin/FeldKopf.svelte';
	import { betrag, t, uhrzeit } from '$lib/i18n/index.svelte';
	import { downloadOrdersCsv, fetchReportSummary, type ReportSummary } from '$lib/admin/api';
	import GridCubeSpinner from '$lib/components/GridCubeSpinner.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { catalog, LOW_STOCK_THRESHOLD } from '$lib/catalog.svelte';
	import BerichtGruppen from '$lib/components/admin/BerichtGruppen.svelte';
	import { gruppiere, type GruppenArt, type MitBereich } from '$lib/berichtGruppen';

	/**
	 * Auswertungen auf Abruf (Ebene 11, hands-on gemeldet, 2026-08-08: "ich
	 * möchte in Prosit auf wunsch auswertungen machen können (muss nicht in
	 * echtzeit sein, reicht auf abruf) Durchlaufzeiten, mengen, kasseneingäne
	 * pro bedienung, erlöse, restmengen, etc. alles möchte ich monitoren
	 * können - das kann in der verwaltungsseite in einem eigenen reiter
	 * sein"). Bewusst kein Live-Polling -- ein "Neu laden"-Button reicht, die
	 * Zahlen werden serverseitig bei jedem Aufruf frisch berechnet
	 * (reports/buildReportSummary.ts). Deckt die genannten Kennzahlen mit
	 * fertigen Tabellen ab; ein CSV-Rohdatenexport (eine Zeile pro
	 * Bestellposition) fängt alles auf, was hier
	 * nicht vorgefertigt dargestellt ist.
	 */
	let summary = $state<ReportSummary | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let loadedAt = $state<Date | null>(null);
	let csvBusy = $state(false);
	let csvError = $state<string | null>(null);

	async function load() {
		loading = true;
		error = null;
		try {
			summary = await fetchReportSummary();
			loadedAt = new Date();
		} catch (err) {
			error = friendlyError(err, t('auswertung.ladenFehler'));
		} finally {
			loading = false;
		}
	}

	load();

	async function exportCsv() {
		csvBusy = true;
		csvError = null;
		try {
			await downloadOrdersCsv();
		} catch (err) {
			csvError = friendlyError(err, t('auswertung.rohdatenFehler'));
		} finally {
			csvBusy = false;
		}
	}

	function formatEuro(amount: number): string {
		return betrag(amount);
	}

	function formatDuration(seconds: number): string {
		const minutes = Math.round(seconds / 60);
		if (minutes < 1) return `${Math.round(seconds)} s`;
		return t('zeit.minuten', { minuten: minutes });
	}

	/**
	 * Mengen, Durchlaufzeiten und Restmengen nach Bereich statt als eine
	 * lange Liste. Ob "Bereich" Kategorie oder Ausgabestelle heißt, hängt
	 * an der Frage -- deshalb umschaltbar.
	 */
	let gruppenArt = $state<GruppenArt>('kategorie');
	let folge = $derived((gruppenArt === 'kategorie' ? catalog.categories : catalog.stations).map((b) => b.name));
	let andereSpalte = $derived(gruppenArt === 'kategorie' ? t('ansicht.station') : t('speisekarte.kategorie'));

	function nachBereich<T extends MitBereich>(zeilen: T[]) {
		return gruppiere(zeilen, gruppenArt, folge, t('auswertung.ohneStation'));
	}

	function andererBereich(row: MitBereich): string {
		return gruppenArt === 'kategorie' ? (row.stationName ?? '–') : row.categoryName;
	}

	/** Eine Summe über Bier und Würste sagt nichts -- wie viel knapp ist, schon. */
	function restStand(zeilen: { stock: number }[]): string {
		const knapp = zeilen.filter((r) => stockVariant(r.stock) !== 'ok').length;
		const anzahl = t('auswertung.artikelAnzahl', { anzahl: zeilen.length });
		return knapp > 0 ? `${anzahl} · ${t('auswertung.knapp', { anzahl: knapp })}` : anzahl;
	}

	function stockVariant(stock: number): 'ok' | 'low' | 'out' {
		if (stock <= 0) return 'out';
		if (stock <= LOW_STOCK_THRESHOLD) return 'low';
		return 'ok';
	}
</script>

<svelte:head>
	<title>{t('auswertung.seitentitel')}</title>
</svelte:head>

<section class="head-section">
	<Seitenkopf titel={t('verwaltung.reiter.auswertung')}>
		{#snippet aktion()}
			<button class="reload" onclick={load} disabled={loading}>
				{#if loading}
					<GridCubeSpinner /> {t('allgemein.laedt')}
				{:else}
					{t('auswertung.neuLaden')}
				{/if}
			</button>
		{/snippet}
		<p>{t('auswertung.hinweis')}</p>
	</Seitenkopf>
	{#if loadedAt}
		<p class="hint loaded-at">{t('auswertung.zuletztGeladen', { zeit: uhrzeit(loadedAt, true) })}</p>
	{/if}
	{#if error}
		<p class="error">{error}</p>
	{/if}
</section>

{#if summary}
	<div class="gruppieren" role="group" aria-label={t('auswertung.gruppieren')}>
		<span>{t('auswertung.gruppieren')}</span>
		<button aria-pressed={gruppenArt === 'kategorie'} onclick={() => (gruppenArt = 'kategorie')}>{t('speisekarte.kategorie')}</button>
		<button aria-pressed={gruppenArt === 'station'} onclick={() => (gruppenArt = 'station')}>{t('ansicht.station')}</button>
	</div>

	<section>
		<h3>{t('auswertung.erloese')}</h3>
		<div class="kpi-row">
			<div class="kpi">
				<span class="kpi-label">{t('auswertung.bezahlt')}</span>
				<span class="kpi-value">{formatEuro(summary.revenue.total)}</span>
			</div>
			<div class="kpi">
				<span class="kpi-label">{t('auswertung.nochOffen')}</span>
				<span class="kpi-value">{formatEuro(summary.revenue.outstanding)}</span>
			</div>
		</div>

		{#if summary.revenue.byCategory.length > 0}
			<table>
				<thead><tr><th>{t('speisekarte.kategorie')}</th><th class="num">{t('auswertung.erloes')}</th></tr></thead>
				<tbody>
					{#each summary.revenue.byCategory as row (row.key)}
						<tr><td>{row.label}</td><td class="num">{formatEuro(row.amount)}</td></tr>
					{/each}
				</tbody>
			</table>
		{/if}

		{#if summary.revenue.byProduct.length > 0}
			<details>
				<summary>{t('auswertung.erloesProProdukt', { anzahl: summary.revenue.byProduct.length })}</summary>
				<table>
					<thead><tr><th>{t('auswertung.artikel')}</th><th class="num">{t('auswertung.erloes')}</th></tr></thead>
					<tbody>
						{#each summary.revenue.byProduct as row (row.key)}
							<tr><td>{row.label}</td><td class="num">{formatEuro(row.amount)}</td></tr>
						{/each}
					</tbody>
				</table>
			</details>
		{/if}
	</section>

	<section>
		<h3>{t('auswertung.mengen')}</h3>
		{#if summary.quantities.length === 0}
			<p class="muted">{t('auswertung.keineBestellungen')}</p>
		{:else}
			<BerichtGruppen
				gruppen={nachBereich(summary.quantities)}
				spalten={[t('auswertung.artikel'), andereSpalte, t('auswertung.menge')]}
				stand={(zeilen) => `${zeilen.reduce((summe, r) => summe + r.qty, 0)}×`}
			>
				{#snippet zeile(row)}
					<td>{row.productName}</td>
					<td>{andererBereich(row)}</td>
					<td class="num">{row.qty}×</td>
				{/snippet}
			</BerichtGruppen>
		{/if}
	</section>

	<section>
		<h3>{t('auswertung.kasseneingaenge')}</h3>
		{#if summary.cashierTotals.length === 0}
			<p class="muted">{t('auswertung.keineZahlungen')}</p>
		{:else}
			<table>
				<thead><tr><th>{t('ansicht.bedienung')}</th><th class="num">{t('auswertung.betrag')}</th><th class="num">{t('auswertung.trinkgeld')}</th><th class="num">{t('auswertung.vorgaenge')}</th></tr></thead>
				<tbody>
					{#each summary.cashierTotals as row (row.waiterName)}
						<tr>
							<td>{row.waiterName}</td>
							<td class="num">{formatEuro(row.amount)}</td>
							<td class="num">{formatEuro(row.tipAmount)}</td>
							<td class="num">{row.paymentCount}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</section>

	<section>
		<FeldKopf abschnitt={t('auswertung.durchlaufzeiten')} hilfe={t('auswertung.durchlaufHinweis')}><h3 class="im-kopf">{t('auswertung.durchlaufzeiten')}</h3></FeldKopf>
		{#if summary.throughput.length === 0}
			<p class="muted">{t('auswertung.keineAbgeschlossenen')}</p>
		{:else}
			<BerichtGruppen
				gruppen={nachBereich(summary.throughput)}
				spalten={[t('auswertung.artikel'), andereSpalte, t('auswertung.dauer')]}
				stand={(zeilen) => t('auswertung.laengste', { dauer: formatDuration(Math.max(...zeilen.map((r) => r.avgPrepSeconds))) })}
			>
				{#snippet zeile(row)}
					<td>{row.productName}</td>
					<td>{andererBereich(row)}</td>
					<td class="num">{formatDuration(row.avgPrepSeconds)}</td>
				{/snippet}
			</BerichtGruppen>
		{/if}
	</section>

	<section>
		<FeldKopf abschnitt={t('auswertung.vorhersage')} hilfe={t('auswertung.vorhersageHinweis')}><h3 class="im-kopf">{t('auswertung.vorhersage')}</h3></FeldKopf>
		{#if !summary.waitEstimateAccuracy}
			<p class="muted">{t('auswertung.keineAusgewerteten')}</p>
		{:else}
			<table>
				<tbody>
					<tr>
						<td>{t('auswertung.ausgewertete')}</td>
						<td class="num">{summary.waitEstimateAccuracy.sampleSize}</td>
					</tr>
					<tr>
						<td>{t('auswertung.vorhergesagt')}</td>
						<td class="num">{formatDuration(summary.waitEstimateAccuracy.meanPredictedSeconds)}</td>
					</tr>
					<tr>
						<td>{t('auswertung.tatsaechlich')}</td>
						<td class="num">{formatDuration(summary.waitEstimateAccuracy.meanActualSeconds)}</td>
					</tr>
					<tr>
						<td>{t('auswertung.abweichung')}</td>
						<td class="num">{formatDuration(summary.waitEstimateAccuracy.meanAbsoluteErrorSeconds)}</td>
					</tr>
				</tbody>
			</table>
		{/if}
	</section>

	<section>
		<h3>{t('restmengen.titel')}</h3>
		{#if summary.stock.length === 0}
			<p class="muted">{t('auswertung.keineBestandsfuehrung')}</p>
		{:else}
			<BerichtGruppen
				gruppen={nachBereich(summary.stock)}
				spalten={[t('auswertung.artikel'), andereSpalte, t('speisekarte.bestandText')]}
				stand={restStand}
			>
				{#snippet zeile(row)}
					<td>{row.productName}</td>
					<td>{andererBereich(row)}</td>
					<td class="num"><span class="stock-badge variant-{stockVariant(row.stock)}">{row.stock}</span></td>
				{/snippet}
			</BerichtGruppen>
		{/if}
	</section>

	<section>
		<FeldKopf abschnitt={t('auswertung.rohdaten')} hilfe={t('auswertung.rohdatenHinweis')}><h3 class="im-kopf">{t('auswertung.rohdaten')}</h3></FeldKopf>
		{#if csvError}
			<p class="error">{csvError}</p>
		{/if}
		<button class="primary" onclick={exportCsv} disabled={csvBusy}>{csvBusy ? t('sicherung.wirdGeladen') : t('auswertung.csv')}</button>
	</section>
{/if}

<style>
	section {
		margin-bottom: var(--space-6);
	}

	.head-section {
		margin-bottom: var(--space-4);
	}

	.head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: var(--space-2);
	}

	h3 {
		font-size: 0.95rem;
		margin: 0 0 var(--space-2);
	}

	/* In der Kopfzeile mit ⓘ sorgt FeldKopf für den Abstand. */
	h3.im-kopf {
		margin: 0;
	}

	.hint {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.loaded-at {
		margin-top: calc(-1 * var(--space-1));
	}

	.muted {
		color: var(--color-text-muted);
		font-size: 0.9rem;
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.reload {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		cursor: pointer;
	}

	.reload:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.gruppieren {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-4);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.gruppieren button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}

	.gruppieren button[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.kpi-row {
		display: flex;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
	}

	.kpi {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2em;
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}

	.kpi-label {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.kpi-value {
		font-size: 1.3rem;
		font-weight: 700;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.88rem;
		margin-bottom: var(--space-2);
	}

	th,
	td {
		padding: var(--space-2) var(--space-2);
		border-bottom: 1px solid var(--color-border);
		text-align: left;
	}

	th {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	details {
		margin-top: var(--space-2);
	}

	details summary {
		cursor: pointer;
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--color-accent);
		margin-bottom: var(--space-2);
	}

	.stock-badge {
		display: inline-block;
		min-width: 2.2em;
		padding: 0.1em 0.5em;
		border-radius: 999px;
		font-weight: 700;
		font-size: 0.85rem;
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

	.primary {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
