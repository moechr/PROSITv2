<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { broadcast, formatBroadcastTime } from '$lib/broadcast.svelte';
	import BroadcastSheet from './BroadcastSheet.svelte';

	/**
	 * Aktives Toast für neu eintreffende Broadcast-Nachrichten (Ebene 11,
	 * hands-on gemeldet, 2026-08-08: "wenn eine neue nachricht reinkommt
	 * gerne so anzeigen, dass es auch gesehen wird und nicht nur versteckt").
	 * Ergänzt (ersetzt nicht) den bestehenden Ungelesen-Punkt auf dem
	 * Menü-Icon: das Toast ist die sofort auffallende Unterbrechung im
	 * Moment des Eintreffens, der Punkt bleibt die dauerhafte Erinnerung,
	 * falls das Toast verpasst/weggeklickt wurde, bevor die Nachricht
	 * tatsächlich gelesen wurde. App-weit im Root-Layout gemountet, damit es
	 * unabhängig von der gerade aktiven Rolle (Bedienung/Ausgabe/Verwaltung)
	 * auffällt.
	 */
	const AUTO_DISMISS_MS = 6000;

	let sheetOpen = $state(false);
	let dismissTimer: ReturnType<typeof setTimeout> | null = null;

	$effect(() => {
		if (!broadcast.latestToast) return;
		if (dismissTimer) clearTimeout(dismissTimer);
		dismissTimer = setTimeout(() => broadcast.dismissToast(), AUTO_DISMISS_MS);
		return () => {
			if (dismissTimer) clearTimeout(dismissTimer);
		};
	});

	function openInbox() {
		broadcast.dismissToast();
		sheetOpen = true;
	}
</script>

{#if broadcast.latestToast}
	{@const msg = broadcast.latestToast}
	<div class="toast-wrap" data-modal-ausnahme>
		<button class="toast" onclick={openInbox}>
			<span class="icon" aria-hidden="true">
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
				</svg>
			</span>
			<span class="body">
				<span class="meta">
					<span class="sender">{msg.senderName}</span>
					<span class="time">{formatBroadcastTime(msg.createdAt)}</span>
				</span>
				<span class="text">{msg.message}</span>
			</span>
		</button>
		<button class="dismiss" onclick={() => broadcast.dismissToast()} aria-label={t('nachrichten.ausblenden')}>✕</button>
	</div>
{/if}

{#if sheetOpen}
	<BroadcastSheet onClose={() => (sheetOpen = false)} />
{/if}

<style>
	.toast-wrap {
		position: fixed;
		/* Zusätzlich zur Aussparung oben (Statusleiste/Dynamic Island), nicht
		   ersetzend -- sonst klebt der Toast auf einem iPhone direkt unter
		   der Kerbe statt mit dem gewohnten Abstand. */
		top: calc(var(--space-3) + var(--safe-top));
		left: var(--space-3);
		right: var(--space-3);
		z-index: 70;
		display: flex;
		align-items: stretch;
		gap: var(--space-2);
		animation: toast-in 0.2s ease-out;
	}

	@keyframes toast-in {
		from {
			opacity: 0;
			transform: translateY(-0.5rem);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	.toast {
		flex: 1;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: var(--space-3);
		border: none;
		border-radius: var(--radius);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		text-align: left;
		cursor: pointer;
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
	}

	.icon {
		flex-shrink: 0;
		display: inline-flex;
	}

	.body {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.1em;
	}

	.meta {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
	}

	.sender {
		font-weight: 700;
		font-size: 0.8rem;
		opacity: 0.9;
	}

	.time {
		font-size: 0.72rem;
		opacity: 0.75;
	}

	.text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.dismiss {
		flex-shrink: 0;
		width: var(--tap-min);
		border: none;
		border-radius: var(--radius);
		background: var(--color-surface);
		color: var(--color-text-muted);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
		cursor: pointer;
	}
</style>
