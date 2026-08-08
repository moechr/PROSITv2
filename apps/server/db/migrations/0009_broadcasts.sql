-- Broadcast-Nachrichten (Ebene 11, Backlog-Idee hands-on gemeldet, 2026-08-08:
-- "als weitere komponente des tools könnte man einen broadcast chat einbauen
-- um nachrichten an alle zu senden. die haben dann eine inbox und können
-- diese lesen. das ist gedacht um stationen und bedienungen zu
-- informieren."). Bewusst denkbar einfach: keine Empfänger-Auswahl (immer an
-- alle), kein Server-seitiges Gelesen/Ungelesen pro Person -- es gibt kein
-- echtes Personal-Login über den lokalen Session-Namen hinaus (siehe
-- data/mock.ts), "gelesen" wird deshalb rein clientseitig pro Gerät
-- getrackt (localStorage, siehe broadcast.svelte.ts).
create table broadcasts (
	id uuid primary key default gen_random_uuid(),
	event_id uuid not null references events(id) on delete cascade,
	sender_name text not null,
	message text not null,
	created_at timestamptz not null default now()
);

create index broadcasts_event_id_created_at_idx on broadcasts (event_id, created_at desc);
