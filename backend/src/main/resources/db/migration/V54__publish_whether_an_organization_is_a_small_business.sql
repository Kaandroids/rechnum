-- What the analysis module lets other modules read of an organization's tax ids in their own queries (ADR 0044):
-- whether it is a small business (§ 19 UStG), which deducts no input tax, so a booking key a person gives is judged as
-- the account assignment keys it (#519). Only this column; a module never reads organization_tax_ids itself.
-- security_invoker: the reader's row-level security applies, as on the table (ADR 0020).
create view small_business_standing with (security_invoker = true) as
    select tenant_id, small_business from organization_tax_ids;

grant select on small_business_standing to rechnum_app;
