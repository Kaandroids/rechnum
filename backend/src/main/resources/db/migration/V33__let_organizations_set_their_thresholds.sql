-- An organization sets its own thresholds (#386, ADR 0041): owners and admins write them, with who did and when, so the
-- settings say it. The bounds the page keeps hold here too: whole percentages from 1 to 100, the least a single value
-- may have never above the least the average may have.
alter table analysis_thresholds add column changed_by uuid;
alter table analysis_thresholds add column changed_at timestamptz;
alter table analysis_thresholds drop constraint analysis_thresholds_average_check;
alter table analysis_thresholds drop constraint analysis_thresholds_minimum_check;
alter table analysis_thresholds add constraint analysis_thresholds_average_check check (average between 1 and 100);
alter table analysis_thresholds add constraint analysis_thresholds_minimum_check check (minimum between 1 and 100);
alter table analysis_thresholds add constraint analysis_thresholds_order_check check (minimum <= average);

create policy analysis_thresholds_insert on analysis_thresholds for insert
    with check (tenant_id = current_tenant_id());

create policy analysis_thresholds_update on analysis_thresholds for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

grant insert on analysis_thresholds to rechnum_app;
grant update (average, minimum, changed_by, changed_at) on analysis_thresholds to rechnum_app;
