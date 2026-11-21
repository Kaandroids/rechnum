-- A run is cancelled when its document is put in the trash (ADR 0039): nothing more of it is worked or
-- kept. A restored document gets a new run.
alter table analysis_runs
    drop constraint analysis_runs_status_check,
    add constraint analysis_runs_status_check
        check (status in ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED'));
