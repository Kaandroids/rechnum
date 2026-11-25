-- Call B's values on the invoice (ADR 0050). A value computed by a rule, such as the tax in a gross amount or a due
-- date given in days, is no reading of the model's: it has no confidence, and names its rule and the values it comes
-- from instead, so a person sees how it came about.
alter table invoice_fields alter column confidence drop not null;
alter table invoice_fields add column computed_rule text;
alter table invoice_fields add column computed_from text[];
alter table invoice_fields add constraint invoice_fields_read_or_computed_check check (
    (confidence is not null and computed_rule is null and computed_from is null)
    or (confidence is null and computed_rule is not null and computed_from is not null));

-- The tax case as a hint (ADR 0050): REGULAR, REVERSE_CHARGE and the others of TaxCases.Case, for the list to filter
-- by; and its reasons, each naming the value it rests on. Null for an invoice without call B's values.
alter table invoices add column tax_case text;
alter table invoices add column tax_case_reasons jsonb;
alter table invoices add constraint invoices_tax_case_check check ((tax_case is null) = (tax_case_reasons is null));
grant update (tax_case, tax_case_reasons) on invoices to rechnum_app;

-- The invoice a run's end found the document to repeat, recorded by another run while call B read this one (ADR 0050).
-- Kept with the run, apart from what its repeat step found, which stays as that step gave it.
alter table analysis_runs add column repeats_invoice uuid;
grant update (repeats_invoice) on analysis_runs to rechnum_app;
