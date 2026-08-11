-- Rückstau-Schutz: alte Druckaufträge werden nicht mehr ausgeliefert.
--
-- Real passiert (2026-08-10): ein Drucker bekam eine Zuordnung, und daraufhin
-- liefen 4313 aufgestaute Bons in zehn Minuten aus dem Gerät. Solange kein
-- Drucker zugewiesen (oder erreichbar) ist, sammeln sich die Aufträge
-- nämlich unbegrenzt an.
--
-- Der Punkt dabei: ein Bon von vor zwei Stunden ist wertlos. Der Gast ist
-- längst weg, das Essen längst ausgegeben. Ihn nachträglich zu drucken
-- verbraucht nicht nur eine Papierrolle, sondern begräbt die AKTUELLEN Bons
-- unter Altpapier -- genau dann, wenn die Ausgabe sie am dringendsten
-- braucht.
--
-- Absichtlich an der Auslieferung angesetzt und nicht an der Zuweisung: die
-- Zuweisung ist nur EINE von mehreren Ursachen (Drucker war stundenlang aus,
-- Agent hatte keine Verbindung, Papier alle). Alle enden im selben Zustand,
-- also gehört die Absicherung dorthin, wo sie alle abfängt.
--
-- `expired_at` statt Löschen: nichts verschwindet stillschweigend. Der
-- Auftrag bleibt nachvollziehbar, zählt aber nicht mehr als wartend und wird
-- nicht mehr gedruckt.

alter table print_jobs add column expired_at timestamptz;

comment on column print_jobs.expired_at is
	'Gesetzt, wenn der Auftrag zu alt zum Drucken war (siehe MAX_JOB_AGE in printing/jobExpiry.ts). Nicht gedruckt, nicht mehr wartend, aber nachvollziehbar.';

-- Bestehender Rückstau: alles, was älter als eine Stunde ist, wäre beim
-- nächsten Verbinden sofort losgelaufen. Einmalig entschärfen.
update print_jobs
set expired_at = now()
where printed_at is null and expired_at is null and created_at < now() - interval '1 hour';

-- Die Auslieferungs-Abfragen filtern jetzt auf beides, der Teil-Index muss
-- dieselbe Bedingung tragen -- sonst passt er nicht mehr zur Abfrage und
-- Postgres kann ihn nicht verwenden.
--
-- Ersetzen statt `if not exists`: den Namen gibt es seit 0007. `if not
-- exists` hätte hier stillschweigend GAR NICHTS getan und den alten Index
-- stehen lassen (genau so passiert, beim Nachsehen im Schema aufgefallen).
drop index if exists print_jobs_pending_idx;
create index print_jobs_pending_idx
	on print_jobs (print_instance_id, created_at)
	where printed_at is null and expired_at is null;
