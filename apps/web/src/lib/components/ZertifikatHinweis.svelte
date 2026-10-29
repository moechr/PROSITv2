<script lang="ts">
	import { gebietsschema, t } from '$lib/i18n/index.svelte';
	import { haStatus } from '$lib/haStatus.svelte';

	/**
	 * Warnt in der Verwaltung, bevor das TLS-Zertifikat abläuft (siehe
	 * apps/server/src/zertifikat.ts).
	 *
	 * Nur in der Verwaltung, nicht in allen Ansichten wie HaBanner: Eine
	 * Bedienung kann daran nichts ändern, und am Festtag ist es dafür ohnehin
	 * zu spät -- im Zelt fehlt das Internet für die Erneuerung. Wer die
	 * Verwaltung beim Einrichten öffnet, soll es sehen, solange noch Zeit ist.
	 *
	 * Ab 30 Tagen Rest: Let's Encrypt stellt 90 Tage aus, acme.sh/Caddy
	 * erneuern ab 30 Tagen Rest von selbst. Steht hier eine Warnung, ist diese
	 * automatische Erneuerung also schon ausgeblieben -- der Server lief nicht
	 * oder hatte kein Internet.
	 */
	const AB_TAGEN = 30;

	let zertifikat = $derived(haStatus.zertifikat);
	let datum = $derived(
		zertifikat ? new Date(zertifikat.gueltigBis).toLocaleDateString(gebietsschema(), { dateStyle: 'medium' }) : ''
	);
</script>

{#if zertifikat && zertifikat.restTage < 0}
	<div class="zertifikat kritisch" role="alert">{t('zertifikat.abgelaufen', { datum })}</div>
{:else if zertifikat && zertifikat.restTage <= AB_TAGEN}
	<div class="zertifikat warnung" role="alert">{t('zertifikat.laeuftAb', { tage: zertifikat.restTage, datum })}</div>
{/if}

<style>
	.zertifikat {
		font-weight: 600;
		font-size: 0.9rem;
		line-height: 1.35;
		padding: var(--space-2) var(--space-4);
	}

	.zertifikat.warnung {
		background: var(--color-warn-bg);
		color: var(--color-warn);
		border-bottom: 2px solid var(--color-warn);
	}

	.zertifikat.kritisch {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		border-bottom: 2px solid var(--color-crit);
	}
</style>
