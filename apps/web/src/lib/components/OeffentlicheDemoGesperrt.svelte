<!--
	Ersatzansicht für Verwaltungsseiten, die in der öffentlichen Vorführung
	(`PUBLIC_DEMO=true`) nicht verfügbar sind -- Personal, Drucker, Geräte,
	Sicherung (hands-on abgestimmt 2026-08-31, tabweise durchgegangen).

	Reine Höflichkeit, kein Schutz: Der eigentliche Schutz sitzt serverseitig
	(`GESPERRT_IM_OEFFENTLICHEN_DEMO` in auth/requireAuth.ts) und greift auch
	dann, wenn diese Meldung übersprungen oder umgangen wird. Ohne sie würde
	ein Besucher, der einen dieser Reiter über einen alten Link oder ein
	Lesezeichen direkt aufruft (das Menü zeigt sie ja schon nicht mehr, siehe
	(verwaltung)/+layout.svelte), nur eine rohe 403-Antwort seiner eigenen
	Datenabfrage sehen -- verwirrend statt erklärend.
-->
<div class="gesperrt">
	<p class="titel">Nicht in der öffentlichen Vorführung verfügbar</p>
	<p class="text">
		Dieser Bereich ist in dieser Vorführinstanz bewusst nicht erreichbar. Auf einem echten System steht er wie
		gewohnt zur Verfügung.
	</p>
</div>

<style>
	.gesperrt {
		margin: var(--space-4);
		padding: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.titel {
		margin: 0 0 var(--space-2);
		font-weight: 600;
	}

	.text {
		margin: 0;
		color: var(--color-text-muted);
	}
</style>
