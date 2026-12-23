<script lang="ts">
	import { betrag, t, uhrzeit } from '$lib/i18n/index.svelte';
	import type { Verlauf, VerlaufPosition } from '$lib/admin/api';
	import type { GruppenArt } from '$lib/berichtGruppen';
	import { betragRund, dauerText, stundeKurz } from '$lib/verlaufTexte';
	import {
		achsenwerte,
		jeViertelstunde,
		MINUTE,
		offeneArtikel,
		quantil,
		STUNDE,
		stundenmarken,
		VIERTELSTUNDE,
		wartezeiten,
		zeitraum
	} from '$lib/verlauf';
	import DiagrammTipp from './DiagrammTipp.svelte';

	/** Wann wurde bestellt, und wo hat es sich gestaut. `positionen` sind die des gewählten Festtags, nie leer. */
	let { verlauf, positionen, jetzt }: { verlauf: Verlauf; positionen: VerlaufPosition[]; jetzt: number } = $props();

	const RAND = { links: 48, rechts: 8, oben: 22, unten: 24 };
	const FARBEN = 8;
	const FEIN = 5 * MINUTE;

	let art = $state<GruppenArt>('kategorie');
	let zeigt = $state<'wert' | 'menge'>('wert');
	let breite = $state(0);
	/** Stelle unter Finger/Maus, gemeinsam für beide Diagramme. */
	let stelle = $state<{ diagramm: 'saeulen' | 'offen'; zeit: number } | null>(null);

	let raum = $derived(zeitraum(positionen));
	let innen = $derived(Math.max(1, breite - RAND.links - RAND.rechts));
	const x = (zeit: number) => RAND.links + ((zeit - raum.von) / (raum.bis - raum.von)) * innen;
	const y = (wert: number, max: number, hoehe: number) => hoehe - RAND.unten - (wert / max) * (hoehe - RAND.oben - RAND.unten);
	let schmal = $derived(breite < 480);
	let marken = $derived(stundenmarken(raum, innen, schmal ? 28 : 56));

	const formatWert = (wert: number) => (zeigt === 'wert' ? betragRund(wert) : String(wert));
	const farbe = (platz: number) => `var(--diagramm-${platz + 1})`;

	/**
	 * Eine Reihe je Bereich, der etwas verkauft hat. Die Farbe hängt am Platz
	 * in der Speisekarte, nicht am Rang -- sie bleibt beim Tageswechsel gleich.
	 * Ab dem achten Bereich gemeinsam "Übrige", mehr Farben sind nicht mehr zu
	 * unterscheiden.
	 */
	let reihen = $derived.by(() => {
		const namen =
			art === 'kategorie'
				? [...verlauf.kategorien, t('auswertung.ohneKategorie')]
				: [...verlauf.stationen.map((s) => s.name), t('auswertung.ohneStation')];
		const bereich = (p: VerlaufPosition) => (art === 'kategorie' ? p.kategorie : p.station) ?? namen.length - 1;
		const platz = (p: VerlaufPosition) => (namen.length > FARBEN ? Math.min(bereich(p), FARBEN - 1) : bereich(p));
		const plaetze = [...new Set(positionen.map(platz))].sort((a, b) => a - b);
		return {
			plaetze,
			namen: plaetze.map((i) => (namen.length > FARBEN && i === FARBEN - 1 ? t('auswertung.uebrige') : namen[i])),
			reiheVon: (p: VerlaufPosition) => plaetze.indexOf(platz(p))
		};
	});

	// ---- Säulen
	const HOEHE_SAEULEN = 260;
	let faecher = $derived(
		jeViertelstunde(positionen, raum, reihen.plaetze.length, reihen.reiheVon, (p) => (zeigt === 'wert' ? p.wert : p.menge))
	);
	let summen = $derived(faecher.map((f) => f.reduce((a, b) => a + b, 0)));
	let spitze = $derived(summen.indexOf(Math.max(...summen)));
	let werteSaeulen = $derived(achsenwerte(summen[spitze]));
	let saeulen = $derived.by(() => {
		const max = werteSaeulen.at(-1)!;
		const dicke = Math.min(24, (innen / faecher.length) * 0.72);
		return faecher.flatMap((fach, i) => {
			const links = x(raum.von + (i + 0.5) * VIERTELSTUNDE) - dicke / 2;
			const oberste = fach.findLastIndex((v) => v > 0);
			let sockel = 0;
			return fach.flatMap((v, k) => {
				if (v <= 0) return [];
				const unten = y(sockel, max, HOEHE_SAEULEN) - (sockel > 0 ? 2 : 0);
				sockel += v;
				const oben = Math.min(unten - 1, y(sockel, max, HOEHE_SAEULEN));
				const r = k === oberste ? Math.min(4, unten - oben, dicke / 2) : 0;
				return [
					{
						id: `${i}-${k}`,
						farbe: farbe(reihen.plaetze[k]),
						d: `M${links},${unten}V${oben + r}q0,${-r} ${r},${-r}H${links + dicke - r}q${r},0 ${r},${r}V${unten}Z`
					}
				];
			});
		});
	});
	const viertelstunde = (i: number) => `${uhrzeit(raum.von + i * VIERTELSTUNDE)}–${uhrzeit(raum.von + (i + 1) * VIERTELSTUNDE)}`;
	let bestellungen = $derived(new Set(positionen.map((p) => p.bestellung)).size);

	// ---- Offene Artikel
	const HOEHE_OFFEN = 210;
	let zeitpunkte = $derived(Array.from({ length: Math.round((raum.bis - raum.von) / FEIN) + 1 }, (_, i) => raum.von + i * FEIN));
	let offen = $derived(
		verlauf.stationen.flatMap((s, i) => {
			const eigene = s.nurBon ? [] : positionen.filter((p) => p.station === i);
			if (eigene.length === 0) return [];
			const werte = offeneArtikel(eigene, zeitpunkte, jetzt);
			const max = Math.max(...werte);
			const wartet = wartezeiten(eigene);
			return [
				{
					name: s.name,
					farbe: farbe(Math.min(i, FARBEN - 1)),
					werte,
					max,
					maxUm: zeitpunkte[werte.indexOf(max)],
					typisch: quantil(wartet, 0.5),
					langsam: quantil(wartet, 0.9),
					stunden: stundenVon(eigene)
				}
			];
		})
	);
	let ausgelassen = $derived(verlauf.stationen.filter((s, i) => s.nurBon && positionen.some((p) => p.station === i)).map((s) => s.name));
	let vollste = $derived(offen.reduce<(typeof offen)[number] | null>((a, b) => (a && a.max >= b.max ? a : b), null));
	let werteOffen = $derived(achsenwerte(vollste?.max ?? 0));

	function stundenVon(eigene: VerlaufPosition[]) {
		const nach = new Map<number, VerlaufPosition[]>();
		for (const p of eigene) {
			const stunde = Math.floor(p.bestellt / STUNDE) * STUNDE;
			nach.set(stunde, [...(nach.get(stunde) ?? []), p]);
		}
		return [...nach].map(([stunde, ps]) => {
			const wartet = wartezeiten(ps);
			return { stunde, menge: ps.reduce((n, p) => n + p.menge, 0), typisch: quantil(wartet, 0.5), laengste: quantil(wartet, 1) };
		});
	}

	// ---- Bedienung
	function zeige(ev: PointerEvent & { currentTarget: HTMLElement }, diagramm: 'saeulen' | 'offen') {
		const px = ev.clientX - ev.currentTarget.getBoundingClientRect().left;
		const anteil = Math.max(0, Math.min(0.9999, (px - RAND.links) / innen));
		stelle = { diagramm, zeit: raum.von + anteil * (raum.bis - raum.von) };
	}

	/** Beim Finger stehen lassen, sonst verschwindet der Wert mit dem Loslassen. */
	function weg(ev: PointerEvent) {
		if (ev.pointerType === 'mouse') stelle = null;
	}

	let stelleFach = $derived(stelle ? Math.min(faecher.length - 1, Math.floor((stelle.zeit - raum.von) / VIERTELSTUNDE)) : 0);
	let stellePunkt = $derived(stelle ? Math.min(zeitpunkte.length - 1, Math.round((stelle.zeit - raum.von) / FEIN)) : 0);
	let faden = $derived(stelle ? x(stelle.diagramm === 'saeulen' ? raum.von + (stelleFach + 0.5) * VIERTELSTUNDE : zeitpunkte[stellePunkt]) : 0);

	const dauer = (ms: number | null) => (ms === null ? '–' : dauerText(ms));
</script>

{#snippet achsen(hoehe: number, werte: number[], format: (wert: number) => string)}
	{#each werte as wert (wert)}
		{@const hoch = y(wert, werte.at(-1)!, hoehe)}
		<line class="gitter" x1={RAND.links} x2={breite - RAND.rechts} y1={hoch} y2={hoch} />
		<text x={RAND.links - 6} y={hoch + 4} text-anchor="end">{format(wert)}</text>
	{/each}
	{#each marken as marke (marke)}
		<text x={x(marke)} y={hoehe - 6} text-anchor={marke === raum.bis ? 'end' : 'middle'}>{schmal ? stundeKurz(marke) : uhrzeit(marke)}</text>
	{/each}
{/snippet}

<div class="schalter">
	<div class="gruppe" role="group" aria-label={t('auswertung.zeigen')}>
		<span>{t('auswertung.zeigen')}</span>
		<button aria-pressed={zeigt === 'wert'} onclick={() => (zeigt = 'wert')}>{t('auswertung.bestellwert')}</button>
		<button aria-pressed={zeigt === 'menge'} onclick={() => (zeigt = 'menge')}>{t('auswertung.artikel')}</button>
	</div>
	<div class="gruppe" role="group" aria-label={t('auswertung.gruppieren')}>
		<span>{t('auswertung.gruppieren')}</span>
		<button aria-pressed={art === 'kategorie'} onclick={() => (art = 'kategorie')}>{t('speisekarte.kategorie')}</button>
		<button aria-pressed={art === 'station'} onclick={() => (art = 'station')}>{t('ansicht.station')}</button>
	</div>
</div>

<div class="kpi-row">
	<div class="kpi">
		<span>{zeigt === 'wert' ? t('auswertung.bestellwert') : t('auswertung.artikel')}</span>
		<b>{zeigt === 'wert' ? betrag(positionen.reduce((n, p) => n + p.wert, 0)) : positionen.reduce((n, p) => n + p.menge, 0)}</b>
	</div>
	<div class="kpi"><span>{t('auswertung.bestellungen')}</span><b>{bestellungen}</b></div>
	<div class="kpi"><span>{t('auswertung.staerksteViertelstunde')}</span><b>{viertelstunde(spitze)}</b></div>
</div>

<section bind:clientWidth={breite}>
	<h3>{t('auswertung.wannBestellt')}</h3>
	<p class="muted">{t('auswertung.jeViertelstunde')}</p>
	<div class="legende">
		{#each reihen.namen as name, i (name)}<span><i style:background={farbe(reihen.plaetze[i])}></i>{name}</span>{/each}
	</div>
	<!-- Zeiger-Werte sind nur Komfort: Dieselben Zahlen stehen in der Tabelle darunter. -->
	<div
		class="diagramm"
		role="img"
		aria-label={t('auswertung.wannBestellt')}
		onpointermove={(ev) => zeige(ev, 'saeulen')}
		onpointerdown={(ev) => zeige(ev, 'saeulen')}
		onpointerleave={weg}
	>
		<svg viewBox="0 0 {breite} {HOEHE_SAEULEN}" height={HOEHE_SAEULEN}>
			{@render achsen(HOEHE_SAEULEN, werteSaeulen, formatWert)}
			{#each saeulen as s (s.id)}<path d={s.d} fill={s.farbe} />{/each}
			<text class="stark" x={x(raum.von + (spitze + 0.5) * VIERTELSTUNDE)} y={y(summen[spitze], werteSaeulen.at(-1)!, HOEHE_SAEULEN) - 6} text-anchor="middle">
				{formatWert(summen[spitze])}
			</text>
			{#if stelle}<line class="faden" x1={faden} x2={faden} y1={RAND.oben - 6} y2={HOEHE_SAEULEN - RAND.unten} />{/if}
		</svg>
		{#if stelle?.diagramm === 'saeulen'}
			<DiagrammTipp
				anteil={faden / breite}
				titel={viertelstunde(stelleFach)}
				zeilen={[
					{ wert: formatWert(summen[stelleFach]), name: t('auswertung.gesamt') },
					...reihen.namen.map((name, i) => ({ wert: formatWert(faecher[stelleFach][i]), name, farbe: farbe(reihen.plaetze[i]) }))
				]}
			/>
		{/if}
	</div>
	<details>
		<summary>{t('auswertung.alsTabelle')}</summary>
		<div class="breit">
			<table>
				<thead>
					<tr><th>{t('auswertung.zeit')}</th>{#each reihen.namen as name (name)}<th class="num">{name}</th>{/each}<th class="num">{t('auswertung.gesamt')}</th></tr>
				</thead>
				<tbody>
					{#each faecher as fach, i (i)}
						{#if summen[i] > 0}
							<tr><td>{viertelstunde(i)}</td>{#each fach as wert, k (k)}<td class="num">{formatWert(wert)}</td>{/each}<td class="num">{formatWert(summen[i])}</td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	</details>
</section>

<section>
	<h3>{t('auswertung.stau')}</h3>
	<p class="muted">
		{t('auswertung.stauHinweis')}
		{#if ausgelassen.length > 0}{t('auswertung.stauOhne', { stationen: ausgelassen.join(', ') })}{/if}
	</p>
	{#if offen.length > 0 && vollste}
		{#if offen.length > 1}
			<div class="legende">
				{#each offen as s (s.name)}<span><i class="linie" style:background={s.farbe}></i>{s.name}</span>{/each}
			</div>
		{/if}
		<div
			class="diagramm"
			role="img"
			aria-label={t('auswertung.stau')}
			onpointermove={(ev) => zeige(ev, 'offen')}
			onpointerdown={(ev) => zeige(ev, 'offen')}
			onpointerleave={weg}
		>
			<svg viewBox="0 0 {breite} {HOEHE_OFFEN}" height={HOEHE_OFFEN}>
				{@render achsen(HOEHE_OFFEN, werteOffen, String)}
				{#each offen as s (s.name)}
					<polyline
						points={s.werte.map((v, i) => `${x(zeitpunkte[i])},${y(v, werteOffen.at(-1)!, HOEHE_OFFEN)}`).join(' ')}
						fill="none"
						stroke={s.farbe}
						stroke-width="2"
						stroke-linejoin="round"
					/>
				{/each}
				{#if vollste.max > 0}
					<circle cx={x(vollste.maxUm)} cy={y(vollste.max, werteOffen.at(-1)!, HOEHE_OFFEN)} r="5" fill={vollste.farbe} />
				{/if}
				{#if stelle}<line class="faden" x1={faden} x2={faden} y1={RAND.oben - 6} y2={HOEHE_OFFEN - RAND.unten} />{/if}
			</svg>
			{#if stelle?.diagramm === 'offen'}
				<DiagrammTipp
					anteil={faden / breite}
					titel={uhrzeit(zeitpunkte[stellePunkt])}
					zeilen={offen.map((s) => ({ wert: String(s.werte[stellePunkt]), name: s.name, farbe: s.farbe }))}
				/>
			{/if}
		</div>
		<table class="stationen">
			<thead>
				<tr>
					<th>{t('ansicht.station')}</th>
					<th class="num">{t('auswertung.meisteOffen')}</th>
					<th class="num">{t('auswertung.wartezeitTypisch')}</th>
					<th class="num">{t('auswertung.langsamsteZehn')}</th>
				</tr>
			</thead>
			<tbody>
				{#each offen as s (s.name)}
					<tr>
						<td>{s.name}</td>
						<td class="num">{s.max > 0 ? t('auswertung.anzahlUm', { anzahl: s.max, zeit: uhrzeit(s.maxUm) }) : '0'}</td>
						<td class="num">{dauer(s.typisch)}</td>
						<td class="num">{dauer(s.langsam)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<details>
			<summary>{t('auswertung.jeStunde')}</summary>
			<table>
				<thead>
					<tr>
						<th>{t('auswertung.bestelltAb')}</th>
						<th>{t('ansicht.station')}</th>
						<th class="num">{t('auswertung.artikel')}</th>
						<th class="num">{t('auswertung.wartezeitTypisch')}</th>
						<th class="num">{t('auswertung.laengsteWartezeit')}</th>
					</tr>
				</thead>
				<tbody>
					{#each offen as s (s.name)}
						{#each s.stunden as z (z.stunde)}
							<tr>
								<td>{uhrzeit(z.stunde)}</td>
								<td>{s.name}</td>
								<td class="num">{z.menge}</td>
								<td class="num">{dauer(z.typisch)}</td>
								<td class="num">{dauer(z.laengste)}</td>
							</tr>
						{/each}
					{/each}
				</tbody>
			</table>
		</details>
	{/if}
</section>

<style>
	section {
		margin-bottom: var(--space-6);
	}

	h3 {
		margin: 0;
		font-size: 0.95rem;
	}

	.muted {
		margin: 0 0 var(--space-3);
		color: var(--color-text-muted);
		font-size: 0.85rem;
	}

	.schalter {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3) var(--space-5);
		margin-bottom: var(--space-4);
	}

	.gruppe {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.gruppe button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}

	.gruppe button[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.kpi-row {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
		gap: var(--space-3);
		margin-bottom: var(--space-5);
	}

	.kpi {
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}

	.kpi span {
		display: block;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.kpi b {
		font-size: 1.2rem;
	}

	.legende {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-4);
		margin-bottom: var(--space-2);
		font-size: 0.85rem;
	}

	.legende i {
		display: inline-block;
		width: 12px;
		height: 12px;
		margin-right: 0.4em;
		border-radius: 3px;
		vertical-align: -1px;
	}

	.legende i.linie {
		height: 3px;
		vertical-align: 4px;
	}

	.diagramm {
		position: relative;
		/* Senkrecht wischen scrollt weiter die Seite, waagerecht liest Werte ab. */
		touch-action: pan-y;
	}

	svg {
		display: block;
		width: 100%;
	}

	text {
		fill: var(--color-text-muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	text.stark {
		fill: var(--color-text);
		font-weight: 600;
	}

	.gitter {
		stroke: var(--color-border);
	}

	.faden {
		stroke: var(--color-text-muted);
	}

	circle {
		stroke: var(--color-bg);
		stroke-width: 2;
	}

	.breit {
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.88rem;
	}

	.stationen {
		margin-top: var(--space-3);
	}

	th,
	td {
		padding: var(--space-2) var(--space-1);
		border-bottom: 1px solid var(--color-border);
		text-align: left;
		vertical-align: bottom;
	}

	th {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	details {
		margin-top: var(--space-2);
	}

	summary {
		padding: var(--space-2) 0;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-accent);
		cursor: pointer;
	}
</style>
