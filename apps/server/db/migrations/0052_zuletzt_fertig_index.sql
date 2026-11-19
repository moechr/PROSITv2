-- "Zuletzt fertig/storniert" an der Station (routes/orderStatus.ts,
-- fetchOpenAndRecentLines): gebraucht werden nur die neuesten 100 einer
-- Station. Ohne passenden Index las die Abfrage dafür ALLE fertigen
-- Positionen der letzten drei Stunden, verknüpfte jede mit ihrer Bestellung
-- und sortierte erst dann -- im Lasttest auf echter Hardware (2026-10-29)
-- 9.400 Positionen und 131 ms, je Station und je Ereignis, Tendenz mit jeder
-- Stunde des Abends steigend. Mit diesen Indizes läuft die Abfrage von der
-- neuesten Position rückwärts und hört nach 100 Treffern auf.
create index order_lines_fertig_neueste_idx on order_lines (finished_at desc) where status = 'fertig';
create index order_lines_storniert_neueste_idx on order_lines (cancelled_at desc) where status = 'storniert';
