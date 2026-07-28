/**
 * Personal-Fixtures fürs Login (Personalauswahl). Bewusst weiterhin lokal
 * statt vom Server: es gibt noch kein echtes Login/keine echten
 * Personal-Datensätze (orders.waiter_name ist Freitext, siehe
 * apps/server/db/migrations/0002_add_waiter_name.sql) — Produkte/Räume/
 * Stationen kommen dagegen seit der Server-Anbindung aus $lib/catalog.svelte.
 */
export const staff = [
	{ id: 'u-1', name: 'Manuel' },
	{ id: 'u-2', name: 'Christian' },
	{ id: 'u-3', name: 'Andrea' }
];
