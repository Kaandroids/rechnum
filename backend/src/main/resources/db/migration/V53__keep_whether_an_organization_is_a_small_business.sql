-- Whether the organization is a small business under § 19 UStG (Kleinunternehmer, #514, ADR 0064): it charges no VAT
-- and cannot deduct input tax from invoices to it, which the account assignment is to take into account (#519). Kept
-- with the tax ids, changed as they are, its change in the change log (ADR 0051).
alter table organization_tax_ids add column small_business boolean not null default false;

grant update (small_business) on organization_tax_ids to rechnum_app;
