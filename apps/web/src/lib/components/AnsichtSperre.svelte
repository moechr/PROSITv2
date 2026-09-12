<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { goto } from '$app/navigation';
	import { friendlyError } from '$lib/friendlyError';
	import { session } from '$lib/session.svelte';
	import { zugriff } from '$lib/zugriff.svelte';
	import type { Ansicht } from '$lib/admin/api';

	/**
	 * Riegel vor einer kritischen Ansicht (Migration 0031, hands-on gewünscht
	 * 2026-08-16: "ich möchte einschränken können, wer was sieht ... Kritische
	 * bereiche bedürfen einer pin").
	 *
	 * Prüft zwei Dinge in dieser Reihenfolge:
	 *
	 * 1. **Darf die Person hier überhaupt hin?** Wenn nicht, gibt es keinen
	 *    PIN-Dialog -- ein PIN würde daran nichts ändern, und ihn anzubieten
	 *    lüde zum Raten ein.
	 * 2. **Hat sie einen PIN hinterlegt?** Dann einmal je Sitzung abfragen.
	 *    Ohne PIN passiert nichts -- so ausdrücklich gewünscht.
	 *
	 * Aus dem früheren `(verwaltung)/+layout.svelte` herausgezogen, weil die
	 * POS-Kasse denselben Riegel braucht. Zwei Kopien desselben Sperrbildschirms
	 * wären zwei Stellen, an denen der Rückweg vergessen werden kann -- und
	 * genau der hat hier schon einmal gefehlt (2026-08-13, "unmöglich wieder
	 * zurück zu kommen").
	 */
	let {
		view,
		titel,
		children
	}: {
		view: Ansicht;
		/** Für die Überschrift des Sperrbildschirms, z. B. "Verwaltung". */
		titel: string;
		children: import('svelte').Snippet;
	} = $props();

	let pinInput = $state('');
	let pinError = $state('');
	let checking = $state(false);

	let darf = $derived(session.darf(view));
	let gesperrt = $derived(zugriff.gesperrt(view, session.pinSet));

	async function submitPin() {
		if (!pinInput.trim()) return;
		checking = true;
		pinError = '';
		try {
			const ok = await zugriff.freischalten(view, pinInput.trim());
			if (!ok) pinError = t('sperre.pinFalsch');
			pinInput = '';
		} catch (err) {
			// Ohne Verbindung lässt sich der PIN nicht prüfen -- das ist keine
			// Falscheingabe und muss anders klingen, sonst tippt jemand
			// minutenlang einen richtigen PIN erneut ein.
			pinError = friendlyError(err, t('sperre.pinPruefFehler'));
		} finally {
			checking = false;
		}
	}

	function zurueck() {
		zugriff.alleSperren();
		goto('/');
	}

	/** Fokussiert das PIN-Feld beim Erscheinen -- `use:` statt `autofocus`-Attribut (a11y-Lint). */
	function focusOnMount(node: HTMLElement) {
		node.focus();
	}
</script>

{#if !darf}
	<div class="lock-screen">
		<h1>{t('sperre.keinZugriff')}</h1>
		<p class="hint">
			{t('sperre.nichtFreigegeben', { wer: session.currentUser ?? t('sperre.diesesGeraet'), titel })}
		</p>
		<button class="leave" onclick={zurueck}>{t('sperre.zurueck')}</button>
	</div>
{:else if gesperrt}
	<div class="lock-screen">
		<h1>{t('sperre.gesperrt', { titel })}</h1>
		<p class="hint">{t('sperre.pinBitte')}</p>
		<form onsubmit={(e) => (e.preventDefault(), submitPin())}>
			<input
				type="password"
				inputmode="numeric"
				autocomplete="off"
				bind:value={pinInput}
				placeholder={t('anmeldung.pin')}
				aria-label={t('anmeldung.pin')}
				use:focusOnMount
			/>
			{#if pinError}
				<p class="error">{pinError}</p>
			{/if}
			<button type="submit" disabled={checking || !pinInput.trim()}>{checking ? t('sperre.prueft') : t('sperre.entsperren')}</button>
		</form>
		<!-- Der Rückweg gehört auf JEDEN Sperrbildschirm: Ohne ihn ist ein Gerät
		     hier gefangen, wenn niemand den PIN weiß. -->
		<button class="leave" onclick={zurueck}>{t('sperre.zurueck')}</button>
	</div>
{:else}
	{@render children()}
{/if}

<style>
	.lock-screen {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		padding: var(--space-4);
		text-align: center;
	}

	.lock-screen .hint {
		margin: 0;
		max-width: 24rem;
		color: var(--color-text-muted);
	}

	.lock-screen form {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		width: 100%;
		max-width: 16rem;
	}

	.lock-screen input {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		font: inherit;
		font-size: 1.2rem;
		text-align: center;
		letter-spacing: 0.2em;
	}

	.lock-screen .error {
		margin: 0;
		color: var(--color-crit);
		font-weight: 600;
		font-size: 0.9rem;
	}

	.lock-screen button[type='submit'] {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.lock-screen button[type='submit']:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.leave {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
</style>
