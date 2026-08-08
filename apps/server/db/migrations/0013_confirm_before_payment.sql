-- Ebene 11, hands-on gemeldet 2026-08-08: "was ist mit dem bestätigen vor
-- Barzahlung gemeint? baue es einfach mal ein." -- Bassist-Vorbild
-- (payment.confirm): ein Bestätigungsdialog vor "Als bezahlt markieren",
-- gegen versehentliche Fehltipps. PROSIT unterscheidet (bewusst, siehe
-- docs/architecture.md "keine Zahlungsarten-Matrix") nicht zwischen bar/
-- Karte -- die Einstellung gilt deshalb für jede Zahlung, nicht nur bar.
alter table events add column confirm_before_payment boolean not null default false;
