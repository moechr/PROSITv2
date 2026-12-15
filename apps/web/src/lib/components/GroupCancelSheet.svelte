<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { catalog } from '$lib/catalog.svelte';
	import { lineStatusLabel, shortLineId, type ServerLine } from '$lib/orderstate/orderStatus';

	/**
	 * Stornieren aus einer zusammengefassten Position heraus, mit Auswahl
	 * welcher Einheiten (hands-on gewünscht, 2026-08-27: "ein storno auch für
	 * die zusammengefassten produkte zu haben inkl auswahl welcher artikel
	 * dann storniert werden soll").
	 *
	 * Bisher ging Stornieren nur je Einzelposition: Gruppe aufklappen, dann
	 * jede Einheit einzeln antippen und jede einzeln bestätigen. Bei "4× Bier,
	 * davon 2 zurück" waren das vier Handgriffe und zwei Rückfragen -- am
	 * Tisch, während der Gast wartet.
	 *
	 * Bewusst mit Auswahl statt eines "alle stornieren"-Knopfes: Der häufige
	 * Fall ist genau der TEILrückzug ("zwei davon zurück"), nicht das komplette
	 * Zurücknehmen. Ein Knopf, der immer alles nimmt, würde daneben eine zweite
	 * Bedienlogik aufmachen -- und ein Fehltipp wäre teuer.
	 */
	let {
		name,
		lines,
		onConfirm,
		onClose
	}: {
		name: string;
		/** Nur die tatsächlich stornierbaren Einheiten der Gruppe -- der Aufrufer filtert. */
		lines: ServerLine[];
		onConfirm: (lineIds: string[]) => void;
		onClose: () => void;
	} = $props();

	let gewaehlt = $state(new Set<string>());

	function umschalten(lineId: string) {
		const next = new Set(gewaehlt);
		if (next.has(lineId)) next.delete(lineId);
		else next.add(lineId);
		gewaehlt = next;
	}

	function alleUmschalten() {
		gewaehlt = gewaehlt.size === lines.length ? new Set() : new Set(lines.map((l) => l.lineId));
	}

	let anzahl = $derived(gewaehlt.size);
	/**
	 * Schon bezahlte Einheiten in der Auswahl: Dann muss jemand ans
	 * Portemonnaie. Derselbe Hinweis wie bei der Einzelstornierung -- nur hier
	 * als Summe über die Auswahl, weil es mehrere sein können.
	 */
	let rueckgabeBetrag = $derived(
		lines
			.filter((l) => gewaehlt.has(l.lineId))
			.reduce((summe, l) => summe + (l.paidAmount ?? 0), 0)
	);
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>{t('storno.titel', { name })}</h2>
	<p class="hint">{t('storno.welche')}</p>

	<button class="alle" onclick={alleUmschalten}>
		{gewaehlt.size === lines.length ? t('storno.auswahlAufheben') : t('storno.alleAuswaehlen', { anzahl: lines.length })}
	</button>

	<ul class="units">
		{#each lines as line (line.lineId)}
			<li>
				<label class="unit">
					<input
						type="checkbox"
						checked={gewaehlt.has(line.lineId)}
						onchange={() => umschalten(line.lineId)}
					/>
					<span class="unit-text">
						<span class="unit-id">#{shortLineId(line.lineId)}</span>
						<span class="unit-status">{lineStatusLabel(line.status, catalog.bonGiltAlsErledigt(line.stationId))}</span>
						{#if (line.paidAmount ?? 0) > 0}
							<!-- Sichtbar machen, BEVOR storniert wird -- danach ist es eine
							     offene Rückerstattung, um die sich jemand kümmern muss. -->
							<span class="unit-paid">{t('storno.bezahlt', { betrag: betrag(line.paidAmount ?? 0) })}</span>
						{/if}
					</span>
				</label>
			</li>
		{/each}
	</ul>

	{#if rueckgabeBetrag > 0}
		<p class="warnung" role="alert">
			{t('storno.rueckgabe', { betrag: betrag(rueckgabeBetrag) })}
		</p>
	{/if}

	<button class="primary" onclick={() => onConfirm([...gewaehlt])} disabled={anzahl === 0}>
		{anzahl === 0 ? t('storno.nichtsAusgewaehlt') : t('storno.anzahlStornieren', { anzahl })}
	</button>
	<button class="close" onclick={onClose}>{t('allgemein.abbrechen')}</button>
</div>
</div>

<style>
	/* z-index 46/47 statt der bisherigen 40/41 -- sonst läge dieses Sheet bei
	   genügend Inhalt unsichtbar hinter `.sticky-head` in
	   tables/[id]/+page.svelte (z-index 45 seit dem 2026-09-02er
	   Warenkorb-Fix; wird auch aus "Meine Bestellungen" heraus geöffnet,
	   dort ist die Kopfzeile bei z-index 5 geblieben -- schadet dort also
	   nicht). Gleicher Fund/gleiche Lösung wie in MixSheet.svelte, dort
	   ausführlicher begründet. */
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 46;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		max-height: 85vh;
		overflow-y: auto;
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4);
		padding-bottom: calc(var(--space-5) + var(--safe-bottom));
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 47;
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.15rem;
	}

	.hint {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.alle {
		width: 100%;
		min-height: var(--tap-min);
		margin-bottom: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.units {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.unit {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		cursor: pointer;
	}

	.unit-text {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
		min-width: 0;
	}

	.unit-id {
		font-family: ui-monospace, monospace;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.unit-status {
		font-size: 0.85rem;
		font-weight: 600;
	}

	.unit-paid {
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--color-crit);
	}

	.warnung {
		margin: 0 0 var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-crit);
		border-radius: var(--radius-sm);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.primary,
	.close {
		width: 100%;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
		margin-bottom: var(--space-2);
	}

	.primary {
		border: 1px solid transparent;
		background: var(--color-crit);
		color: white;
	}

	.primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.close {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}
</style>
