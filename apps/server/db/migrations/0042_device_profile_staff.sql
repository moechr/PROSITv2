-- Automatische Anmeldung einer provisionierten Station (Ebene 11).
--
-- Ohne das bleibt beim "einschalten und los" ein Handgriff übrig: Jedes
-- Display müsste einmal von Hand angemeldet werden, weil Fertigmelden eine
-- schreibende Aktion ist und ein Token verlangt. Bei einem Dutzend Displays
-- ist das genau die Handarbeit, die die Provisionierung abschaffen soll.
--
-- Hinterlegt wird eine PERSON, keine neue Zugangsart: Damit bleibt alles
-- bestehende gültig -- die Freigaben, der Widerruf ("alle Anmeldungen dieser
-- Person beenden") und das Transaktionsprotokoll, in dem dann eben "Küche"
-- statt eines Kellnernamens steht. Sinnvoll ist deshalb ein eigener
-- Personaleintrag je Ausgabestelle, nicht der Name eines Menschen.
--
-- Das Token wird ausschließlich im offenen Aufbaufenster ausgegeben (siehe
-- routes/provisioning.ts) -- dieselbe eng gefasste Ausnahme, unter der auch
-- der Agent-Zugang entsteht.
alter table device_profiles
	add column if not exists staff_id uuid references staff(id) on delete set null;
