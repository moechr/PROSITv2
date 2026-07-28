-- Gleicher Grund wie 0003: order_lines.product_id und orders.table_id waren
-- ON DELETE RESTRICT gedacht als "kein Produkt/Tisch löschen, das noch
-- Bestellhistorie hat" — blockiert damit aber auch ein legitimes komplettes
-- Event-Löschen (events -> tables/products -> orders/order_lines kaskadiert
-- sonst nicht durch). "Objekt hat noch Historie" ist eine
-- Anwendungsvalidierung fürs künftige Admin-UI, keine DB-Konstante, die
-- Event-Teardown blockieren soll.
alter table order_lines drop constraint order_lines_product_id_fkey;
alter table order_lines
	add constraint order_lines_product_id_fkey
	foreign key (product_id) references products(id) on delete cascade;

alter table orders drop constraint orders_table_id_fkey;
alter table orders
	add constraint orders_table_id_fkey
	foreign key (table_id) references tables(id) on delete cascade;
