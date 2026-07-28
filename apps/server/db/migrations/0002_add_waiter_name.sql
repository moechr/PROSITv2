-- Frontend hat noch kein echtes Login, nur einen freien Namenstext
-- (apps/web: session.currentUser). orders.staff_id bleibt für später, wenn
-- es echte Personal-Datensätze gibt; bis dahin steht der Name hier direkt.
alter table orders add column waiter_name text;
