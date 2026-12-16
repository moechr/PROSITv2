<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { kiosk } from '$lib/kiosk.svelte';
	import { i18n, t } from '$lib/i18n/index.svelte';
	import {
		SONDERZEICHEN_REIHEN,
		ZAHLEN_REIHE,
		ZIFFERN_REIHEN,
		buchstabenReihen,
		zahlenUmschalt,
		anordnungFuer,
		einfuegen,
		istEchterTastendruck,
		istTextfeld,
		loeschen,
		type Anordnung,
		type Textfeld
	} from '$lib/bildschirmtastatur';

	/**
	 * Bildschirmtastatur für Stationsdisplays (hands-on gewünscht, 2026-09-06:
	 * "auch eine tastatur die ausklappt sollte es geben").
	 *
	 * In der App statt im System, und das ist keine Stilfrage: Der
	 * Kiosk-Compositor cage bietet das Protokoll nicht an, auf dem jede
	 * Wayland-Bildschirmtastatur aufsetzt -- gemessen, nicht vermutet
	 * (`wvkbd`: "layer_shell not available"). Die einzige Alternative wäre ein
	 * anderer Compositor gewesen, also mehr bewegliche Teile auf genau den
	 * Geräten, die am Festtag einfach laufen müssen.
	 *
	 * Klappt auf, sobald ein Textfeld den Fokus bekommt, und wählt selbst
	 * Ziffern oder Buchstaben (siehe `anordnungFuer`). Nur im Kiosk-Modus --
	 * auf einem Tablet stünden sonst zwei Tastaturen übereinander.
	 *
	 * Die Tasten dürfen dem Feld den Fokus NICHT wegnehmen, sonst klappt die
	 * Tastatur beim ersten Tippen wieder zu und der Cursor springt. Deshalb
	 * wird auf der ganzen Fläche `pointerdown`/`mousedown` abgefangen; die
	 * eigentliche Aktion läuft über `click`.
	 */

	let ziel = $state<Textfeld | null>(null);
	let anordnung = $state<Anordnung>('buchstaben');
	let umschalt = $state(false);
	let flaeche = $state<HTMLElement | null>(null);

	let sichtbar = $derived(kiosk.aktiv && ziel !== null);
	let reihen = $derived(buchstabenReihen(i18n.sprache));
	let zahlenOben = $derived(zahlenUmschalt(i18n.sprache));

	function oeffnen(el: Textfeld) {
		ziel = el;
		anordnung = anordnungFuer(el);
		umschalt = false;
		// Nach dem Aufklappen das Feld über die Tastatur holen -- sonst tippt
		// man blind in ein verdecktes Feld am unteren Bildrand.
		requestAnimationFrame(() => el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }));
	}

	function schliessen() {
		ziel = null;
		umschalt = false;
	}

	/** Das Feld ist nach einem Seitenwechsel womöglich gar nicht mehr da. */
	function aktivesZiel(): Textfeld | null {
		if (ziel?.isConnected) return ziel;
		schliessen();
		return null;
	}

	function zeichen(z: string) {
		const el = aktivesZiel();
		if (!el) return;
		// ß bleibt ß: "SS" wäre im Namensfeld schlicht falsch.
		einfuegen(el, umschalt && z !== 'ß' ? z.toUpperCase() : z);
		umschalt = false;
	}

	/** Zahlenreihe: mit Umschalt das Zeichen darüber wie auf der echten Tastatur. */
	function zahl(i: number) {
		const el = aktivesZiel();
		if (!el) return;
		einfuegen(el, umschalt ? zahlenOben[i] : ZAHLEN_REIHE[i]);
		umschalt = false;
	}

	/** Sonderzeichen werden so eingefügt, wie sie sind -- kein Umschalt. */
	function sonderzeichen(z: string) {
		const el = aktivesZiel();
		if (el) einfuegen(el, z);
	}

	function zuruecktaste() {
		const el = aktivesZiel();
		if (el) loeschen(el);
	}

	/**
	 * Wie Enter auf einer echten Tastatur: Wer auf Enter reagiert (etwa die
	 * Anmeldung), bekommt es mit; steckt das Feld in einem Formular, wird es
	 * abgeschickt. Danach klappt die Tastatur zu -- das Feld ist fertig.
	 */
	function fertig() {
		const el = aktivesZiel();
		if (!el) return;
		const ereignis = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
		el.dispatchEvent(ereignis);
		// Ein Handler, der Enter selbst erledigt, verhindert üblicherweise die
		// Standardaktion -- dann nicht zusätzlich abschicken, sonst doppelt.
		if (!ereignis.defaultPrevented && el.form && typeof el.form.requestSubmit === 'function') {
			el.form.requestSubmit();
		}
		el.blur();
		schliessen();
	}

	function ausblenden() {
		ziel?.blur();
		schliessen();
	}

	onMount(() => {
		function beiFokus(e: FocusEvent) {
			if (kiosk.aktiv && istTextfeld(e.target)) oeffnen(e.target);
		}
		function beiVerlust() {
			// Erst nach dem Fokuswechsel entscheiden: Springt der Fokus in ein
			// anderes Textfeld, übernimmt `beiFokus`, und die Tastatur bleibt
			// offen, statt kurz zu- und wieder aufzuklappen.
			setTimeout(() => {
				if (!istTextfeld(document.activeElement)) schliessen();
			}, 0);
		}
		function beiEchterTaste(e: KeyboardEvent) {
			// Hängt doch eine echte Tastatur dran und wird benutzt (beim
			// Einrichten real so, an A steckte ein Funkempfänger), verdeckt
			// die eingeblendete nur den Bildschirm. Eigene Tastendrücke dieser
			// Komponente sind nie `isTrusted`.
			if (ziel && istEchterTastendruck(e)) schliessen();
		}
		document.addEventListener('focusin', beiFokus);
		document.addEventListener('focusout', beiVerlust);
		document.addEventListener('keydown', beiEchterTaste, true);
		return () => {
			document.removeEventListener('focusin', beiFokus);
			document.removeEventListener('focusout', beiVerlust);
			document.removeEventListener('keydown', beiEchterTaste, true);
		};
	});

	afterNavigate(() => {
		if (ziel && !ziel.isConnected) schliessen();
	});

	// Platz schaffen: Ohne den Abstand unten läge der untere Teil der Seite
	// dauerhaft unter der Tastatur und ließe sich nicht mehr hochscrollen.
	$effect(() => {
		if (!sichtbar || !flaeche) return;
		document.body.style.paddingBottom = `${flaeche.offsetHeight}px`;
		return () => {
			document.body.style.paddingBottom = '';
		};
	});

	function nichtFokussieren(e: Event) {
		e.preventDefault();
	}

	// Die Tasten duerfen dem Feld den Fokus nicht wegnehmen (siehe oben). Als
	// Listener statt als Attribut an der Flaeche: Das ist Fokusfuehrung, keine
	// Bedienaktion -- die Tasten selbst bleiben ganz normale Knoepfe.
	$effect(() => {
		const el = flaeche;
		if (!el) return;
		el.addEventListener('pointerdown', nichtFokussieren);
		el.addEventListener('mousedown', nichtFokussieren);
		return () => {
			el.removeEventListener('pointerdown', nichtFokussieren);
			el.removeEventListener('mousedown', nichtFokussieren);
		};
	});
</script>

{#if sichtbar}
	<div
		class="bildschirmtastatur"
		data-modal-ausnahme
		role="group"
		aria-label={t('tastatur.bezeichnung')}
		bind:this={flaeche}
	>
		{#if anordnung === 'buchstaben'}
			<div class="reihe">
				{#each ZAHLEN_REIHE as z, i (z)}
					<button type="button" tabindex="-1" class="taste zahl" onclick={() => zahl(i)}>{umschalt ? zahlenOben[i] : z}</button>
				{/each}
			</div>
			{#each reihen as reihe, i (i)}
				<div class="reihe">
					{#if i === 2}
						<button
							type="button"
							tabindex="-1"
							class="taste funktion"
							class:an={umschalt}
							aria-pressed={umschalt}
							aria-label={t('tastatur.grossbuchstabe')}
							onclick={() => (umschalt = !umschalt)}>⇧</button
						>
					{/if}
					{#each reihe as z (z)}
						<button type="button" tabindex="-1" class="taste" onclick={() => zeichen(z)}
							>{umschalt && z !== 'ß' ? z.toUpperCase() : z}</button
						>
					{/each}
					{#if i === 2}
						<button type="button" tabindex="-1" class="taste funktion" aria-label={t('tastatur.loeschen')} onclick={zuruecktaste}
							>⌫</button
						>
					{/if}
				</div>
			{/each}
			<div class="reihe">
				<button type="button" tabindex="-1" class="taste funktion" onclick={() => (anordnung = 'zeichen')}>#+=</button>
				<button type="button" tabindex="-1" class="taste" onclick={() => zeichen(',')}>,</button>
				<button type="button" tabindex="-1" class="taste leertaste" onclick={() => zeichen(' ')}>{t('tastatur.leerzeichen')}</button>
				<button type="button" tabindex="-1" class="taste" onclick={() => zeichen('.')}>.</button>
				<button type="button" tabindex="-1" class="taste" onclick={() => zeichen('-')}>-</button>
				<button type="button" tabindex="-1" class="taste fertig" onclick={fertig}>{t('tastatur.fertig')}</button>
				<button type="button" tabindex="-1" class="taste funktion" aria-label={t('tastatur.ausblenden')} onclick={ausblenden}
					>⌄</button
				>
			</div>
		{:else if anordnung === 'zeichen'}
			{#each SONDERZEICHEN_REIHEN as reihe, i (i)}
				<div class="reihe">
					{#each reihe as z (z)}
						<button type="button" tabindex="-1" class="taste" onclick={() => sonderzeichen(z)}>{z}</button>
					{/each}
					{#if i === 2}
						<button type="button" tabindex="-1" class="taste funktion" aria-label={t('tastatur.loeschen')} onclick={zuruecktaste}
							>⌫</button
						>
					{/if}
				</div>
			{/each}
			<div class="reihe">
				<button type="button" tabindex="-1" class="taste funktion" onclick={() => (anordnung = 'buchstaben')}>ABC</button>
				<button type="button" tabindex="-1" class="taste" onclick={() => sonderzeichen(',')}>,</button>
				<button type="button" tabindex="-1" class="taste leertaste" onclick={() => sonderzeichen(' ')}>{t('tastatur.leerzeichen')}</button>
				<button type="button" tabindex="-1" class="taste" onclick={() => sonderzeichen('.')}>.</button>
				<button type="button" tabindex="-1" class="taste" onclick={() => sonderzeichen('-')}>-</button>
				<button type="button" tabindex="-1" class="taste fertig" onclick={fertig}>{t('tastatur.fertig')}</button>
				<button type="button" tabindex="-1" class="taste funktion" aria-label={t('tastatur.ausblenden')} onclick={ausblenden}
					>⌄</button
				>
			</div>
		{:else}
			<div class="ziffernblock">
				{#each ZIFFERN_REIHEN as reihe, i (i)}
					<div class="reihe">
						{#each reihe as z (z)}
							<button type="button" tabindex="-1" class="taste ziffer" onclick={() => zeichen(z)}>{z}</button>
						{/each}
					</div>
				{/each}
				<div class="reihe">
					<button type="button" tabindex="-1" class="taste ziffer funktion" onclick={() => (anordnung = 'buchstaben')}
						>ABC</button
					>
					<button type="button" tabindex="-1" class="taste ziffer" onclick={() => zeichen('0')}>0</button>
					<button
						type="button"
						tabindex="-1"
						class="taste ziffer funktion"
						aria-label={t('tastatur.loeschen')}
						onclick={zuruecktaste}>⌫</button
					>
				</div>
				<div class="reihe">
					<button type="button" tabindex="-1" class="taste fertig" onclick={fertig}>{t('tastatur.fertig')}</button>
					<button type="button" tabindex="-1" class="taste funktion" aria-label={t('tastatur.ausblenden')} onclick={ausblenden}
						>⌄</button
					>
				</div>
			</div>
		{/if}
	</div>
{/if}

<style>
	/* Über allem, auch über Dialogen: Ein Textfeld in einem Dialog braucht die
	   Tastatur genauso, und darunter läge sie unerreichbar. */
	.bildschirmtastatur {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 10000;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-2) calc(var(--space-2) + env(safe-area-inset-bottom));
		background: var(--color-bg);
		border-top: 1px solid var(--color-border);
		box-shadow: 0 -4px 16px rgb(0 0 0 / 18%);
		/* Tippen soll nicht markieren oder das Kontextmenü öffnen. */
		user-select: none;
		-webkit-user-select: none;
		touch-action: manipulation;
	}

	.reihe {
		display: flex;
		gap: var(--space-2);
		justify-content: center;
	}

	.taste {
		flex: 1 1 0;
		max-width: 5.5rem;
		min-height: calc(var(--tap-min) + 0.5rem);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 700;
		font-size: 1.2rem;
	}

	.taste:active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.funktion {
		background: var(--color-accent-soft);
		font-size: 1rem;
	}

	.funktion.an {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.leertaste {
		flex: 5 1 0;
		max-width: none;
		font-size: 0.95rem;
		font-weight: 600;
	}

	.fertig {
		flex: 2 1 0;
		max-width: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 1rem;
	}

	/* Der Ziffernblock bleibt schmal und mittig -- drei riesige Tasten über
	   die ganze Bildschirmbreite wären schwerer zu treffen, nicht leichter. */
	.ziffernblock {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: min(100%, 26rem);
		margin: 0 auto;
	}

	.ziffernblock .taste {
		max-width: none;
	}

	.ziffer {
		font-size: 1.5rem;
	}

	/* Die Zahlenreihe etwas flacher, damit die Tastatur durch die zusätzliche
	   Reihe nicht zu viel vom Bildschirm nimmt. */
	.zahl {
		min-height: var(--tap-min);
		font-size: 1.05rem;
	}
</style>
