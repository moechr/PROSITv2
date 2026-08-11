-- Ausverkauftes trotzdem bestellbar (hands-on gewünscht, 2026-08-10).
--
-- Der gezählte Bestand stimmt auf einem Fest regelmäßig nicht: jemand holt
-- eine Kiste aus dem Lager, ohne sie zu buchen, eine Lieferung kommt
-- zwischendurch, oder der Anfangsbestand war geschätzt. Die Bedienung sieht
-- die Ware vor sich stehen, das System sagt "ausverkauft" -- und der Verkauf
-- steht.
--
-- Mit dieser Einstellung wird trotzdem gebucht. Der Bestand läuft dabei
-- bewusst ins Negative, statt bei null zu klemmen: "-3" ist die ehrliche
-- Aussage "wir haben drei mehr verkauft, als gezählt waren" und damit ein
-- brauchbarer Hinweis für die Nachzählung. Auf null geklemmt wäre genau
-- diese Information weg.
--
-- Default AUS: die Bestandsführung soll weiterhin bremsen, wo sie stimmt.

alter table events add column allow_oversell boolean not null default false;

comment on column events.allow_oversell is
	'Wenn true, wird trotz zu geringem Bestand gebucht (Bestand wird negativ) statt die Position als ausverkauft abzulehnen.';
