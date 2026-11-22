-- A step that was not worked because the run ended before it (ADR 0039): at the gate, for a document
-- that is no invoice. A run that goes on takes over what earlier runs finished; a step after the
-- place the run now ends at must not keep an output made for another answer.
alter table analysis_steps
    drop constraint analysis_steps_status_check,
    add constraint analysis_steps_status_check
        check (status in ('RUNNING', 'DONE', 'FAILED', 'SKIPPED'));
