-- The confidence an organization asks of the analysis (ADR 0041), in percent: the least a single value
-- may have, and the least the average over an invoice's values may have. Below either, the invoice
-- needs a person's action. An organization without a row has rechnum's defaults, which are in the
-- code (Assessment.Thresholds); a changed threshold counts for invoices analysed afterwards.
create table analysis_thresholds (
    tenant_id uuid    primary key references organizations (id),
    average   integer not null,
    minimum   integer not null,
    constraint analysis_thresholds_average_check check (average between 0 and 100),
    constraint analysis_thresholds_minimum_check check (minimum between 0 and 100)
);

alter table analysis_thresholds enable row level security;
alter table analysis_thresholds force row level security;

create policy analysis_thresholds_select on analysis_thresholds for select
    using (tenant_id = current_tenant_id());

-- Read only so far: the screen on which an organization sets them comes with its own issue (#386).
grant select on analysis_thresholds to rechnum_app;
