-- Why a document cannot be analysed (ADR 0040): its file is encrypted, broken or over a limit, or
-- reading it stopped the worker on every attempt. Such a run fails for good and no retry is offered;
-- a failed run without a reason may be started again. The reasons are CannotBeAnalysed.Reason's in
-- the code, which grow with the steps.
alter table analysis_runs
    add column cannot_be_analysed text,
    add constraint analysis_runs_cannot_be_analysed_check
        check (cannot_be_analysed is null or status = 'FAILED');

grant update (cannot_be_analysed) on analysis_runs to rechnum_app;
