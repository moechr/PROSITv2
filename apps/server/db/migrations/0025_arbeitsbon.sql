-- Arbeitsbon: dritter Betriebsmodus je Ausgabestelle + Storno-Bon.
--
-- Hands-on korrigiert (2026-08-12): "den modus braucht es doch wieder - der
-- modus soll pro station auswählbar sein". Damit gibt es DREI Betriebsarten,
-- nicht zwei:
--
--   'kein'           rein digital, es entsteht nie ein Bon
--   'fertigstellung' Laufzettel beim Abschließen (bisheriger Standard)
--   'eingang'        Arbeitsbon, sobald die Bestellung an der Station
--                    sichtbar wird
--
-- `prints_bon` (boolean, 0023) reicht dafür nicht mehr. Die Umstellung ist
-- verlustfrei: true -> 'fertigstellung', false -> 'kein'.
--
-- ## Warum der Auftrag einen Startzeitpunkt braucht
--
-- Ein Arbeitsbon darf NICHT sofort beim Bestellen herauskommen, sondern erst
-- nach dem Änderungsfenster der Station (`release_delay_seconds`) -- vorher
-- ist die Position für die Station ohnehin unsichtbar, und die Bedienung darf
-- sie noch spurlos ändern oder stornieren. Ohne diese Sperre folgte auf jeden
-- Bon, der binnen der Frist storniert wird, sofort ein Storno-Bon: zwei
-- Zettel für nichts.
--
-- Deshalb `not_before`: der Auftrag entsteht beim Bestellen, wird aber erst
-- ab diesem Zeitpunkt ausgeliefert. Wird die Position vorher storniert, wird
-- er einfach entfernt -- es kam ja nie Papier heraus.
--
-- ## Storno-Bon
--
-- Wurde der Arbeitsbon dagegen schon gedruckt, hängt er in der Küche und
-- verschwindet nicht dadurch, dass jemand am Handy storniert -- "anders kann
-- ein gedruckter bon nicht aus dem workflow geholt werden". Dafür der neue
-- `kind = 'storno'`.

alter table stations add column bon_mode text not null default 'fertigstellung'
	check (bon_mode in ('kein', 'fertigstellung', 'eingang'));

update stations set bon_mode = case when prints_bon then 'fertigstellung' else 'kein' end;

alter table stations drop column prints_bon;

comment on column stations.bon_mode is
	'kein = rein digital; fertigstellung = Laufzettel beim Abschliessen; eingang = Arbeitsbon nach Ablauf des Aenderungsfensters.';

-- Ab wann dieser Auftrag ausgeliefert werden darf. Vergangenheit = sofort,
-- damit alles Bestehende und jeder Laufzettel unverändert weiterläuft.
alter table print_jobs add column not_before timestamptz not null default now();

comment on column print_jobs.not_before is
	'Fruehester Auslieferzeitpunkt. Beim Arbeitsbon das Ende des Aenderungsfensters -- vorher darf die Bedienung noch spurlos stornieren.';

-- 'storno' als dritte Sorte. Die bestehende Bedingung erlaubte nur
-- ticket/receipt; ein Storno hängt wie ein Arbeitsbon an genau einer Position.
alter table print_jobs drop constraint if exists print_jobs_kind_check;
alter table print_jobs drop constraint if exists print_jobs_kind_columns_check;

alter table print_jobs add constraint print_jobs_kind_check
	check (kind in ('ticket', 'receipt', 'storno'));

alter table print_jobs add constraint print_jobs_kind_columns_check check (
	(kind in ('ticket', 'storno') and order_line_id is not null and order_id is null and station_id is null)
	or (kind = 'receipt' and order_id is not null and order_line_id is null)
);

-- Der Teil-Index trägt die Auslieferungs-Bedingung im WHERE und muss sie
-- vollständig abbilden, sonst passt er nicht mehr zur Abfrage. Ersetzen statt
-- `if not exists` -- den Namen gibt es seit 0007 (siehe 0021).
drop index if exists print_jobs_pending_idx;
create index print_jobs_pending_idx
	on print_jobs (print_instance_id, not_before, created_at)
	where printed_at is null and expired_at is null;
