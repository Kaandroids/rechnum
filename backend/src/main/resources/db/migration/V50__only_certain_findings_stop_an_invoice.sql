-- Only certain findings stop an invoice (ADR 0062): a doubt that may be fine, such as a value read with little
-- confidence or an IBAN whose check digits do not fit, is information and no longer makes an invoice need action.

-- The fields of the values § 14 (4) UStG, or § 33 UStDV for a small invoice, requires that the document does not show:
-- each a stopping doubt REQUIRED_MISSING where its value belongs. Written with the status by every judgement.
alter table invoices add column missing text[] not null default '{}';

grant update (missing) on invoices to rechnum_app;

-- The invoices judged before follow the new rule now: their open doubts keep only those that stop, as the code names
-- them today (de.rechnum.invoice.Doubts.STOPPING), and one left with none is analysed, its average no longer holding
-- it either. Only unchecked ones: V49 kept no open doubts for a checked invoice, so an empty list there says nothing.
-- Whether a value the law requires is missing is looked for when an invoice is next judged: by a new run, a correction
-- or a continuation, as a changed threshold counts from then on (ADR 0041).
alter table invoices no force row level security;
alter table analysis_runs no force row level security;
-- Read through document_standing, which reads as its invoker.
alter table documents no force row level security;

update invoices
   set open_doubts = coalesce((
           select jsonb_agg(d order by ordinality)
             from jsonb_array_elements(open_doubts) with ordinality as e(d, ordinality)
            where d ->> 'doubt' in (
                'NOT_A_DATE', 'IMPLAUSIBLE_DATE', 'PERIOD_ENDS_BEFORE_IT_STARTS', 'NOT_AN_AMOUNT',
                'AMBIGUOUS_AMOUNT', 'NOT_A_RATE', 'NOT_A_NUMBER', 'AMBIGUOUS_NUMBER', 'AMBIGUOUS_CURRENCY',
                'UNKNOWN_CURRENCY', 'NOT_DAYS', 'PAGE_WITHOUT_TEXT', 'SEVERAL_CURRENCIES',
                'RATE_AND_TAX_DO_NOT_FIT', 'RATES_DO_NOT_ADD_UP', 'NET_AND_TAX_ARE_NOT_GROSS',
                'ADVANCES_DO_NOT_ADD_UP', 'POSITIONS_DO_NOT_ADD_UP', 'POSITIONS_CUT_OFF', 'POSITION_WITHOUT_AMOUNT',
                'NEGATIVE_ON_AN_INVOICE')),
           '[]')
 where status = 'ACTION_NEEDED'
   and checked_at is null;

-- An invoice let through gets its account assignment, as one judged without doubt does (ADR 0056): queued here, as
-- the worker takes it, unless its document is in the trash or an assignment is under way. Its inputs were not hashed by
-- the code that compares them: the first change after it starts a run again even if it leaves the accounts' inputs as
-- they were, which costs one run and loses nothing.
with released as (
    update invoices i
       set status = 'ANALYSED', updated_at = now()
     where i.status = 'ACTION_NEEDED'
       and i.open_doubts = '[]'
       and i.checked_at is null
    returning i.tenant_id, i.document_id
), queued as (
    insert into analysis_runs (tenant_id, document_id, pipeline, inputs_hash)
    select r.tenant_id, r.document_id, 'ACCOUNTS', 'NOT_HASHED_BY_V50'
      from released r
      join document_standing d on d.tenant_id = r.tenant_id and d.id = r.document_id
     where d.discarded_at is null
       and not exists (select 1 from analysis_runs a
                        where a.document_id = r.document_id and a.pipeline = 'ACCOUNTS'
                          and a.status in ('QUEUED', 'RUNNING'))
    returning id, tenant_id
)
insert into analysis_queue (run_id, organization_id)
select id, tenant_id from queued;

alter table documents force row level security;
alter table analysis_runs force row level security;
alter table invoices force row level security;
