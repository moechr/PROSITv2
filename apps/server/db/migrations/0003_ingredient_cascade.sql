-- ON DELETE RESTRICT auf ingredient_id verhinderte auch das gewollte
-- Kaskadenlöschen eines kompletten Events (events -> products -> ... bricht,
-- sobald ein Produkt noch als Zutat referenziert wird — genau der Normalfall
-- bei Kombiprodukten). "Ingredient wird noch gebraucht" ist eine
-- Anwendungsvalidierung fürs spätere Admin-UI (Ebene 11 Import-Validierung),
-- keine DB-Konstante, die ein legitimes Aufräumen blockieren soll.
alter table product_ingredients drop constraint product_ingredients_ingredient_id_fkey;
alter table product_ingredients
	add constraint product_ingredients_ingredient_id_fkey
	foreign key (ingredient_id) references products(id) on delete cascade;
