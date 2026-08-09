-- Ebene 11, hands-on gemeldet 2026-08-10: "Per option in der verwaltung
-- soll es auf jedenfall möglich sein, dass an der POS-Kasse direkt die
-- Abholscheine gedruckt werden können. pro Abholstation dann ein bon -
-- oder auch nur einer (konfigurierbar)".
--
-- `print_jobs.kind` erlaubte 'receipt' bereits seit Migration 0007
-- ("vorbereitet, aber noch nirgends verdrahtet") -- das hier ist das
-- Fertigbauen dieser Vorbereitung, kein neues Konzept. Ein 'receipt'-Job
-- gehört zu einer ganzen Bestellung (mehrere Positionen, ein Bon), nicht zu
-- einer einzelnen order_line wie ein 'ticket'-Job -- deshalb order_line_id
-- nullable machen und order_id ergänzen. `station_id` unterscheidet die
-- beiden Abholschein-Modi: gesetzt = nur die Positionen dieser einen
-- Ausgabestelle (Modus "pro Ausgabestelle"), NULL = alle Positionen der
-- Bestellung (Modus "Einzelbon").
alter table print_jobs alter column order_line_id drop not null;
alter table print_jobs add column order_id uuid references orders(id) on delete cascade;
alter table print_jobs add column station_id uuid references stations(id) on delete cascade;

alter table print_jobs add constraint print_jobs_kind_columns_check check (
	(kind = 'ticket' and order_line_id is not null and order_id is null and station_id is null)
	or
	(kind = 'receipt' and order_id is not null and order_line_id is null)
);

-- Siebter/achter globaler Event-Schalter im selben PATCH /event-Mechanismus
-- wie die bestehenden sechs. `pos_kasse_receipt_mode` statt eines reinen
-- Ja/Nein-Schalters + separatem Modus-Feld -- vermeidet eine sinnlose
-- Kombination wie "eingeschaltet, aber kein Modus gewählt". Default 'aus'.
-- `pos_kasse_print_instance_id` nur für den Modus 'einzelbon' relevant (der
-- Modus 'pro_station' nutzt die ohnehin schon vorhandene Drucker-Zuordnung
-- je Ausgabestelle, siehe stations.print_instance_id -- keine eigene
-- Zuordnung nötig).
alter table events add column pos_kasse_receipt_mode text not null default 'aus'
	check (pos_kasse_receipt_mode in ('aus', 'pro_station', 'einzelbon'));
alter table events add column pos_kasse_print_instance_id uuid references print_instances(id) on delete set null;
