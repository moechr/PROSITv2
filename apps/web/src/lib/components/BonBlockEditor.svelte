<script lang="ts">
	import type { BonBlock, BonBlockTyp } from '$lib/admin/api';

	/**
	 * Der Bon zum Zusammenklicken (hands-on gewünscht, 2026-08-13: "beim bon
	 * editor denke ich eher an ein fenster bei dem ich die einzelnen bausteine
	 * zusammenklicken kann und dann eine vorschau gezeigt wird, wie der fertige
	 * bon aussieht").
	 *
	 * Bewusst eine Liste mit Auf/Ab statt Ziehen und Ablegen: das wird an einem
	 * Touchpanel bedient, oft im Stehen. Ziehen braucht eine ruhige Hand und
	 * einen Zeiger, ein Knopf nicht -- dieselbe Überlegung wie bei der
	 * Reihenfolge der Speisekarte (siehe verwaltung/speisekarte).
	 *
	 * Der Editor kennt keine Regeln darüber, was "erlaubt" ist: doppelte
	 * Bausteine, ein Bon ganz ohne Artikel, drei Trennlinien hintereinander --
	 * alles zulässig, alles sofort in der Vorschau sichtbar. Wer etwas
	 * Unsinniges baut, sieht es, bevor Papier verbraucht wird.
	 */
	/** Reihenfolge im Hinzufügen-Menü für den Tischbon: die häufigen zuerst. */
	const TISCH_ANGEBOT: BonBlockTyp[] = [
		'text',
		'tisch',
		'artikel',
		'anmerkung',
		'preis',
		'kennung',
		'bedienung',
		'bestellzeit',
		'druckzeit',
		'qr',
		'barcode',
		'linie',
		'leerzeile'
	];

	let {
		blocks,
		onChange,
		angebot = TISCH_ANGEBOT
	}: {
		blocks: BonBlock[];
		onChange: (neu: BonBlock[]) => void;
		/**
		 * Welche Bausteine sich hinzufügen lassen (Migration 0048): Auf einem
		 * Tischbon steht immer genau ein Teil -- "Summe" oder "Anzahl Teile"
		 * wären dort nur Rauschen. Die DV-Layouts bekommen alle.
		 */
		angebot?: BonBlockTyp[];
	} = $props();

	const labels: Record<BonBlockTyp, string> = {
		text: 'Freier Text',
		tisch: 'Tisch / Bon-Nummer',
		artikel: 'Artikel',
		anmerkung: 'Anmerkung',
		preis: 'Preis',
		kennung: 'Kennung (#A3F2 · Bedienung)',
		bedienung: 'Bedienung allein',
		bestellzeit: 'Bestellzeit',
		druckzeit: 'Druckzeit',
		linie: 'Trennlinie',
		leerzeile: 'Leerzeile',
		qr: 'QR-Code',
		barcode: 'Strichcode',
		station: 'Abholstelle (Abholung: Küche)',
		positionen_preis: 'Positionen mit Preis',
		summe: 'Summe',
		anzahl: 'Anzahl Teile'
	};

	/** Bausteine ohne eigenen Text -- für sie sind Größe/Fett/Ausrichtung ohne Wirkung. */
	const ohneDarstellung = new Set<BonBlockTyp>(['linie', 'leerzeile']);

	/**
	 * Codes tragen keine Schriftauszeichnung: fett oder unterstrichen wäre bei
	 * einem QR-Code sinnlos, die Größe dagegen schon (sie bestimmt die
	 * Kantenlänge auf dem Papier).
	 */
	const codes = new Set<BonBlockTyp>(['qr', 'barcode']);

	let neuerTyp = $state<BonBlockTyp>('text');

	function anlegen(typ: BonBlockTyp): BonBlock {
		if (typ === 'tisch') return { typ, groesse: 2, fett: true, ausrichtung: 'center' };
		if (typ === 'artikel') return { typ, groesse: 1, fett: true, ausrichtung: 'left' };
		if (typ === 'text') return { typ, text: '', groesse: 1, fett: false, ausrichtung: 'center' };
		if (codes.has(typ)) return { typ, text: '', groesse: 1, fett: false, ausrichtung: 'center' };
		if (typ === 'station') return { typ, groesse: 1, fett: true, ausrichtung: 'center' };
		if (typ === 'summe') return { typ, groesse: 1, fett: true, ausrichtung: 'left' };
		return { typ, groesse: 1, fett: false, ausrichtung: 'left' };
	}

	function hinzufuegen() {
		onChange([...blocks, anlegen(neuerTyp)]);
	}

	function entfernen(index: number) {
		onChange(blocks.filter((_, i) => i !== index));
	}

	function verschieben(index: number, richtung: -1 | 1) {
		const ziel = index + richtung;
		if (ziel < 0 || ziel >= blocks.length) return;
		const kopie = [...blocks];
		[kopie[index], kopie[ziel]] = [kopie[ziel], kopie[index]];
		onChange(kopie);
	}

	function aendern(index: number, teil: Partial<BonBlock>) {
		onChange(blocks.map((b, i) => (i === index ? { ...b, ...teil } : b)));
	}
</script>

<div class="editor">
	<ol class="blocks">
		{#each blocks as block, index (index)}
			<li class="block">
				<div class="kopf">
					<span class="typ">{labels[block.typ]}</span>
					<span class="werkzeuge">
						<button
							type="button"
							aria-label="Nach oben"
							disabled={index === 0}
							onclick={() => verschieben(index, -1)}>↑</button
						>
						<button
							type="button"
							aria-label="Nach unten"
							disabled={index === blocks.length - 1}
							onclick={() => verschieben(index, 1)}>↓</button
						>
						<button type="button" class="weg" aria-label="Entfernen" onclick={() => entfernen(index)}>✕</button>
					</span>
				</div>

				{#if block.typ === 'text'}
					<input
						type="text"
						class="text-feld"
						placeholder="Text, z. B. Vereinsname"
						aria-label="Text des Bausteins"
						value={block.text ?? ''}
						oninput={(e) => aendern(index, { text: e.currentTarget.value })}
					/>
				{:else if codes.has(block.typ)}
					<input
						type="text"
						class="text-feld"
						placeholder="Leer = Bon-Kennung (z. B. A3F2)"
						aria-label="Inhalt des Codes"
						value={block.text ?? ''}
						oninput={(e) => aendern(index, { text: e.currentTarget.value })}
					/>
					{#if block.typ === 'barcode'}
						<p class="hinweis">Strichcode CODE39: nur Ziffern, Großbuchstaben und <code>-.$/+%</code>. Alles andere wird weggelassen.</p>
					{/if}
				{/if}

				{#if !ohneDarstellung.has(block.typ)}
					<div class="darstellung">
						<label>
							<span class="sr-only">Größe</span>
							<select
								aria-label="Größe"
								value={block.groesse}
								onchange={(e) => aendern(index, { groesse: Number(e.currentTarget.value) as 1 | 2 | 3 })}
							>
								<option value={1}>Normal</option>
								<option value={2}>Groß</option>
								<option value={3}>Sehr groß</option>
							</select>
						</label>
						<label>
							<span class="sr-only">Ausrichtung</span>
							<select
								aria-label="Ausrichtung"
								value={block.ausrichtung}
								onchange={(e) =>
									aendern(index, { ausrichtung: e.currentTarget.value as BonBlock['ausrichtung'] })}
							>
								<option value="left">Links</option>
								<option value="center">Mittig</option>
								<option value="right">Rechts</option>
							</select>
						</label>
						{#if !codes.has(block.typ)}
							<label>
								<span class="sr-only">Unterstrichen</span>
								<select
									aria-label="Unterstrichen"
									value={block.unterstrichen ?? 0}
									onchange={(e) =>
										aendern(index, { unterstrichen: Number(e.currentTarget.value) as 0 | 1 | 2 })}
								>
									<option value={0}>Nicht unterstrichen</option>
									<option value={1}>Unterstrichen</option>
									<option value={2}>Dick unterstrichen</option>
								</select>
							</label>
							<label>
								<span class="sr-only">Schriftart</span>
								<select
									aria-label="Schriftart"
									value={block.schrift ?? ''}
									onchange={(e) =>
										aendern(index, {
											schrift: (e.currentTarget.value || undefined) as 'a' | 'b' | undefined
										})}
								>
									<option value="">Schrift wie Bon</option>
									<option value="a">Schrift A (breit)</option>
									<option value="b">Schrift B (schmal)</option>
								</select>
							</label>
							<label class="fett">
								<input
									type="checkbox"
									checked={block.fett}
									onchange={(e) => aendern(index, { fett: e.currentTarget.checked })}
								/>
								Fett
							</label>
							<label class="fett">
								<input
									type="checkbox"
									checked={block.invers ?? false}
									onchange={(e) => aendern(index, { invers: e.currentTarget.checked })}
								/>
								Invers
							</label>
							<label class="fett">
								<input
									type="checkbox"
									checked={block.doppelt ?? false}
									onchange={(e) => aendern(index, { doppelt: e.currentTarget.checked })}
								/>
								Doppeldruck
							</label>
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ol>

	{#if blocks.length === 0}
		<p class="leer">Kein Baustein — der Bon wäre leer. Unten einen hinzufügen.</p>
	{/if}

	<div class="hinzufuegen">
		<label class="sr-only" for="neuer-baustein">Baustein</label>
		<select id="neuer-baustein" bind:value={neuerTyp}>
			{#each angebot as typ (typ)}
				<option value={typ}>{labels[typ]}</option>
			{/each}
		</select>
		<button type="button" onclick={hinzufuegen}>Baustein hinzufügen</button>
	</div>
</div>

<style>
	.blocks {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.kopf {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.typ {
		font-weight: 700;
		font-size: 0.9rem;
	}

	.werkzeuge {
		display: flex;
		gap: var(--space-1);
	}

	.werkzeuge button {
		min-width: 2.2rem;
		min-height: 2.2rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}

	.werkzeuge button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.werkzeuge .weg {
		border-color: var(--color-crit);
		color: var(--color-crit);
	}

	.text-feld,
	.darstellung select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.darstellung {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.85rem;
	}

	.darstellung .fett {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	.hinweis {
		margin: 0;
		font-size: 0.8rem;
		color: var(--color-text-muted, inherit);
		opacity: 0.8;
	}

	.hinweis code {
		font-family: ui-monospace, monospace;
	}

	.leer {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.hinzufuegen {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.hinzufuegen select {
		flex: 1 1 12rem;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}

	.hinzufuegen button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
</style>
