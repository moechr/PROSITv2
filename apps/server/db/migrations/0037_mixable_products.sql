-- Zusammenstellbare Getränke (hands-on gewünscht, 2026-08-27: "einen neuen
-- produkttyp ... für gemischte schnäpse oder cocktails bei dem der bediener
-- die zutaten aus einer vordefinierten liste und auch einem freitextfeld
-- zusammenstellen kann").
--
-- Kein neuer Produkt-TYP im Sinne einer eigenen Tabelle: `products` bekommt
-- nur ein Kennzeichen. Die Auswahlliste selbst steckt in der schon
-- vorhandenen Selbstreferenz `product_ingredients` -- dieselbe Tabelle, die
-- bei normalen Kombiprodukten ein FESTES Rezept beschreibt. Der Unterschied
-- liegt allein in der Auslegung:
--
--   is_mixable = false  ->  product_ingredients ist das Rezept (fix, gilt
--                           immer, bestimmt die Verfügbarkeit)
--   is_mixable = true   ->  product_ingredients ist die AUSWAHLLISTE (was
--                           hineindarf); was tatsächlich hineinkommt,
--                           entscheidet die Bedienung beim Bestellen und
--                           steht in order_line_components unten.
--
-- Damit erbt der neue Typ die gesamte vorhandene Ebene-6-Maschinerie
-- (Blatt-Zutaten-Auflösung, Bestandsprüfung, `is_pseudo` für reine Zutaten),
-- statt sie ein zweites Mal daneben zu bauen.
alter table products add column is_mixable boolean not null default false;

-- Was die Bedienung für DIESE eine Position tatsächlich ausgewählt hat.
--
-- Auf die Zeile bezogen, nicht auf die Bestellung: An einem Tisch stehen
-- zwei verschiedene Cocktails, und jede Einheit wird ohnehin als eigene
-- order_lines-Zeile gebucht (siehe bookOrder.ts) -- die Zusammenstellung
-- gehört also genau dorthin.
--
-- `qty` je Zutat, nicht nur "drin/nicht drin": "doppelter Wodka" ist der
-- Normalfall bei gemischten Schnäpsen, nicht die Ausnahme.
create table order_line_components (
	order_line_id uuid not null references order_lines(id) on delete cascade,
	-- restrict statt cascade: Eine Zutat, die in einer bereits gebuchten
	-- Bestellung steckt, darf nicht unter der Historie weggelöscht werden --
	-- gleiche Linie wie order_lines.product_id.
	ingredient_id uuid not null references products(id) on delete restrict,
	qty integer not null default 1 check (qty > 0),
	primary key (order_line_id, ingredient_id)
);

-- Die Abfrage läuft immer "alle Zutaten zu dieser Zeile" (Bon, Stationsanzeige,
-- Bestellstatus) -- der Primärschlüssel deckt das führende order_line_id
-- bereits ab, ein eigener Index wäre reine Dopplung.
