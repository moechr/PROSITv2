<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { beforeNavigate } from '$app/navigation';
	import { onMount } from 'svelte';

	/**
	 * Zeigt ungespeicherte Änderungen an -- und bringt den Speichern-Knopf
	 * gleich mit (hands-on gewünscht, 2026-08-16: "sämtliche einstellungen die
	 * ein speichern bedingen ... sollte man auf der jeweiligen konfig seite
	 * ansehen, dass es noch ungespeicherte änderungen sind - damit man es nicht
	 * vergisst zu speichern, weil der speichern button schlecht sichtbar sein
	 * kann").
	 *
	 * Bewusst nicht bloß ein Hinweis, sondern eine **Handlungsleiste**: Ein
	 * Vermerk "ungespeichert" irgendwo auf der Seite löst das Problem nur halb
	 * -- man muss den Knopf danach immer noch suchen. Hier klebt er unten am
	 * Rand und ist damit von jeder Scrollposition aus erreichbar.
	 *
	 * Sie erscheint NUR bei Änderungen. Eine dauerhaft sichtbare Leiste nähme
	 * auf einem Tablet ständig Platz weg und wäre nach einer Stunde unsichtbar
	 * wie jede andere Dauereinblendung.
	 *
	 * Zusätzlich zwei Auffangnetze für den Fall, dass sie trotzdem übersehen
	 * wird: eine Rückfrage beim Wegnavigieren innerhalb der App und die
	 * Browser-Rückfrage beim Schließen des Tabs.
	 */
	let {
		dirty,
		saving = false,
		gespeichert = false,
		onSave,
		label
	}: {
		/** true, sobald sich etwas gegenüber dem gespeicherten Stand unterscheidet. */
		dirty: boolean;
		saving?: boolean;
		/** Kurz nach dem Speichern true -- bestätigt sichtbar, dass es durch ist. */
		gespeichert?: boolean;
		onSave: () => void;
		label?: string;
	} = $props();

	/**
	 * Innerhalb der App: SvelteKit-Navigation abfangen. Ohne das ist ein
	 * versehentlicher Klick auf einen anderen Verwaltungs-Reiter alles, was es
	 * braucht, um die Arbeit zu verlieren.
	 *
	 * Der Text nennt ausdrücklich, was verloren geht, und beide Knöpfe sagen,
	 * was sie tun. Vorher stand hier "Diese Seite wirklich verlassen?" -- wer
	 * gerade auf "Abmelden" getippt hatte, sah ein Browser-Fenster, das von
	 * einer Seite sprach, und blieb nach dem Wegtippen unverändert in der
	 * Verwaltung stehen. Das kam als "das Abmelden geht nicht mehr" zurück
	 * (2026-08-16) -- die Sperre wirkte wie ein Defekt, weil sie nicht sagte,
	 * worauf sie sich bezieht.
	 */
	beforeNavigate((navigation) => {
		if (!dirty || saving) return;
		const ziel = navigation.to?.url.pathname ?? '';
		if (!confirm(ziel === '/' ? t('speichern.verlorenAbmelden') : t('speichern.verlorenWeiter'))) {
			navigation.cancel();
		}
	});

	// Tab schließen/neu laden: Die Browser-Rückfrage ist das Einzige, was hier
	// greift -- Text und Aussehen bestimmt der Browser, nicht wir.
	onMount(() => {
		const warnen = (e: BeforeUnloadEvent) => {
			if (!dirty || saving) return;
			e.preventDefault();
		};
		window.addEventListener('beforeunload', warnen);
		return () => window.removeEventListener('beforeunload', warnen);
	});
</script>

{#if dirty || saving || gespeichert}
	<div class="speicher-leiste" class:fertig={gespeichert && !dirty && !saving} role="status">
		<span class="text">
			{#if saving}
				{t('speichern.speichert')}
			{:else if gespeichert && !dirty}
				{t('speichern.gespeichert')}
			{:else}
				<strong>{t('speichern.ungespeichert')}</strong> {t('speichern.wirkenErst')}
			{/if}
		</span>
		{#if dirty || saving}
			<button type="button" disabled={saving} onclick={onSave}>{saving ? t('speichern.speichert') : (label ?? t('speichern.speichern'))}</button>
		{/if}
	</div>
{/if}

<style>
	.speicher-leiste {
		position: sticky;
		bottom: 0;
		z-index: 20;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-top: var(--space-4);
		padding: var(--space-3);
		border: 2px solid var(--color-warn);
		border-radius: var(--radius);
		/* Deckend, nicht durchscheinend: Sie liegt über dem Inhalt, und ein
		   durchschimmernder Text darunter macht beides schlechter lesbar. */
		background: var(--color-surface);
		box-shadow: 0 -4px 16px rgb(0 0 0 / 0.12);
	}

	/* Der Erfolgsfall ist keine Warnung mehr -- gleiche Stelle, ruhigere Farbe. */
	.speicher-leiste.fertig {
		border-color: var(--color-ok, var(--color-border));
	}

	.text {
		flex: 1 1 12rem;
		min-width: 0;
		font-size: 0.95rem;
	}

	button {
		flex: 0 0 auto;
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
