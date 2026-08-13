-- Reichhaltigerer Bon-Editor (hands-on gewünscht, 2026-08-13: "gehe als
-- nächstes ... den reichhaltigen bon editor an. es soll auch möglich sein
-- können, die font size zu variieren. was auch immer die bondrucker
-- zulassen").
--
-- Was ESC/POS hergibt und hier zugänglich wird:
--
--   * Zeichengröße je Block (GS ! n): Faktor 1-3. Der Standard kann bis 8,
--     aber schon ab 4 passen auf 58 mm keine acht Zeichen mehr in eine Zeile
--     -- eine Einstellung, mit der man sich den Bon unbrauchbar macht,
--     gehört nicht ins Menü.
--   * Schriftart (ESC M): 'a' Standard (12x24), 'b' schmal (9x17). Mehr
--     kennt kaum ein Gerät.
--   * Papierbreite: bestimmt, wie lang eine Trennlinie sein darf. Bisher
--     waren 32 Zeichen fest verdrahtet -- auf einem 80-mm-Drucker eine halbe
--     Linie.
--
-- Die Zeitangaben werden abschaltbar: auf einem Arbeitsbon, der sofort in die
-- Küche geht, sind zwei Zeitstempel Ballast; auf einem Laufzettel, der eine
-- Weile liegt, sind sie der eigentliche Wert.

alter table bon_settings
	add column paper_width_mm integer not null default 58 check (paper_width_mm in (58, 80)),
	add column font text not null default 'a' check (font in ('a', 'b')),
	add column title_size integer not null default 2 check (title_size between 1 and 3),
	add column product_size integer not null default 1 check (product_size between 1 and 3),
	add column show_ordered_at boolean not null default true,
	add column show_printed_at boolean not null default true;

comment on column bon_settings.paper_width_mm is
	'Papierbreite des Bondruckers -- bestimmt die Zeilenbreite (58mm/Schrift A = 32 Zeichen, 80mm = 48).';
comment on column bon_settings.title_size is
	'Zeichengröße der Kopfzeile (Tisch/Bon-Nummer) als Vielfaches, 1-3.';
comment on column bon_settings.product_size is
	'Zeichengröße des Artikelnamens als Vielfaches, 1-3.';
