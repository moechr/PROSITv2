-- Standard der Tastatur-Anordnung (Migration 0046) auf "qwertz" gedreht
-- (hands-on gewünscht, 2026-09-03: "Quertz soll default sein" -- direkt nach
-- dem ersten echten Test der Buchstaben-Schnellsuche auf dem eigenen iPhone).
--
-- Zwei Teile, weil ein `alter column ... set default` allein nur NEUE Zeilen
-- träfe: die Funktion ist erst einen Tag alt, es kann also noch niemand
-- bewusst "Alphabet" GEWÄHLT haben, jede Zeile, die noch auf dem alten
-- Standardwert steht, stand da nur, weil niemand je etwas ausgewählt hat --
-- ein Nachziehen ist hier also sicher, anders als bei einer länger gelebten
-- Einstellung mit echten, absichtlichen "alphabet"-Entscheidungen.

alter table staff alter column keyboard_layout set default 'qwertz';

update staff set keyboard_layout = 'qwertz' where keyboard_layout = 'alphabet';
