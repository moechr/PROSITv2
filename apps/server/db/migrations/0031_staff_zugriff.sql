-- Wer darf was sehen -- je Person (hands-on gewünscht, 2026-08-16: "ich möchte
-- einschränken können, wer was sieht - bedienung/POS/Ausgabe/Verwaltung ...
-- einfache passwörter/Pins sollen gesetzt und rückgesetzt werden können. oder
-- wenn nichts gesetzt ist, wird auch nix abgefragt").
--
-- `role` blieb bisher folgenlos: Es wählte nur die Startansicht vor, sperrte
-- aber nichts. Jede Person kam über das Menü überall hin.
--
-- Bewusst eine LISTE statt einer einzelnen Rolle: Beim Fest hilft dieselbe
-- Person an der Theke aus und kassiert später an der Kasse. Ein einzelner Wert
-- zwänge dazu, sie umzustellen oder ihr alles zu geben.
alter table staff add column allowed_views text[] not null default array['bedienung']::text[];

-- Vorhandene Personen behalten, was sie faktisch schon durften: Ihre bisherige
-- Rolle wählte die Startansicht, alles Übrige stand ohnehin offen. Damit nach
-- der Migration niemand plötzlich ausgesperrt ist, bekommt jede Rolle das,
-- was sie im Betrieb tatsächlich gebraucht hat.
update staff set allowed_views = case role
	when 'admin' then array['bedienung', 'kasse', 'station', 'verwaltung']
	when 'station' then array['station']
	else array['bedienung', 'kasse']
end;

alter table staff add constraint staff_allowed_views_check
	check (allowed_views <@ array['bedienung', 'kasse', 'station', 'verwaltung']::text[]);

comment on column staff.allowed_views is
	'Welche Ansichten diese Person öffnen darf. Leer = gar keine (Person gesperrt, ohne sie zu löschen).';

-- PIN künftig gehasht. Die alte Spalte hielt ihn im Klartext UND `GET /staff`
-- lieferte ihn an jedes Gerät aus, das die Personalliste lädt -- also auch an
-- jedes Bedien-Tablet. Benutzt wurde sie nie; es gibt daher nichts zu
-- übernehmen, und ein Klartext-Geheimnis mitzuschleppen wäre der falsche
-- Startpunkt für eine Zugriffssperre.
alter table staff drop column pin;
alter table staff add column pin_hash text;

comment on column staff.pin_hash is
	'scrypt$<salt>$<hash> oder NULL. NULL heißt: Diese Person wird nicht nach einem PIN gefragt.';

-- Der globale Verwaltungs-PIN entfällt zugunsten der Personen-PINs (hands-on
-- entschieden, 2026-08-16). Zwei nebeneinanderliegende Sperren mit
-- unterschiedlicher Logik hätten sich gegenseitig erklärt bedürft; jetzt gilt:
-- Wer Verwaltung darf, steht am Personal -- und wird gefragt, wenn dort ein
-- PIN hinterlegt ist.
alter table events drop column verwaltung_pin;
